/**
 * Client-side checks for the franchise application form. They mirror the backend's rules so people
 * see mistakes before uploading; the backend re-checks everything (including the file bytes).
 * Import-free so the Node test runner can load it.
 */

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const ACCEPTED_TYPES = ["application/pdf", "image/jpeg", "image/png"];
export const ACCEPT_ATTR = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

export type DocumentRequirement = "REQUIRED" | "OPTIONAL" | "NOT_REQUESTED";
export type DocumentRequirements = Record<"PHOTO" | "ADDRESS_PROOF" | "BUSINESS_PLAN", DocumentRequirement>;

export const DOCUMENT_FIELDS = [
  { field: "idProof", kind: "ID_PROOF", label: "ID proof" },
  { field: "photo", kind: "PHOTO", label: "Recent photograph" },
  { field: "addressProof", kind: "ADDRESS_PROOF", label: "Address proof" },
  { field: "businessPlan", kind: "BUSINESS_PLAN", label: "Business plan" },
] as const;

export const DOCUMENT_KIND_LABEL: Record<string, string> = {
  ID_PROOF: "ID proof",
  PHOTO: "Photograph",
  ADDRESS_PROOF: "Address proof",
  BUSINESS_PLAN: "Business plan",
  ADDITIONAL: "Additional document",
};

/** ID proof is always required; the others follow the published requirements. */
export function requirementFor(kind: string, reqs: DocumentRequirements | null): DocumentRequirement {
  if (kind === "ID_PROOF") return "REQUIRED";
  return reqs?.[kind as keyof DocumentRequirements] ?? "NOT_REQUESTED";
}

/**
 * The 10-digit number from how people actually type an Indian mobile: spaces, dashes, dots or brackets,
 * and a +91, 91 or 0 prefix ("+91 98765 43210" → "9876543210"). The backend normalises the same way.
 */
export function normalizeMobile(v: string): string {
  const digits = v.replace(/[\s\-().]/g, "");
  if (/^\+91\d{10}$/.test(digits)) return digits.slice(3);
  if (/^91\d{10}$/.test(digits)) return digits.slice(2);
  if (/^0\d{10}$/.test(digits)) return digits.slice(1);
  return digits;
}

export function isValidMobile(v: string): boolean {
  return /^[6-9]\d{9}$/.test(normalizeMobile(v));
}

/** A PIN code without the spaces or dash people sometimes type ("500 001" → "500001"). */
export function normalizePincode(v: string): string {
  return v.replace(/[\s-]/g, "");
}

/** Indian PIN code: six digits, never starting with 0 (the backend applies the same rule). */
export function isValidPincode(v: string): boolean {
  return /^[1-9]\d{5}$/.test(normalizePincode(v));
}

export const PINCODE_MESSAGE = "Enter a valid 6-digit PIN code.";
/** Under the locked email field: the application always uses the signed-in account's verified email. */
export const EMAIL_CHANGE_HINT = "To use a different email, sign in with that account.";
export const MOBILE_MESSAGE = "Enter a 10-digit Indian mobile number (for example 98765 43210).";

/** Whole rupees, 0 to ₹1,00,00,00,000; commas and a leading ₹ are allowed. Empty means not given. */
export function parseInvestment(v: string): { ok: true; value: string | null } | { ok: false } {
  const s = v.replace(/[₹,\s]/g, "");
  if (s === "") return { ok: true, value: null };
  if (!/^\d{1,10}$/.test(s) || Number(s) > 1_000_000_000) return { ok: false };
  return { ok: true, value: String(Number(s)) };
}

export function checkFile(f: { size: number; type: string; name: string }): string | null {
  if (f.size === 0) return `${f.name} is empty.`;
  if (f.size > MAX_DOCUMENT_BYTES) return `${f.name} is larger than 5 MB.`;
  if (!ACCEPTED_TYPES.includes(f.type === "image/jpg" ? "image/jpeg" : f.type)) return `${f.name} must be a PDF, JPEG or PNG file.`;
  return null;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** "500000" → "₹5,00,000" (Indian grouping; whole rupees). */
export function formatRupees(v: number | string): string {
  const s = String(v);
  if (!/^\d+$/.test(s)) return "—";
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `₹${rest ? `${rest},${last3}` : last3}`;
}

/** The application form's three steps, in order. */
export const APPLICATION_STEPS = ["Applicant details", "Business details", "Documents and confirmation"] as const;

export interface StepValues {
  applicantName: string;
  mobile: string;
  stateId: string;
  districtId: string;
  address: string;
  pincode: string;
  investmentCapacityInr: string;
}

/**
 * The first problem that stops the applicant leaving step 0 or 1 (the same rules the backend applies on
 * submit), or null. Step 2 (documents) is checked on submit, where the files are.
 */
export function applicationStepProblem(step: number, v: StepValues): string | null {
  return applicationStepIssue(step, v)?.message ?? null;
}

/** The same check, with the field to put the cursor on (its input id), so the problem is never off-screen. */
export function applicationStepIssue(step: number, v: StepValues): { field: keyof StepValues; message: string } | null {
  if (step === 0) {
    if (v.applicantName.trim().length < 2) return { field: "applicantName", message: "Enter your full name." };
    if (!isValidMobile(v.mobile)) return { field: "mobile", message: MOBILE_MESSAGE };
    if (!v.stateId) return { field: "stateId", message: "Choose your state or union territory." };
    if (!v.districtId) return { field: "districtId", message: "Choose the district you want to serve." };
    if (v.address.trim().length < 10) return { field: "address", message: "Enter your full address (at least 10 characters)." };
    if (!isValidPincode(v.pincode)) return { field: "pincode", message: PINCODE_MESSAGE };
  }
  if (step === 1 && !parseInvestment(v.investmentCapacityInr).ok) return { field: "investmentCapacityInr", message: "Investment capacity must be a whole number of rupees, up to ₹100 crore." };
  return null;
}

// ---------- Submitting on a backend that may be waking up ----------
// The free Render instance sleeps when idle and takes up to about a minute to wake, so a submission can
// be slow, time out in the browser, or lose its connection after the server has already saved it.

export const SUBMITTING_MESSAGE = "Submitting… this can take up to a minute. Please keep this page open.";
/** The browser gives up on the submission after this long, then asks the server whether it was saved. */
export const SUBMIT_TIMEOUT_MS = 120_000;
/** The follow-up "was it saved?" check gets its own, shorter limit. */
export const SAVED_CHECK_TIMEOUT_MS = 30_000;
export const NO_RESPONSE_MESSAGE = "We couldn't reach our server, so your application wasn't sent. Check your connection and try again.";

/**
 * After a failed submission: could the server have saved it anyway? `response` is null when no answer came
 * back (timeout, lost connection). Gateway errors without one of our error codes are the hosting proxy
 * answering while the server may still be working. Any answer from our API itself (it carries a code, or
 * is a plain 4xx/500) means nothing was saved.
 */
export function submitOutcomeUnknown(response: { status: number; code?: unknown } | null): boolean {
  if (!response) return true;
  return [502, 503, 504].includes(response.status) && response.code === undefined;
}

export const ALREADY_APPLIED_MESSAGE = "You already have an open franchise application.";

/**
 * The server refused the submission because this account already has an open application, typically a
 * retry after a submission that did save. Not an error for the applicant: they belong on its status page.
 * (DUPLICATE_MOBILE is different: another account's application uses the number, so it stays an error.)
 */
export function alreadyApplied(response: { code?: unknown; message?: unknown } | null): boolean {
  if (!response) return false;
  return response.code === "APPLICATION_EXISTS" || response.message === ALREADY_APPLIED_MESSAGE;
}

/** Statuses that end an application; any other status means the applicant has an open one. */
export const CLOSED_APPLICATION_STATUSES = ["REJECTED", "WITHDRAWN"];

/** Does GET /franchise/applications/me show an open application (so the submission was saved)? */
export function hasOpenApplication(me: { application?: { status?: unknown } | null } | null | undefined): boolean {
  const status = me?.application?.status;
  return typeof status === "string" && !CLOSED_APPLICATION_STATUSES.includes(status);
}

/** Basis points as a percentage: 8000 → "80%", 1250 → "12.5%". */
export function formatShareBps(bps: number): string {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) return "—";
  return `${bps % 100 === 0 ? bps / 100 : (bps / 100).toFixed(2).replace(/0+$/, "")}%`;
}

/** Applicant-facing order of the journey; REJECTED is shown separately. */
export const STATUS_STEPS = [
  { status: "APPLICATION_SUBMITTED", label: "Application submitted" },
  { status: "UNDER_REVIEW", label: "Under review" },
  { status: "INTERVIEW_DISCUSSION", label: "Interview / discussion" },
  { status: "APPROVED", label: "Approved" },
  { status: "PAYMENT_PENDING", label: "Payment pending" },
  { status: "AGREEMENT_PENDING", label: "Agreement pending" },
  { status: "ACTIVE_FRANCHISE", label: "Active franchise" },
] as const;

export function stepIndex(status: string): number {
  return STATUS_STEPS.findIndex((s) => s.status === status);
}
