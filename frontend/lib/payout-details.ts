/**
 * Referral payout details: the same format rules the backend applies (backend/src/utils/payout-details.ts),
 * checked in the browser first so the user sees the problem before anything is sent.
 */

export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const UPI_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,63}@[a-z][a-z0-9]{1,31}$/;
export const ACCOUNT_NUMBER_PATTERN = /^[0-9]{6,18}$/;

export const normalizeIfsc = (v: string) => v.trim().toUpperCase();
export const normalizeUpiId = (v: string) => v.trim().toLowerCase();
export const normalizeAccountNumber = (v: string) => v.replace(/[\s-]/g, "");

export const PAYOUT_MESSAGES = {
  label: "Give this method a name (2–50 characters).",
  upiId: "Enter a valid UPI ID, like name@okaxis.",
  accountHolderName: "Enter the account holder's name as the bank has it.",
  accountNumber: "Enter a valid account number (digits only).",
  confirmAccountNumber: "The account numbers don't match.",
  ifsc: "Enter a valid 11-character IFSC code, like SBIN0001234.",
} as const;

export type PayoutFormInput =
  | { type: "UPI"; label: string; upiId: string }
  | { type: "BANK"; label: string; accountHolderName: string; accountNumber: string; confirmAccountNumber: string; ifsc: string };

/** The first problem with the form, or null when it can be sent. */
export function payoutFormError(f: PayoutFormInput): string | null {
  const label = f.label.trim();
  if (label.length < 2 || label.length > 50) return PAYOUT_MESSAGES.label;
  if (f.type === "UPI") return UPI_ID_PATTERN.test(normalizeUpiId(f.upiId)) ? null : PAYOUT_MESSAGES.upiId;
  const name = f.accountHolderName.trim();
  if (name.length < 2 || name.length > 100) return PAYOUT_MESSAGES.accountHolderName;
  const account = normalizeAccountNumber(f.accountNumber);
  if (!ACCOUNT_NUMBER_PATTERN.test(account)) return PAYOUT_MESSAGES.accountNumber;
  if (normalizeAccountNumber(f.confirmAccountNumber) !== account) return PAYOUT_MESSAGES.confirmAccountNumber;
  if (!IFSC_PATTERN.test(normalizeIfsc(f.ifsc))) return PAYOUT_MESSAGES.ifsc;
  return null;
}

export type PayoutDetailsView =
  | { type: "UPI"; upiId: string }
  | { type: "BANK"; accountHolderName: string; accountNumber: string; ifsc: string };

/** The rows an admin sees for one withdrawal's destination, in the order a bank transfer form asks for them. */
export function payoutDetailRows(d: PayoutDetailsView): Array<[label: string, value: string]> {
  return d.type === "UPI"
    ? [["UPI ID", d.upiId]]
    : [["Account holder", d.accountHolderName], ["Account number", d.accountNumber], ["IFSC", d.ifsc]];
}

/** How long revealed details stay on screen before they are masked again. */
export const REVEAL_VISIBLE_MS = 60_000;
