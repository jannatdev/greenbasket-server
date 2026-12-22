import type { ObjectId } from "mongodb";

/**
 * Role values stored on the existing `user` collection (see `lib/auth.ts`
 * in the client) — JWT auth must use the exact same values so every
 * `requireManager` / dashboard `$match` / nav rule keeps working.
 */
export type UserRole =
  | "normal-user"
  | "store-manager"
  | "admin";

/** Shape of a document in the `user` collection. */
export interface IUser {
  _id?: ObjectId;
  name: string;
  email: string;
  /**
   * bcrypt hash — only set for accounts created through
   * `POST /api/v1/auth/register`. Accounts created by Better Auth
   * (email/password or Google) keep their credential in the `account`
   * collection instead (scrypt `salt:hash` format).
   */
  password?: string;
  emailVerified?: boolean;
  image?: string | null;
  phone?: string | null;
  role: UserRole;
  /** Missing is treated as active (legacy Better Auth documents). */
  isActive?: boolean;
  storeId?: ObjectId | string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface IRegisterPayload {
  name: string;
  email: string;
  password: string;
  /** Optional role chosen at sign-up; never `admin`. */
  role?: string;
  /** Optional hosted avatar URL uploaded before registration. */
  image?: string;
}

export interface ILoginPayload {
  email: string;
  password: string;
}

/** Authenticated caller resolved by `authenticate` / `authorize`. */
export interface IAuthUser {
  userId: string;
  role: UserRole;
}
