import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

/** An optional setting; blank or whitespace-only counts as unset (a dashboard entry left empty). */
function optional(name: string): string | undefined {
  const value = process.env[name];
  return value?.trim() ? value : undefined;
}

const isProduction = process.env.NODE_ENV === "production";

/** Used only when CORS_ORIGINS is unset — production must never fall back to localhost. */
const DEFAULT_CORS_ORIGIN = isProduction
  ? "https://ecommercetrainingacademyeta.com,https://www.ecommercetrainingacademyeta.com"
  : "http://localhost:3000";

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  isProduction,
  port: Number(process.env.PORT ?? 5000),

  databaseUrl: required("DATABASE_URL"),

  /** Signs the API's own session tokens. */
  jwtSecret: required("JWT_SECRET"),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",

  /**
   * Signs the short-lived "this email is verified" token used between OTP and registration. Blank
   * counts as unset: jwt.sign throws on an empty secret, which broke every sign-up verification.
   */
  emailVerificationSecret: optional("EMAIL_VERIFICATION_SECRET") ?? required("JWT_SECRET"),

  /** Encrypts payout details at rest (AES-256-GCM, 64 hex chars). */
  appEncryptionKey: process.env.APP_ENCRYPTION_KEY ?? "",

  /** Public frontend URL, for links in emails (receipts, course access). */
  siteUrl: (process.env.SITE_URL || (isProduction ? "https://www.ecommercetrainingacademyeta.com" : "http://localhost:3000")).replace(/\/+$/, ""),

  corsOrigins: (process.env.CORS_ORIGINS || DEFAULT_CORS_ORIGIN)
    .split(",")
    // Browsers send the Origin without a trailing slash, so "https://site.com/" would never match.
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean),

  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID ?? "",
    keySecret: process.env.RAZORPAY_KEY_SECRET ?? "",
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? "",
  },

  email: {
    provider: process.env.EMAIL_PROVIDER ?? "console",
    resendApiKey: process.env.RESEND_API_KEY ?? "",
    from: process.env.EMAIL_FROM ?? "",
  },

  blobToken: process.env.BLOB_READ_WRITE_TOKEN ?? "",
} as const;

/**
 * Names (never values) of production settings that are missing or unusable. The server still
 * starts — each feature fails with a clear error on use — but this makes the gap visible in the
 * Render logs at boot instead of on a customer's first checkout.
 */
export function productionConfigProblems(): string[] {
  if (!isProduction) return [];
  const problems: string[] = [];
  const need = (name: string) => {
    if (!process.env[name]) problems.push(`${name} is not set`);
  };
  need("CORS_ORIGINS");
  const verificationSecret = process.env.EMAIL_VERIFICATION_SECRET;
  if (verificationSecret === undefined) {
    problems.push("EMAIL_VERIFICATION_SECRET is not set (using JWT_SECRET)");
  } else if (!verificationSecret.trim()) {
    problems.push("EMAIL_VERIFICATION_SECRET is set but blank — using JWT_SECRET instead; delete it or give it a value");
  }
  need("RAZORPAY_KEY_ID");
  need("RAZORPAY_KEY_SECRET");
  need("RAZORPAY_WEBHOOK_SECRET");
  if ((process.env.APP_ENCRYPTION_KEY ?? "").length !== 64) {
    problems.push("APP_ENCRYPTION_KEY must be a 64-character hex string (payout details can't be saved)");
  }
  const provider = process.env.EMAIL_PROVIDER ?? "console";
  if (provider === "resend") {
    need("RESEND_API_KEY");
    need("EMAIL_FROM");
    const apiKey = process.env.RESEND_API_KEY ?? "";
    if (apiKey && !apiKey.startsWith("re_")) problems.push("RESEND_API_KEY does not look like a Resend key (expected re_...)");
    // Resend's shared onboarding domain only delivers to the account owner's own address.
    if (/@resend\.dev>?\s*$/i.test(process.env.EMAIL_FROM ?? "")) {
      problems.push("EMAIL_FROM uses resend.dev — OTP emails will only reach the Resend account owner; use an address on your verified domain");
    }
  } else {
    problems.push(`EMAIL_PROVIDER is "${provider}" — set it to "resend" or verification emails will fail`);
  }
  if (env.corsOrigins.some((o) => o.includes("localhost"))) {
    problems.push("CORS_ORIGINS includes a localhost origin");
  }
  for (const origin of env.corsOrigins) {
    if (!/^https:\/\/[^/]+$/.test(origin)) problems.push(`CORS_ORIGINS entry "${origin}" is not a bare https origin (https://host, no path)`);
  }
  return problems;
}
