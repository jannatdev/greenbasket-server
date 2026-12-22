import { ObjectId } from "mongodb";

import { getDb } from "../../config/db.js";
import {
  getMyProfile,
  type UserProfile,
} from "../users/users.service.js";
import type {
  IUser,
  IRegisterPayload,
  ILoginPayload,
} from "./auth.model.js";

import {
  hashPassword,
  comparePassword,
  verifyLegacyPassword,
  createToken,
} from "./auth.utils.js";

/** Error carrying the HTTP status the controller should respond with. */
export class AuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/** The single user store shared with Better Auth and every API route. */
const usersCollection = () => {
  return getDb().collection<IUser>("user");
};

/** Better Auth credential store (`providerId: "credential"`). */
const accountsCollection = () => {
  return getDb().collection<{
    userId: ObjectId | string;
    providerId: string;
    password?: string;
  }>("account");
};

/** Shape of a Better Auth `session` document. */
interface SessionDoc {
  token: string;
  userId: ObjectId | string;
  expiresAt: Date | string;
}

/** Public user payload returned by login/register/exchange. */
interface PublicUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
  phone: string | null;
  role: string;
}

const toPublicUser = (user: IUser & { _id: ObjectId }): PublicUser => ({
  id: user._id.toHexString(),
  name: user.name ?? "",
  email: user.email ?? "",
  image: user.image ?? null,
  phone: user.phone ?? null,
  role: user.role ?? "normal-user",
});

// ================= REGISTER =================

const registerUser = async (payload: IRegisterPayload) => {
  const name = payload.name?.trim();
  const email = payload.email?.trim().toLowerCase();
  const password = payload.password;

  if (!name || !email || !password) {
    throw new AuthError("All fields are required", 400);
  }

  if (password.length < 6) {
    throw new AuthError(
      "Password must be at least 6 characters",
      400
    );
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AuthError("Enter a valid email address", 400);
  }

  const existingUser = await usersCollection().findOne({
    email,
  });

  if (existingUser) {
    throw new AuthError("Email already exists", 409);
  }

  // Public registration may pick a shopping or manager role — never admin.
  const role =
    payload.role === "store-manager" ? "store-manager" : "normal-user";

  const hashedPassword = await hashPassword(password);

  const user: IUser = {
    name,
    email,
    password: hashedPassword,
    emailVerified: false,
    image: payload.image?.trim() || null,
    role,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const result = await usersCollection().insertOne(user);

  return toPublicUser({
    ...user,
    _id: result.insertedId,
  });
};

// ================= LOGIN =================

/**
 * Verifies a password against both credential stores:
 * 1. `user.password` (bcrypt) — accounts created via `/auth/register`.
 * 2. `account.password` (Better Auth scrypt) — every pre-existing account,
 *    so no user has to re-register after the JWT migration.
 */
const verifyUserPassword = async (
  user: IUser & { _id: ObjectId },
  password: string
): Promise<boolean> => {
  if (user.password && (await comparePassword(password, user.password))) {
    return true;
  }

  const account = await accountsCollection().findOne({
    userId: user._id,
    providerId: "credential",
  });

  if (account?.password) {
    return verifyLegacyPassword(password, account.password);
  }

  return false;
};

const loginUser = async (payload: ILoginPayload) => {
  const email = payload.email?.trim().toLowerCase();
  const password = payload.password;

  if (!email || !password) {
    throw new AuthError("Email and password are required", 400);
  }

  const user = await usersCollection().findOne({ email });

  // Same message for unknown email and wrong password (no user probing).
  if (!user) {
    throw new AuthError("Invalid email or password", 401);
  }

  if (user.isActive === false) {
    throw new AuthError(
      "Your account is inactive. Please contact an administrator.",
      403
    );
  }

  const isPasswordValid = await verifyUserPassword(user, password);

  if (!isPasswordValid) {
    throw new AuthError("Invalid email or password", 401);
  }

  const token = createToken(user._id!.toString(), user.role);

  return {
    token,
    user: toPublicUser(user),
  };
};

// ================= GET PROFILE =================

/**
 * GET /api/v1/auth/me — returns the signed-in user's profile in the same
 * `UserProfile` shape as `/api/v1/users/me` (single source: users.service).
 */
const getMyProfileById = async (userId: string): Promise<UserProfile> => {
  return getMyProfile(userId);
};

// ================= SESSION EXCHANGE =================

/**
 * POST /api/v1/auth/session-exchange — exchanges a live Better Auth
 * session token (Google sign-in) for a JWT. The token is verified
 * against the `session` collection server-to-server; never trusted from
 * the client.
 */
const exchangeSession = async (betterAuthToken: unknown) => {
  const token =
    typeof betterAuthToken === "string" ? betterAuthToken.trim() : "";

  if (!token) {
    throw new AuthError("Session token is required", 400);
  }

  const session = await getDb()
    .collection<SessionDoc>("session")
    .findOne({ token });

  if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
    throw new AuthError(
      "Your session has expired. Please sign in again.",
      401
    );
  }

  const userId = String(session.userId);
  if (!ObjectId.isValid(userId)) {
    throw new AuthError("Invalid session", 401);
  }

  const user = await usersCollection().findOne({
    _id: new ObjectId(userId),
  });

  if (!user || user.isActive === false) {
    throw new AuthError("User not found or inactive", 401);
  }

  const jwt = createToken(user._id!.toString(), user.role);

  return {
    token: jwt,
    user: toPublicUser(user),
  };
};

export const AuthService = {
  registerUser,
  loginUser,
  getMyProfile: getMyProfileById,
  exchangeSession,
};
