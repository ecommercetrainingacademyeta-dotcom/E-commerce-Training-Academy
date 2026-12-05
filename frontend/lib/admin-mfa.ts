/**
 * Helpers for the admin two-step verification pages. Import-free so the Node test runner can load it.
 */

/** A base32 setup key in groups of four, as authenticator apps display them: "ABCD EFGH IJKL …". */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, "").toUpperCase().replace(/(.{4})/g, "$1 ").trim();
}

/** Where the admin area should send a session, from GET /auth/mfa/status. Null = allowed in. */
export function mfaRedirect(status: { enforced: boolean; enrolled: boolean; sessionVerified: boolean } | null): string | null {
  if (!status || !status.enforced || status.sessionVerified) return null;
  return status.enrolled ? "/admin/login?reason=mfa" : "/admin/mfa";
}

/**
 * What the admin area does with the result of GET /auth/mfa/status. A refused session (401/403) signs in
 * again, as before. Any other failure — no answer, a timeout, a server error, the server still waking up —
 * says nothing about the session, so the admin gets a "Try again" page instead of being sent to sign in
 * with a session that is probably fine.
 */
export type AdminGate = { kind: "allow" } | { kind: "redirect"; to: string } | { kind: "retry" };

export function adminMfaGate(
  result: { ok: true; status: { enforced: boolean; enrolled: boolean; sessionVerified: boolean } } | { ok: false; httpStatus: number | null },
): AdminGate {
  if (result.ok) {
    const to = mfaRedirect(result.status);
    return to ? { kind: "redirect", to } : { kind: "allow" };
  }
  if (result.httpStatus === 401 || result.httpStatus === 403) return { kind: "redirect", to: "/admin/login?reason=mfa" };
  return { kind: "retry" };
}

// ---------- A code this tab just got accepted ----------
// The server accepts each authenticator code once and answers a repeat exactly like a wrong code. The
// sign-in page remembers (in this tab only, as a SHA-256 hash) the code it last got accepted, so typing it
// again says so — without sending it, which would also count towards the five-wrong-codes lock.

export const USED_CODE_KEY = "eca.adminUsedCode";
export const CODE_JUST_USED_MESSAGE = "This code was just used — wait for the next one.";
/** A code is valid for at most 90 seconds (its 30-second step and one either side), so that's all we keep. */
export const USED_CODE_MEMORY_MS = 90_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function rememberUsedCode(store: Store | null | undefined, codeHash: string, now = Date.now()): void {
  if (!store || !codeHash) return;
  try {
    store.setItem(USED_CODE_KEY, JSON.stringify({ h: codeHash, at: now }));
  } catch {
    // Storage blocked (private mode): a repeat just gets the server's usual answer.
  }
}

/** Was this code (by hash) accepted in this tab within the last 90 seconds? Forgets older entries. */
export function codeJustUsed(store: Store | null | undefined, codeHash: string, now = Date.now()): boolean {
  if (!store || !codeHash) return false;
  try {
    const raw = store.getItem(USED_CODE_KEY);
    if (!raw) return false;
    const saved = JSON.parse(raw) as { h?: unknown; at?: unknown };
    if (typeof saved.h !== "string" || typeof saved.at !== "number" || now - saved.at > USED_CODE_MEMORY_MS || now < saved.at) {
      store.removeItem(USED_CODE_KEY);
      return false;
    }
    return saved.h === codeHash;
  } catch {
    return false;
  }
}
