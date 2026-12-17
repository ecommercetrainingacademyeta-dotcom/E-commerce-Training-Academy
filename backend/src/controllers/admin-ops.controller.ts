import type { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { getPartnerBalance } from "../services/commission.service.js";
import { attemptAutomatedPayout } from "../services/payout.service.js";
import { reconcileOrderWithRazorpay } from "../services/order.service.js";
import { RazorpayConfigError } from "../services/razorpay.service.js";
import { currentUser, sessionHasMfa } from "../middleware/auth.middleware.js";
import { HttpError, param } from "../utils/http.js";
import { decryptJson } from "../utils/crypto.js";
import { rateLimit } from "../utils/rate-limit.js";
import { maskPayoutDetails, readPayoutDetails, type PayoutDetails } from "../utils/payout-details.js";

// ---------- Analytics ----------

export async function salesAnalytics(_req: Request, res: Response) {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfWeek = new Date(startOfDay);
  startOfWeek.setDate(startOfDay.getDate() - startOfDay.getDay());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const sumSince = (since?: Date) =>
    prisma.order.aggregate({
      where: { status: "PAID", ...(since ? { paidAt: { gte: since } } : {}) },
      _sum: { amountInPaise: true },
      _count: true,
    });

  const [today, week, month, total, byCourse] = await Promise.all([
    sumSince(startOfDay),
    sumSince(startOfWeek),
    sumSince(startOfMonth),
    sumSince(),
    prisma.order.groupBy({
      by: ["courseId"],
      where: { status: "PAID" },
      _sum: { amountInPaise: true },
      _count: true,
    }),
  ]);

  const courses = await prisma.course.findMany({
    where: { id: { in: byCourse.map((c) => c.courseId) } },
    select: { id: true, title: true, type: true },
  });
  const courseMap = new Map(courses.map((c) => [c.id, c]));

  res.json({
    today: { amountInPaise: today._sum.amountInPaise ?? 0, count: today._count },
    week: { amountInPaise: week._sum.amountInPaise ?? 0, count: week._count },
    month: { amountInPaise: month._sum.amountInPaise ?? 0, count: month._count },
    total: { amountInPaise: total._sum.amountInPaise ?? 0, count: total._count },
    byCourse: byCourse.map((c) => ({
      courseId: c.courseId,
      title: courseMap.get(c.courseId)?.title ?? "Unknown",
      type: courseMap.get(c.courseId)?.type,
      amountInPaise: c._sum.amountInPaise ?? 0,
      count: c._count,
    })),
  });
}

export async function payoutAnalytics(_req: Request, res: Response) {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const [todayPayouts, totalPaid, pending, successCount, failedCount] = await Promise.all([
    prisma.withdrawalRequest.aggregate({
      where: { status: "SUCCESS", processedAt: { gte: startOfDay } },
      _sum: { amountInPaise: true },
    }),
    prisma.withdrawalRequest.aggregate({ where: { status: "SUCCESS" }, _sum: { amountInPaise: true } }),
    prisma.withdrawalRequest.aggregate({
      where: { status: { in: ["PENDING", "PROCESSING"] } },
      _sum: { amountInPaise: true },
      _count: true,
    }),
    prisma.withdrawalRequest.count({ where: { status: "SUCCESS" } }),
    prisma.withdrawalRequest.count({ where: { status: "FAILED" } }),
  ]);

  res.json({
    todayPayoutsInPaise: todayPayouts._sum.amountInPaise ?? 0,
    totalPaidInPaise: totalPaid._sum.amountInPaise ?? 0,
    pendingInPaise: pending._sum.amountInPaise ?? 0,
    pendingCount: pending._count,
    successCount,
    failedCount,
  });
}

// ---------- People ----------

export async function listCustomers(_req: Request, res: Response) {
  const customers = await prisma.user.findMany({
    where: { role: "USER" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      referralCode: true,
      emailVerified: true,
      createdAt: true,
      orders: {
        where: { status: "PAID" },
        select: { amountInPaise: true, createdAt: true, referralCodeUsed: true, course: { select: { title: true } } },
      },
    },
  });
  res.json({ customers });
}

export async function listPartners(_req: Request, res: Response) {
  const users = await prisma.user.findMany({
    where: { role: "USER" },
    select: {
      id: true,
      name: true,
      email: true,
      referralCode: true,
      _count: { select: { referredOrders: true, commissions: true } },
    },
  });

  const partners = await Promise.all(
    users.map(async (u) => {
      const balance = await getPartnerBalance(u.id);
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        referralCode: u.referralCode,
        totalReferralOrders: u._count.referredOrders,
        creditedTotal: balance.creditedTotal,
        availableInPaise: balance.availableInPaise,
      };
    })
  );

  // Only surface partners who have actually referred at least one order or been credited.
  res.json({ partners: partners.filter((p) => p.totalReferralOrders > 0 || p.creditedTotal > 0) });
}

// ---------- Orders ----------

export async function listOrders(_req: Request, res: Response) {
  const orders = await prisma.order.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      course: { select: { title: true } },
      user: { select: { name: true, email: true } },
      access: { select: { id: true } },
    },
  });
  res.json({
    orders: orders.map((o) => ({
      id: o.id,
      courseTitle: o.course.title,
      customerName: o.user.name,
      customerEmail: o.user.email,
      amountInPaise: o.amountInPaise,
      status: o.status,
      razorpayOrderId: o.razorpayOrderId,
      razorpayPaymentId: o.razorpayPaymentId,
      hasAccess: Boolean(o.access),
      createdAt: o.createdAt,
      paidAt: o.paidAt,
    })),
  });
}

export async function syncOrder(req: Request, res: Response) {
  const order = await prisma.order.findUnique({ where: { id: param(req, "id") } });
  if (!order) throw new HttpError(404, "Order not found");
  try {
    res.json(await reconcileOrderWithRazorpay(order));
  } catch (err) {
    if (err instanceof RazorpayConfigError) return res.status(503).json({ error: err.message });
    console.error("[PAYMENT] Manual order sync failed:", err);
    return res.status(500).json({ error: "Failed to sync order with Razorpay" });
  }
}

// ---------- Withdrawals ----------

export async function listWithdrawals(_req: Request, res: Response) {
  const withdrawals = await prisma.withdrawalRequest.findMany({
    orderBy: { requestedAt: "desc" },
    include: {
      partner: { select: { name: true, email: true, referralCode: true } },
      payoutMethod: { select: { type: true, label: true } },
    },
  });
  res.json({ withdrawals });
}

const processWithdrawalSchema = z.object({
  action: z.enum(["SUCCESS", "FAILED", "PROCESSING"]),
  providerRefId: z.string().optional(),
  failureReason: z.string().optional(),
});

export async function processWithdrawal(req: Request, res: Response) {
  const admin = currentUser(req);
  const id = param(req, "id");
  const parsed = processWithdrawalSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid request");

  const withdrawal = await prisma.withdrawalRequest.findUnique({ where: { id } });
  if (!withdrawal) throw new HttpError(404, "Not found");

  // SUCCESS and FAILED are final. FAILED releases the funds back to the partner's balance, so
  // re-opening either one could pay the same money out twice.
  const openStatuses = parsed.data.action === "PROCESSING" ? (["PENDING"] as const) : (["PENDING", "PROCESSING"] as const);
  if (!(openStatuses as readonly string[]).includes(withdrawal.status)) {
    throw new HttpError(409, `This withdrawal is already ${withdrawal.status.toLowerCase()}.`);
  }

  if (parsed.data.action === "PROCESSING") await attemptAutomatedPayout(id);

  // Conditional on the status we just checked, so two admins acting at once can't both apply.
  const { count } = await prisma.withdrawalRequest.updateMany({
    where: { id, status: { in: [...openStatuses] } },
    data: {
      status: parsed.data.action,
      providerRefId: parsed.data.providerRefId,
      failureReason: parsed.data.failureReason,
      processedAt: parsed.data.action === "SUCCESS" || parsed.data.action === "FAILED" ? new Date() : undefined,
    },
  });
  if (count === 0) throw new HttpError(409, "This withdrawal was updated by someone else — please refresh.");
  const updated = await prisma.withdrawalRequest.findUniqueOrThrow({ where: { id } });

  await prisma.auditLog.create({
    data: { actorId: admin.id, action: `WITHDRAWAL_${parsed.data.action}`, target: id },
  });

  res.json({ withdrawal: updated });
}

// ---------- Withdrawal payout details (bank / UPI) ----------
// Only ever for one withdrawal at a time, never in the list. Both endpoints need an admin session that
// passed two-step verification — checked here even when ADMIN_MFA_ENFORCEMENT is off — and are never cached.

const REVEALS_PER_HOUR = 10;

async function loadPayoutDetails(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  const admin = currentUser(req);
  const { verified } = await sessionHasMfa(admin.id, req.sessionMv);
  if (!verified) throw new HttpError(403, "Sign in again with your authenticator code to see payment details.", { code: "MFA_REQUIRED" });

  const withdrawal = await prisma.withdrawalRequest.findUnique({
    where: { id: param(req, "id") },
    select: { id: true, partnerId: true, payoutMethod: { select: { id: true, type: true, label: true, encryptedDetails: true } } },
  });
  if (!withdrawal) throw new HttpError(404, "Not found");
  const { payoutMethod: m } = withdrawal;
  let details: PayoutDetails;
  try {
    details = readPayoutDetails(m.type, decryptJson(m.encryptedDetails));
  } catch {
    throw new HttpError(500, "These payment details can't be read. Ask the user to add them again.");
  }
  return { admin, withdrawal, method: { id: m.id, type: m.type, label: m.label }, details };
}

export async function getWithdrawalPayoutDetails(req: Request, res: Response) {
  const { method, details } = await loadPayoutDetails(req, res);
  res.json({ method, details: maskPayoutDetails(details), masked: true });
}

export async function revealWithdrawalPayoutDetails(req: Request, res: Response) {
  const { admin, withdrawal, method, details } = await loadPayoutDetails(req, res);
  if (!rateLimit(`payout-reveal:${admin.id}`, REVEALS_PER_HOUR, 60 * 60 * 1000)) {
    throw new HttpError(429, "Too many reveals in the last hour. Try again later.");
  }
  // Logged before the details are sent — no audit entry, no reveal. Never the account number, IFSC or UPI ID.
  await prisma.auditLog.create({
    data: {
      actorId: admin.id,
      action: "PAYOUT_DETAILS_REVEALED",
      target: withdrawal.id,
      metadata: { payoutMethodId: method.id, methodType: method.type, partnerId: withdrawal.partnerId, ip: req.ip ?? null },
    },
  });
  res.json({ method, details, masked: false });
}

// ---------- Referral claims ----------

export async function listReferralClaims(_req: Request, res: Response) {
  const claims = await prisma.referralClaim.findMany({
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    include: {
      partner: { select: { name: true, email: true, referralCode: true } },
      course: { select: { title: true, type: true, priceInPaise: true } },
    },
  });
  res.json({ claims });
}

const reviewReferralClaimSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("APPROVE"),
    commissionInPaise: z.number().int().positive(),
    adminNote: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("REJECT"),
    adminNote: z.string().max(500).optional(),
  }),
]);

export async function reviewReferralClaim(req: Request, res: Response) {
  const admin = currentUser(req);
  const id = param(req, "id");
  const parsed = reviewReferralClaimSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid request");

  const claim = await prisma.referralClaim.findUnique({ where: { id }, select: { id: true } });
  if (!claim) throw new HttpError(404, "Not found");

  // Approval credits the partner's balance, so a claim is reviewed exactly once. Conditioning the
  // write on PENDING makes that hold even when two admins review the same claim concurrently.
  const data = parsed.data;
  const { count } = await prisma.referralClaim.updateMany({
    where: { id, status: "PENDING" },
    data: {
      status: data.action === "APPROVE" ? "APPROVED" : "REJECTED",
      commissionInPaise: data.action === "APPROVE" ? data.commissionInPaise : null,
      adminNote: data.adminNote || null,
      reviewedAt: new Date(),
    },
  });
  if (count === 0) throw new HttpError(409, "This claim has already been reviewed");
  const updated = await prisma.referralClaim.findUniqueOrThrow({ where: { id } });

  await prisma.auditLog.create({
    data: {
      actorId: admin.id,
      action: `REFERRAL_CLAIM_${updated.status}`,
      target: id,
      metadata: data.action === "APPROVE" ? { commissionInPaise: data.commissionInPaise } : undefined,
    },
  });

  res.json({ claim: updated });
}

// ---------- Site settings ----------

const settingSchema = z.object({
  key: z.string().min(1).max(80),
  value: z.any(),
});

export async function listSettings(_req: Request, res: Response) {
  const settings = await prisma.siteSetting.findMany();
  res.json({ settings });
}

export async function saveSetting(req: Request, res: Response) {
  const parsed = settingSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid request");
  const setting = await prisma.siteSetting.upsert({
    where: { key: parsed.data.key },
    update: { value: parsed.data.value },
    create: { key: parsed.data.key, value: parsed.data.value },
  });
  res.json({ setting });
}
