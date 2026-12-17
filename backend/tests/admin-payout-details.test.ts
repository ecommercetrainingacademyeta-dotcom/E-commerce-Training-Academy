/**
 * Referral payout details: the format rules when a user saves a bank account or UPI ID, and the admin view
 * of one withdrawal's details — masked by default, revealed only to an admin session that passed two-step
 * verification, audit-logged without the details, never cached, never in the list.
 * Real HTTP API and local database; synthetic accounts only, everything prefixed "zz-test-".
 */
import "./local-db-guard.js"; // first: refuses to run against a non-local (production) database
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { signSessionToken } from "../src/utils/tokens.js";
import { decryptJson } from "../src/utils/crypto.js";
import { totp } from "../src/utils/totp.js";
import { maskAccountNumber, maskName, maskPayoutDetails, maskUpiId } from "../src/utils/payout-details.js";

const tag = `zz-test-${randomBytes(4).toString("hex")}`;
const short = tag.slice(-6).toUpperCase();
const PASSWORD = `Zz-${randomBytes(6).toString("hex")}-pw`;
let server: Server;
let base = "";
const userIds: string[] = [];
type U = { id: string; token: string };

async function makeUser(name: string, role: "USER" | "ADMIN") {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const u = await prisma.user.create({ data: { name: `${tag} ${name}`, email: `${tag}-${name.toLowerCase()}@example.test`, username: `${tag}-${name.toLowerCase()}`, passwordHash, referralCode: `P${short}${userIds.length}`, role, emailVerified: new Date() } });
  userIds.push(u.id);
  return { id: u.id, token: signSessionToken({ id: u.id, name: u.name, email: u.email, role, referralCode: u.referralCode }, u.passwordHash) } as U;
}
async function call(method: string, path: string, token: string | null, body?: unknown) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { "X-Forwarded-For": `10.88.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text, cache: res.headers.get("cache-control") };
}
/** Enrols an admin's authenticator through the API; returns the MFA-verified session token. */
async function enrol(u: U) {
  const start = await call("POST", "/auth/mfa/enroll/start", u.token, { password: PASSWORD });
  assert.equal(start.status, 200, start.text);
  const confirm = await call("POST", "/auth/mfa/enroll/confirm", u.token, { code: totp(start.body.secret) });
  assert.equal(confirm.status, 200, confirm.text);
  return confirm.body.token as string;
}

const BANK = { type: "BANK", label: "My SBI", accountHolderName: "  Ravi Kumar ", accountNumber: "1234 5678 4821", confirmAccountNumber: "123456784821", ifsc: " sbin0001234 " };
const UPI = { type: "UPI", label: "My UPI", upiId: " Ravi.Kumar@OkAxis " };

let student: U;
let adminNoMfa: U;
let adminMfa: string; // MFA-verified token
let adminRate: string;
let adminRateId = "";
let bankWithdrawalId = "";
let upiWithdrawalId = "";

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  student = await makeUser("student", "USER");
  adminNoMfa = await makeUser("admNoMfa", "ADMIN");
  adminMfa = await enrol(await makeUser("admMfa", "ADMIN"));
  const rate = await makeUser("admRate", "ADMIN");
  adminRateId = rate.id;
  adminRate = await enrol(rate);
});

after(async () => {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL eta.financial_maintenance = 'on'`; // test cleanup only (logged)
      await tx.$executeRaw`SET LOCAL eta.maintenance_reason = 'admin-payout-details test cleanup'`;
      const factors = (await tx.adminMfaFactor.findMany({ where: { userId: { in: userIds } }, select: { id: true } })).map((f) => f.id);
      await tx.adminMfaRecoveryCode.deleteMany({ where: { factorId: { in: factors } } });
      await tx.adminMfaFactor.deleteMany({ where: { id: { in: factors } } });
      await tx.withdrawalRequest.deleteMany({ where: { partnerId: { in: userIds } } });
      await tx.payoutMethod.deleteMany({ where: { userId: { in: userIds } } });
      await tx.auditLog.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { target: { in: [bankWithdrawalId, upiWithdrawalId] } }] } });
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    });
  } finally {
    server.close();
  }
});

describe("masking", () => {
  test("account number keeps only the last 4 digits", () => {
    assert.equal(maskAccountNumber("123456784821"), "XXXXXXXX4821");
    assert.equal(maskAccountNumber("1234"), "XXXX");
    assert.equal(maskAccountNumber(""), "XXXX");
  });
  test("name keeps first letters, UPI keeps 2 handle characters and the provider", () => {
    assert.equal(maskName("Ravi Kumar"), "R*** K****");
    assert.equal(maskName("A B"), "A* B*");
    assert.equal(maskUpiId("ravi.kumar@okaxis"), "ra****@okaxis");
    assert.equal(maskUpiId("ab@ybl"), "a****@ybl");
    assert.equal(maskUpiId("noatsign"), "no****");
  });
  test("IFSC stays in full; nothing else of the original survives", () => {
    const m = maskPayoutDetails({ type: "BANK", accountHolderName: "Ravi Kumar", accountNumber: "123456784821", ifsc: "SBIN0001234" });
    assert.deepEqual(m, { type: "BANK", accountHolderName: "R*** K****", accountNumber: "XXXXXXXX4821", ifsc: "SBIN0001234" });
    assert.ok(!JSON.stringify(m).includes("12345678") && !JSON.stringify(m).includes("Ravi"));
  });
});

describe("saving payout details (user form rules)", () => {
  const bad: Array<[string, Record<string, unknown>, string]> = [
    ["UPI without @", { ...UPI, upiId: "ravikumar" }, "Enter a valid UPI ID, like name@okaxis."],
    ["UPI with a space", { ...UPI, upiId: "ravi kumar@okaxis" }, "Enter a valid UPI ID, like name@okaxis."],
    ["UPI with a digit-first provider", { ...UPI, upiId: "ravi@1bank" }, "Enter a valid UPI ID, like name@okaxis."],
    ["IFSC too short", { ...BANK, ifsc: "SBIN000123" }, "Enter a valid 11-character IFSC code, like SBIN0001234."],
    ["IFSC without the 5th-character zero", { ...BANK, ifsc: "SBIN1001234" }, "Enter a valid 11-character IFSC code, like SBIN0001234."],
    ["account number with letters", { ...BANK, accountNumber: "12345ABC4821", confirmAccountNumber: "12345ABC4821" }, "Enter a valid account number (digits only)."],
    ["account number of 19 digits", { ...BANK, accountNumber: "1".repeat(19), confirmAccountNumber: "1".repeat(19) }, "Enter a valid account number (digits only)."],
    ["confirmation differs", { ...BANK, confirmAccountNumber: "123456784822" }, "The account numbers don't match."],
    ["confirmation missing", { ...BANK, confirmAccountNumber: undefined }, "The account numbers don't match."],
    ["holder name missing", { ...BANK, accountHolderName: " " }, "Enter the account holder's name as the bank has it."],
  ];
  for (const [name, body, message] of bad) {
    test(`refused: ${name}`, async () => {
      const r = await call("POST", "/payout-methods", student.token, body);
      assert.equal(r.status, 400, r.text);
      assert.equal(r.body.error, message);
    });
  }

  test("a bank account is saved normalised; the confirmation is not stored", async () => {
    const r = await call("POST", "/payout-methods", student.token, BANK);
    assert.equal(r.status, 200, r.text);
    assert.ok(!r.text.includes("4821"), "the response never echoes the number");
    const row = await prisma.payoutMethod.findUniqueOrThrow({ where: { id: r.body.method.id } });
    assert.deepEqual(decryptJson(row.encryptedDetails), { accountHolderName: "Ravi Kumar", accountNumber: "123456784821", ifsc: "SBIN0001234" });
    bankWithdrawalId = (await prisma.withdrawalRequest.create({ data: { partnerId: student.id, payoutMethodId: row.id, amountInPaise: 15000 } })).id;
  });

  test("a UPI ID is saved trimmed and lower-cased", async () => {
    const r = await call("POST", "/payout-methods", student.token, UPI);
    assert.equal(r.status, 200, r.text);
    const row = await prisma.payoutMethod.findUniqueOrThrow({ where: { id: r.body.method.id } });
    assert.deepEqual(decryptJson(row.encryptedDetails), { upiId: "ravi.kumar@okaxis" });
    upiWithdrawalId = (await prisma.withdrawalRequest.create({ data: { partnerId: student.id, payoutMethodId: row.id, amountInPaise: 20000 } })).id;
  });
});

describe("admin view of a withdrawal's payout details", () => {
  const detailsPath = () => `/admin/withdrawals/${bankWithdrawalId}/payout-details`;

  test("a non-admin is refused", async () => {
    assert.equal((await call("GET", detailsPath(), student.token)).status, 403);
    assert.equal((await call("POST", `${detailsPath()}/reveal`, student.token)).status, 403);
    assert.equal((await call("POST", `${detailsPath()}/reveal`, null)).status, 401);
  });

  test("an admin session without two-step verification is refused, even with enforcement off", async () => {
    assert.notEqual(process.env.ADMIN_MFA_ENFORCEMENT, "on");
    for (const [m, p] of [["GET", detailsPath()], ["POST", `${detailsPath()}/reveal`]] as const) {
      const r = await call(m, p, adminNoMfa.token);
      assert.equal(r.status, 403, r.text);
      assert.equal(r.body.code, "MFA_REQUIRED");
      assert.ok(!r.text.includes("4821"));
    }
    assert.equal(await prisma.auditLog.count({ where: { action: "PAYOUT_DETAILS_REVEALED", actorId: adminNoMfa.id } }), 0);
  });

  test("the masked view hides the number and the name, and is not cached", async () => {
    const r = await call("GET", detailsPath(), adminMfa);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.cache, "no-store");
    assert.equal(r.body.masked, true);
    assert.deepEqual(r.body.details, { type: "BANK", accountHolderName: "R*** K****", accountNumber: "XXXXXXXX4821", ifsc: "SBIN0001234" });
    assert.ok(!r.text.includes("123456784821") && !r.text.includes("Ravi") && !r.text.includes("encrypted"));
  });

  test("reveal returns the full details, is not cached, and is audit-logged without them", async () => {
    const before = await prisma.auditLog.count({ where: { action: "PAYOUT_DETAILS_REVEALED", target: bankWithdrawalId } });
    const r = await call("POST", `${detailsPath()}/reveal`, adminMfa);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.cache, "no-store");
    assert.deepEqual(r.body.details, { type: "BANK", accountHolderName: "Ravi Kumar", accountNumber: "123456784821", ifsc: "SBIN0001234" });

    const logs = await prisma.auditLog.findMany({ where: { action: "PAYOUT_DETAILS_REVEALED", target: bankWithdrawalId } });
    assert.equal(logs.length, before + 1);
    const log = JSON.stringify(logs.at(-1));
    for (const secret of ["123456784821", "4821", "SBIN0001234", "Ravi"]) assert.ok(!log.includes(secret), `audit entry contains ${secret}`);
    assert.equal((logs.at(-1)!.metadata as { methodType: string }).methodType, "BANK");
  });

  test("UPI: masked, then revealed", async () => {
    const m = await call("GET", `/admin/withdrawals/${upiWithdrawalId}/payout-details`, adminMfa);
    assert.deepEqual(m.body.details, { type: "UPI", upiId: "ra****@okaxis" });
    const r = await call("POST", `/admin/withdrawals/${upiWithdrawalId}/payout-details/reveal`, adminMfa);
    assert.deepEqual(r.body.details, { type: "UPI", upiId: "ravi.kumar@okaxis" });
    const log = JSON.stringify(await prisma.auditLog.findFirst({ where: { action: "PAYOUT_DETAILS_REVEALED", target: upiWithdrawalId } }));
    assert.ok(!log.includes("ravi") && !log.includes("okaxis"));
  });

  test("unknown withdrawal: 404", async () => {
    assert.equal((await call("GET", "/admin/withdrawals/zz-missing/payout-details", adminMfa)).status, 404);
    assert.equal((await call("POST", "/admin/withdrawals/zz-missing/payout-details/reveal", adminMfa)).status, 404);
  });

  test("the withdrawals list still carries no payout details", async () => {
    const r = await call("GET", "/admin/withdrawals", adminMfa);
    assert.equal(r.status, 200);
    const mine = r.body.withdrawals.find((w: { id: string }) => w.id === bankWithdrawalId);
    assert.deepEqual(mine.payoutMethod, { type: "BANK", label: "My SBI" });
    assert.ok(!r.text.includes("4821") && !r.text.includes("SBIN") && !r.text.includes("okaxis") && !r.text.includes("encryptedDetails"));
  });

  test("at most 10 reveals per admin per hour; a refused reveal is not logged", async () => {
    const path = `${detailsPath()}/reveal`;
    for (let i = 0; i < 10; i++) assert.equal((await call("POST", path, adminRate)).status, 200, `reveal ${i + 1}`);
    const r = await call("POST", path, adminRate);
    assert.equal(r.status, 429);
    assert.ok(!r.text.includes("4821"));
    assert.equal(await prisma.auditLog.count({ where: { action: "PAYOUT_DETAILS_REVEALED", actorId: adminRateId } }), 10);
  });
});
