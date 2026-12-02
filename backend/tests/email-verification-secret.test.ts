/**
 * EMAIL_VERIFICATION_SECRET left blank on Render made jwt.sign throw after every correct sign-up code
 * ("Internal server error" on Verify & Continue). Blank must behave exactly like unset: fall back to
 * JWT_SECRET, and say so in the boot warnings. The env is read once at import, so each case runs in a
 * fresh Node process with exactly that environment (no .env file loaded, nothing connected to).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const BACKEND = fileURLToPath(new URL("..", import.meta.url));
const JWT_SECRET = "test-only-jwt-0123456789abcdef";

const CHILD = `
Promise.all([import("./src/config/env.ts"), import("./src/utils/tokens.ts"), import("jsonwebtoken")]).then(([config, tokens, jwt]) => {
  const token = tokens.signEmailVerificationToken("Student@Example.test");
  let verifiesWithJwtSecret = true;
  try { jwt.default.verify(token, process.env.JWT_SECRET); } catch { verifiesWithJwtSecret = false; }
  console.log(JSON.stringify({
    usesJwtSecret: config.env.emailVerificationSecret === process.env.JWT_SECRET,
    verifiesWithJwtSecret,
    roundTrip: tokens.verifyEmailVerificationToken(token),
    warnings: config.productionConfigProblems().filter((p) => p.startsWith("EMAIL_VERIFICATION_SECRET")),
  }));
});`;

interface Result {
  usesJwtSecret: boolean;
  verifiesWithJwtSecret: boolean;
  roundTrip: string | null;
  warnings: string[];
}

/** undefined = EMAIL_VERIFICATION_SECRET not set at all. */
function run(secret: string | undefined, nodeEnv = "production"): Result {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    SYSTEMROOT: process.env.SYSTEMROOT ?? "",
    DOTENV_CONFIG_PATH: "does-not-exist.env", // never pick up a developer's real .env
    NODE_ENV: nodeEnv,
    JWT_SECRET,
    DATABASE_URL: "postgresql://postgres@127.0.0.1:1/none",
  };
  if (secret !== undefined) env.EMAIL_VERIFICATION_SECRET = secret;
  const r = spawnSync(process.execPath, ["--import", "tsx", "-e", CHILD], { cwd: BACKEND, env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop()!) as Result;
}

const BLANK_WARNING = "EMAIL_VERIFICATION_SECRET is set but blank — using JWT_SECRET instead; delete it or give it a value";

for (const [label, value] of [["blank", ""], ["whitespace-only", "  \t "]] as const) {
  test(`${label} EMAIL_VERIFICATION_SECRET falls back to JWT_SECRET and verification still works`, () => {
    const r = run(value);
    assert.equal(r.usesJwtSecret, true);
    assert.equal(r.verifiesWithJwtSecret, true);
    assert.equal(r.roundTrip, "student@example.test");
    assert.deepEqual(r.warnings, [BLANK_WARNING]);
  });
}

test("unset EMAIL_VERIFICATION_SECRET falls back to JWT_SECRET with a plain boot note", () => {
  const r = run(undefined);
  assert.equal(r.usesJwtSecret, true);
  assert.equal(r.roundTrip, "student@example.test");
  assert.deepEqual(r.warnings, ["EMAIL_VERIFICATION_SECRET is not set (using JWT_SECRET)"]);
});

test("a real EMAIL_VERIFICATION_SECRET is used as its own key, with no warning", () => {
  const r = run("test-only-verification-secret-fedcba9876543210");
  assert.equal(r.usesJwtSecret, false);
  assert.equal(r.verifiesWithJwtSecret, false);
  assert.equal(r.roundTrip, "student@example.test");
  assert.deepEqual(r.warnings, []);
});

test("blank EMAIL_VERIFICATION_SECRET also works outside production (no boot warnings there)", () => {
  const r = run("", "development");
  assert.equal(r.usesJwtSecret, true);
  assert.equal(r.roundTrip, "student@example.test");
  assert.deepEqual(r.warnings, []);
});
