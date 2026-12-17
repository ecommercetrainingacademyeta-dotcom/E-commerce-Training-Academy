/**
 * Referral payout details (bank account or UPI ID): the format rules applied when a user saves them, and
 * the masked form an admin sees before choosing to reveal the full value. The frontend form mirrors the
 * rules in frontend/lib/payout-details.ts.
 */

/** IFSC: 4 letters (bank), a zero, then 6 letters or digits (branch) — e.g. SBIN0001234. */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
/** UPI ID (VPA): a handle of letters, digits, dot, hyphen or underscore, "@", then the provider's letters/digits. */
export const UPI_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,63}@[a-z][a-z0-9]{1,31}$/;
/** Indian bank account numbers are digits only, at most 18 long. */
export const ACCOUNT_NUMBER_PATTERN = /^[0-9]{6,18}$/;

export const normalizeIfsc = (v: string) => v.trim().toUpperCase();
export const normalizeUpiId = (v: string) => v.trim().toLowerCase();
/** Spaces and hyphens people type to group the digits are dropped. */
export const normalizeAccountNumber = (v: string) => v.replace(/[\s-]/g, "");

export type PayoutDetails =
  | { type: "UPI"; upiId: string }
  | { type: "BANK"; accountHolderName: string; accountNumber: string; ifsc: string };

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Reads the decrypted details of a method; missing fields become "" (older rows were checked less strictly). */
export function readPayoutDetails(type: "UPI" | "BANK", raw: unknown): PayoutDetails {
  const d = (raw ?? {}) as Record<string, unknown>;
  return type === "UPI"
    ? { type, upiId: str(d.upiId) }
    : { type, accountHolderName: str(d.accountHolderName), accountNumber: str(d.accountNumber), ifsc: str(d.ifsc) };
}

/** Last 4 digits only: "123456784821" → "XXXXXXXX4821". Short values are hidden completely. */
export function maskAccountNumber(v: string) {
  if (v.length <= 4) return "X".repeat(Math.max(v.length, 4));
  return "X".repeat(v.length - 4) + v.slice(-4);
}

/** First letter of each word: "Ravi Kumar" → "R*** K****". */
export const maskName = (v: string) =>
  v.trim().split(/\s+/).filter(Boolean).map((w) => w[0] + "*".repeat(Math.max(w.length - 1, 1))).join(" ");

/** First 2 characters of the handle, provider kept: "ravi.kumar@okaxis" → "ra****@okaxis". */
export function maskUpiId(v: string) {
  const at = v.lastIndexOf("@");
  const handle = at >= 0 ? v.slice(0, at) : v;
  const provider = at >= 0 ? v.slice(at) : "";
  return `${handle.slice(0, handle.length > 2 ? 2 : 1)}****${provider}`;
}

/** What an admin sees without revealing. The IFSC (a public branch code) is kept in full. */
export function maskPayoutDetails(d: PayoutDetails): PayoutDetails {
  return d.type === "UPI"
    ? { type: "UPI", upiId: maskUpiId(d.upiId) }
    : { type: "BANK", accountHolderName: maskName(d.accountHolderName), accountNumber: maskAccountNumber(d.accountNumber), ifsc: d.ifsc };
}
