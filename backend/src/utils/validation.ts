import { z } from "zod";
import {
  ACCOUNT_NUMBER_PATTERN,
  IFSC_PATTERN,
  UPI_ID_PATTERN,
  normalizeAccountNumber,
  normalizeIfsc,
  normalizeUpiId,
} from "./payout-details.js";

export const registerSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email().toLowerCase(),
  phone: z.string().min(10).max(15),
  username: z
    .string()
    .min(3)
    .max(30)
    .regex(/^[a-z0-9_]+$/i, "Username can only contain letters, numbers, and underscores")
    .toLowerCase(),
  password: z.string().min(8).max(72),
  referralCode: z.string().max(16).optional().nullable(),
  preferredLanguageCode: z.string().max(10).optional().nullable(),
});

// Password-reset codes (LOGIN_RESET) are sent and redeemed only through /auth/forgot-password
// and /auth/reset-password, never through these generic email-verification endpoints.
export const sendOtpSchema = z.object({
  email: z.string().email().toLowerCase(),
  purpose: z.enum(["REGISTER"]),
});

export const verifyOtpSchema = z.object({
  email: z.string().email().toLowerCase(),
  code: z.string().length(6),
  purpose: z.enum(["REGISTER"]),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72, "Password must be 72 characters or fewer"),
});

export const createOrderSchema = z.object({
  courseId: z.string().min(1),
  selectedLanguage: z.string().optional().nullable(),
  referralCode: z.string().max(16).optional().nullable(),
});

/** The only messages a payout-method error may show the user (zod's own text can echo the submitted value). */
export const PAYOUT_METHOD_MESSAGES = {
  label: "Give this method a name (2–50 characters).",
  upiId: "Enter a valid UPI ID, like name@okaxis.",
  accountHolderName: "Enter the account holder's name as the bank has it.",
  accountNumber: "Enter a valid account number (digits only).",
  confirmAccountNumber: "The account numbers don't match.",
  ifsc: "Enter a valid 11-character IFSC code, like SBIN0001234.",
} as const;
const M = PAYOUT_METHOD_MESSAGES;

const payoutLabel = z.string(M.label).trim().min(2, M.label).max(50, M.label);

// confirmAccountNumber is only compared with accountNumber; it is never stored.
export const payoutMethodSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("UPI"),
    label: payoutLabel,
    upiId: z.string(M.upiId).max(100, M.upiId).transform(normalizeUpiId).pipe(z.string().regex(UPI_ID_PATTERN, M.upiId)),
  }),
  z
    .object({
      type: z.literal("BANK"),
      label: payoutLabel,
      accountHolderName: z.string(M.accountHolderName).trim().min(2, M.accountHolderName).max(100, M.accountHolderName),
      accountNumber: z.string(M.accountNumber).max(40, M.accountNumber).transform(normalizeAccountNumber).pipe(z.string().regex(ACCOUNT_NUMBER_PATTERN, M.accountNumber)),
      confirmAccountNumber: z.string(M.confirmAccountNumber).max(40, M.confirmAccountNumber).transform(normalizeAccountNumber),
      ifsc: z.string(M.ifsc).max(20, M.ifsc).transform(normalizeIfsc).pipe(z.string().regex(IFSC_PATTERN, M.ifsc)),
    })
    .refine((d) => d.accountNumber === d.confirmAccountNumber, { message: M.confirmAccountNumber, path: ["confirmAccountNumber"] }),
]);

export const withdrawalRequestSchema = z.object({
  payoutMethodId: z.string().min(1),
  amountInPaise: z.number().int().positive(),
});

export const referralClaimSchema = z.object({
  studentName: z.string().trim().min(2).max(100),
  studentPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9]{10,15}$/, "Enter a valid 10–15 digit phone number"),
  courseId: z.string().min(1),
  // UPI UTRs are 12 digits; allow bank/UPI reference variants but keep it to plain alphanumerics.
  utr: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{10,30}$/, "Enter a valid UTR / payment reference (10–30 letters or digits)"),
});

export const jobApplicationSchema = z.object({
  jobId: z.string().min(1),
  applicantName: z.string().min(2).max(100),
  email: z.string().email(),
  phone: z.string().min(10).max(15),
  coverNote: z.string().max(2000).optional(),
});

export const reviewSchema = z.object({
  customerName: z.string().min(2).max(100),
  rating: z.number().int().min(1).max(5),
  text: z.string().min(2).max(1000),
  isApproved: z.boolean().optional(),
  displayOrder: z.number().int().optional(),
});

export const courseSchema = z.object({
  slug: z.string().min(2).max(80).regex(/^[a-z0-9-]+$/),
  type: z.enum(["EBOOK", "VIDEO", "ZOOM", "CENTRE"]),
  title: z.string().min(2).max(150),
  shortDescription: z.string().min(2).max(300),
  description: z.string().min(2).max(5000),
  priceInPaise: z.number().int().positive(),
  commissionInPaise: z.number().int().nonnegative(),
  isActive: z.boolean().default(true),
  metadata: z.record(z.string(), z.any()).optional(),
});

/**
 * PATCH body: omitted fields stay as they are. `isActive` has no default here — with the create
 * schema's `.default(true)`, `.partial()` would re-activate a package on every edit that left it out.
 * `metadata` is a patch merged onto the stored object (see mergeCourseMetadata).
 */
export const courseUpdateSchema = courseSchema.extend({ isActive: z.boolean() }).partial();

const centreText = (max: number) => z.string().trim().max(max).nullable().optional();

/**
 * Details an admin configures for an offline centre (CENTRE) package, stored in Course.metadata and
 * shown to buyers. Each key is optional (left unchanged); null or "" clears it.
 */
export const centreMetadataSchema = z
  .object({
    address: centreText(500),
    mapUrl: z.union([z.url({ protocol: /^https?$/, message: "Map link must be an http(s) URL" }).max(1000), z.literal(""), z.null()]).optional(),
    dates: centreText(300),
    schedule: centreText(2000),
    inclusions: centreText(1000),
    notes: centreText(2000),
  })
  .strict();

export const moduleSchema = z.object({
  title: z.string().min(1).max(150),
  displayOrder: z.number().int().optional(),
});

export const lessonSchema = z.object({
  title: z.string().min(1).max(150),
  videoUrl: z.string().min(1).optional().nullable(),
  subtitleUrl: z.string().min(1).optional().nullable(),
  displayOrder: z.number().int().optional(),
});

export const languageSchema = z.object({
  code: z
    .string()
    .min(2)
    .max(10)
    .regex(/^[a-z-]+$/i, "Code should look like an ISO language code, e.g. hi, en, brx")
    .toLowerCase(),
  name: z.string().min(1).max(60),
  nativeName: z.string().min(1).max(60),
  isActive: z.boolean().default(true),
  displayOrder: z.number().int().default(0),
});

/**
 * PATCH body: omitted fields stay as they are. Without this, `.partial()` keeps the create schema's
 * defaults, so a name-only edit would re-activate a language and reset its display order.
 */
export const languageUpdateSchema = languageSchema.extend({ isActive: z.boolean(), displayOrder: z.number().int() }).partial();

export const courseLanguageVideoSchema = z.object({
  videoUrl: z.string().min(1).optional().nullable(),
  subtitleUrl: z.string().min(1).optional().nullable(),
  ebookUrl: z.string().min(1).optional().nullable(),
});

export const employeeSchema = z.object({
  employeeCode: z.string().min(2).max(30),
  name: z.string().min(2).max(100),
  position: z.string().min(2).max(100),
  joiningDate: z.string(),
  salaryInPaise: z.number().int().nonnegative(),
  workType: z.enum(["WORK_FROM_HOME", "OFFICE", "HYBRID"]),
  status: z.enum(["ACTIVE", "ON_LEAVE", "TERMINATED"]).default("ACTIVE"),
  notes: z.string().max(1000).optional(),
});

export const jobPostingSchema = z.object({
  title: z.string().min(2).max(150),
  description: z.string().min(2).max(5000),
  eligibility: z.string().min(2).max(2000),
  salary: z.string().min(1).max(100),
  workType: z.enum(["WORK_FROM_HOME", "OFFICE", "HYBRID"]),
  workingHours: z.string().min(1).max(100),
  isActive: z.boolean().default(true),
});

// ---------- Partner ID cards ----------

// Photos are cropped and re-encoded in the browser (~50–150 KB); the cap keeps a crafted upload
// from bloating every card read. Base64 inflates by 4/3, so 700k chars ≈ 512 KB of image.
const cardPhoto = z
  .string()
  .max(700_000, "Photo is too large — please use an image under 500 KB")
  .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/, "Photo must be a JPG, PNG or WebP image");

const cardSignature = z
  .string()
  .max(300_000, "Signature image is too large")
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/, "Signature must be a PNG image");

const cardPhone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ]{10,17}$/, "Enter a valid 10–15 digit mobile number");

// The card's fonts only carry Latin glyphs, so anything else would print as blank boxes.
const cardName = z
  .string()
  .trim()
  .min(2, "Enter the full name")
  .max(40, "Name must be 40 characters or fewer")
  .regex(/^[A-Za-z][A-Za-z .'-]*$/, "Use English letters for the name as it should print on the card");

const cardLocation = z
  .string()
  .trim()
  .min(2, "Enter the location")
  .max(48, "Location must be 48 characters or fewer")
  .regex(/^[A-Za-z0-9 .,'()/-]+$/, "Use English letters for the location");

const cardDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "Use a valid date");

export const partnerCardRequestSchema = z.object({
  fullName: cardName,
  location: cardLocation,
  phone: cardPhone,
  photo: cardPhoto,
});

export const partnerCardPhotoSchema = z.object({ photo: cardPhoto });

export const partnerCardAdminUpdateSchema = z
  .object({
    fullName: cardName,
    role: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9 &.,'()/-]+$/, "Use English letters for the role"),
    location: cardLocation,
    email: z.string().trim().email().max(60),
    phone: cardPhone,
    validFrom: cardDate.nullable(),
    photo: cardPhoto,
    signature: cardSignature.nullable(),
    adminNote: z.string().trim().max(500).nullable(),
    /** Per-partner reissue fee override (paise); null falls back to Partner Card Settings. */
    reissueFeeInPaise: z.number().int().min(0).max(10_000_000).nullable(),
  })
  .partial();

export const partnerCardAdminIssueSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  location: cardLocation,
  validFrom: cardDate.optional(),
});

export const partnerCardReviewSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
  adminNote: z.string().trim().max(500).optional(),
  validFrom: cardDate.optional(),
});

export const partnerCardStatusSchema = z.object({
  status: z.enum(["ACTIVE", "INACTIVE"]),
  adminNote: z.string().trim().max(500).optional(),
});

export const partnerCardReissueSchema = z.object({
  fullName: cardName,
  location: cardLocation,
  phone: cardPhone,
  /** New photo; omit to keep the current one. */
  photo: cardPhoto.optional(),
  reason: z.string().trim().min(3, "Tell us why you need a new card").max(200),
});

export const partnerCardSettingsSchema = z.object({
  // The first card is always the free request, so at least one is free.
  freeCardsAllowed: z.number().int().min(1, "At least the first card is free").max(10),
  reissueFeeInPaise: z.number().int().min(0).max(10_000_000),
  reissuePaymentEnabled: z.boolean(),
});
