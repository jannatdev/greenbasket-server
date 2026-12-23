import dotenv from 'dotenv';

dotenv.config();

interface EnvConfig {
  PORT: number;
  NODE_ENV: string;
  DATABASE_URL: string;
  IMGBB_API_KEY: string;
  /** Frontend origin used for Stripe success/cancel redirects. */
  APP_BASE_URL: string;
  /**
   * Origin of the Next.js app that hosts Better Auth
   * (`/api/auth/*`). Used to verify a session cookie that was sent
   * without a Bearer token. Defaults to `APP_BASE_URL`.
   */
  AUTH_BASE_URL: string;
  /**
   * Stock level at or below which a product counts as "low stock" on
   * the store manager dashboard (`LOW_STOCK_THRESHOLD` env var).
   */
  LOW_STOCK_THRESHOLD: number;
  /**
   * Google Gemini API key powering the AI grocery assistant
   * (`GEMINI_API_KEY` env var). Server-only — never exposed to the
   * frontend; an empty value makes the assistant answer with a friendly
   * "not configured" error instead of crashing at startup.
   */
  GEMINI_API_KEY: string;
  /** Gemini model id used by the assistant (`GEMINI_MODEL` env var). */
  GEMINI_MODEL: string;
}

export const env: EnvConfig = {
  PORT: Number(process.env.PORT) || 8000,
  NODE_ENV: process.env.NODE_ENV as string,
  // Supports both variable names so the connection works no matter
  // which key is present in .env.
  DATABASE_URL: (process.env.DATABASE_URL ||
    process.env.MONGODB_URI) as string,
  // ImgBB key used by POST /api/v1/upload/profile. Never expose this value
  // to the frontend — it stays on the server only.
  IMGBB_API_KEY: (process.env.IMGBB_API_KEY ?? '').trim(),
  // Where the customer returns after Stripe Checkout (the Next.js app).
  APP_BASE_URL: (
    process.env.APP_BASE_URL ?? "http://localhost:3000"
  ).replace(/\/+$/, ""),
  // Better Auth runs inside the Next.js app, so a session cookie that is
  // not sent as a Bearer token is verified against this origin.
  AUTH_BASE_URL: (
    process.env.AUTH_BASE_URL ||
    process.env.APP_BASE_URL ||
    "http://localhost:3000"
  ).replace(/\/+$/, ""),
  // Low-stock alert level for the manager dashboard; falls back to 10
  // when the variable is missing or not a positive number.
  LOW_STOCK_THRESHOLD:
    Number(process.env.LOW_STOCK_THRESHOLD) > 0
      ? Number(process.env.LOW_STOCK_THRESHOLD)
      : 10,
  // Gemini credentials for POST /api/v1/ai/chat. The key stays on the
  // server (same rule as IMGBB/Stripe secrets above).
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY ?? "").trim(),
  GEMINI_MODEL: (process.env.GEMINI_MODEL ?? "gemini-2.5-flash").trim(),
};
