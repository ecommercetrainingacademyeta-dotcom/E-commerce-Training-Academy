// Run with `npm test` (Node strips the TypeScript types of the imported module).
import { test } from "node:test";
import assert from "node:assert/strict";
import { adminMfaGate, CODE_JUST_USED_MESSAGE, codeJustUsed, groupSecret, mfaRedirect, rememberUsedCode, USED_CODE_KEY, USED_CODE_MEMORY_MS } from "../lib/admin-mfa.ts";

test("setup keys are shown in groups of four, upper-case", () => {
  assert.equal(groupSecret("jbswy3dpehpk3pxp"), "JBSW Y3DP EHPK 3PXP");
  assert.equal(groupSecret("ABCDE"), "ABCD E");
});

test("the admin area sends unverified sessions to set up or sign in again; verified or unenforced pass", () => {
  assert.equal(mfaRedirect({ enforced: true, enrolled: false, sessionVerified: false }), "/admin/mfa");
  assert.equal(mfaRedirect({ enforced: true, enrolled: true, sessionVerified: false }), "/admin/login?reason=mfa");
  assert.equal(mfaRedirect({ enforced: true, enrolled: true, sessionVerified: true }), null);
  assert.equal(mfaRedirect({ enforced: false, enrolled: false, sessionVerified: false }), null);
  assert.equal(mfaRedirect(null), null);
});

test("the admin area's session check: a refused session signs in again; any other failure offers Try again", () => {
  const verified = { enforced: true, enrolled: true, sessionVerified: true };
  assert.deepEqual(adminMfaGate({ ok: true, status: verified }), { kind: "allow" });
  assert.deepEqual(adminMfaGate({ ok: true, status: { ...verified, sessionVerified: false } }), { kind: "redirect", to: "/admin/login?reason=mfa" });
  assert.deepEqual(adminMfaGate({ ok: true, status: { enforced: true, enrolled: false, sessionVerified: false } }), { kind: "redirect", to: "/admin/mfa" });
  for (const httpStatus of [401, 403]) assert.deepEqual(adminMfaGate({ ok: false, httpStatus }), { kind: "redirect", to: "/admin/login?reason=mfa" }, String(httpStatus));
  // No answer (network, cold start), timeouts, rate limits and server errors say nothing about the session.
  for (const httpStatus of [null, 408, 429, 500, 502, 503, 504]) assert.deepEqual(adminMfaGate({ ok: false, httpStatus }), { kind: "retry" }, String(httpStatus));
});

const memoryStore = () => {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test("a code this tab just got accepted is recognised for 90 seconds, by hash only", () => {
  const s = memoryStore();
  const t0 = 1_800_000_000_000;
  assert.equal(codeJustUsed(s, "hash-a", t0), false, "nothing remembered yet");
  rememberUsedCode(s, "hash-a", t0);
  assert.deepEqual([...s.m.keys()], [USED_CODE_KEY], "one key");
  assert.equal(codeJustUsed(s, "hash-a", t0 + 5_000), true, "same code a few seconds later");
  assert.equal(codeJustUsed(s, "hash-b", t0 + 5_000), false, "the next code is sent as normal");
  assert.equal(codeJustUsed(s, "hash-a", t0 + USED_CODE_MEMORY_MS), true, "still within 90 s");
  assert.equal(codeJustUsed(s, "hash-a", t0 + USED_CODE_MEMORY_MS + 1), false, "forgotten after 90 s");
  assert.equal(s.m.size, 0, "and removed");
  assert.equal(CODE_JUST_USED_MESSAGE, "This code was just used — wait for the next one.");
});

test("the used-code memory fails safe: no storage, blocked storage, junk or a clock change", () => {
  assert.equal(codeJustUsed(null, "h"), false);
  rememberUsedCode(null, "h"); // no throw
  const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} };
  rememberUsedCode(blocked, "h");
  assert.equal(codeJustUsed(blocked, "h"), false);
  const s = memoryStore();
  s.setItem(USED_CODE_KEY, "not json");
  assert.equal(codeJustUsed(s, "h"), false);
  s.setItem(USED_CODE_KEY, JSON.stringify({ h: "h", at: 2_000 }));
  assert.equal(codeJustUsed(s, "h", 1_000), false, "a time before it was saved (clock moved back) is ignored");
  assert.equal(codeJustUsed(s, "", 2_000), false, "no hash (Web Crypto unavailable): never blocks a code");
});
