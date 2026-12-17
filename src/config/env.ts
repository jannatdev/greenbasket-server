export const env = {
  PORT: Number(process.env.PORT ) || 8000,
  NODE_ENV: process.env.NODE_ENV as string,
  DATABASE_URL: process.env.DATABASE_URL as string,
};