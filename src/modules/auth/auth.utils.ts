import bcrypt from "bcryptjs";
import jwt, { type SignOptions } from "jsonwebtoken";
import { scrypt, timingSafeEqual } from "node:crypto";

import type { UserRole } from "./auth.model.js";

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is not configured");
}

// =============== PASSWORD HASHING ===============

/** Hashes a new password for accounts created via `POST /auth/register`. */
export const hashPassword = async (
  password: string
): Promise<string> => {
  return bcrypt.hash(password, 12);
};

/** Verifies a bcrypt hash stored on `user.password`. */
export const comparePassword = async (
  password: string,
  hashedPassword: string
): Promise<boolean> => {
  return bcrypt.compare(password, hashedPassword);
};

/**
 * Verifies a password against the legacy Better Auth credential hash
 * stored in `account.password` (`<hex salt>:<hex key>`), so accounts
 * created before the JWT migration can sign in without re-registering.
 *
 * Matches Better Auth's own parameters exactly (see
 * `@better-auth/utils/password`): scrypt with N=16384, r=16, p=1 and a
 * 64-byte derived key, comparing hex digests in constant time.
 */
export const verifyLegacyPassword = async (
  password: string,
  storedHash: string
): Promise<boolean> => {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;

  try {
    const key = await new Promise<Buffer>((resolve, reject) => {
      scrypt(
        password.normalize("NFKC"),
        salt,
        64,
        { N: 16384, r: 16, p: 1, maxmem: 128 * 16384 * 16 * 2 },
        (err, derived) => (err ? reject(err) : resolve(derived))
      );
    });

    const actual = Buffer.from(key.toString("hex"), "utf8");
    const expected = Buffer.from(expectedHex, "utf8");
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
};

// =============== JWT ===============

/** Signs a JWT carrying the user id and role (claim is informational —
 *  the role is always re-read from MongoDB on every request). */
export const createToken = (
  userId: string,
  role: UserRole
): string => {
  const expiresIn = (
    process.env.JWT_EXPIRES_IN || "7d"
  ) as SignOptions["expiresIn"];

  return jwt.sign(
    { userId, role },
    JWT_SECRET,
    { expiresIn }
  );
};

/** Verifies a JWT; throws `TokenExpiredError` / `JsonWebTokenError`. */
export const verifyToken = (token: string) => {
  return jwt.verify(token, JWT_SECRET);
};

/**
 * Heuristic that distinguishes a JWT (`header.payload.signature`) from a
 * Better Auth session token (opaque 256-bit random string without dots).
 * Used to route a Bearer token to the right verifier.
 */
export const isJwtLike = (token: string): boolean => {
  return token.split(".").length === 3;
};
