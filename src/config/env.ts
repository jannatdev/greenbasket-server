import dotenv from 'dotenv';

dotenv.config();

interface EnvConfig {
  PORT: number;
  NODE_ENV: string;
  DATABASE_URL: string;
  IMGBB_API_KEY: string;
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
};
