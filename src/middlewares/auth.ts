import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ObjectId } from "mongodb";

import { getDb } from "../config/db.js";
import { env } from "../config/env.js";
import { isJwtLike, verifyToken } from "../modules/auth/auth.utils.js";

/**
 * Roles that Better Auth can store on a user (see `lib/auth.ts` in the
 * client). `admin` is reserved for platform administrators.
 */
export type AuthRole = "admin" | "normal-user" | "store-manager";

/** The authenticated caller resolved from the Better Auth session. */
export interface AuthUser {
  /** Better Auth user id (hex string). */
  id: string;
  name: string;
  email: string;
  role: AuthRole | string;
  /** Whether the account is active (defaults to true for legacy users). */
  isActive: boolean;
  /** Assigned store id for store managers, `null` for everybody else. */
  storeId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      /**
       * Set by `requireAuth` / `requireManager` once the Better Auth
       * session has been verified against MongoDB. Never trust anything
       * the client sends about who it is — only this value is authoritative.
       */
      auth?: AuthUser;
    }
  }
}

/** Shape of a Better Auth `session` document. */
interface SessionDoc {
  token: string;
  /** The Mongo adapter stores this as an ObjectId, stringified elsewhere. */
  userId: ObjectId | string;
  expiresAt: Date;
}

/** Shape of a Better Auth `user` document. */
interface UserDoc {
  _id: ObjectId;
  name?: string;
  email?: string;
  role?: string;
  isActive?: boolean;
  storeId?: ObjectId | string | null;
}

/** How long the cookie round-trip to Better Auth may take. */
const AUTH_LOOKUP_TIMEOUT_MS = 5_000;

/** Reads an `Authorization: Bearer <session-token>` header, if present. */
const readBearerToken = (req: Request): string | null => {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
};

/**
 * Verifies a raw Better Auth session token against the `session`
 * collection. The token is a 256-bit random secret, so a database hit is
 * the authoritative check (the signed cookie merely carries this value).
 * Returns the user id, or `null` when the token is unknown or expired.
 */
const userIdFromToken = async (token: string): Promise<string | null> => {
  const session = await getDb()
    .collection<SessionDoc>("session")
    .findOne({ token });
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) return null;
  return String(session.userId);
};

/**
 * Fallback for requests that carry the Better Auth cookie instead of a
 * Bearer token: the cookie is forwarded to the Next.js auth route
 * server-to-server, and the verified session id is read from the reply.
 * Returns `null` when no cookie is present or the auth server cannot be
 * reached — the caller then responds 401 instead of guessing.
 */
const userIdFromCookie = async (req: Request): Promise<string | null> => {
  const cookie = req.headers.cookie;
  if (!cookie) return null;

  try {
    const response = await fetch(`${env.AUTH_BASE_URL}/api/auth/get-session`, {
      headers: { cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(AUTH_LOOKUP_TIMEOUT_MS),
    });
    if (!response.ok) return null;

    const payload = (await response.json().catch(() => null)) as {
      session?: { userId?: unknown };
    } | null;
    const userId = payload?.session?.userId;
    return typeof userId === "string" && userId ? userId : null;
  } catch (error) {
    console.warn(
      "[auth] could not verify the session cookie:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
};

/** Normalises the `users.storeId` value into a hex string (or null). */
const readStoreId = (value: UserDoc["storeId"]): string | null => {
  if (value instanceof ObjectId) return value.toHexString();
  if (typeof value === "string" && ObjectId.isValid(value)) return value;
  return null;
};

/**
 * Verifies a JWT issued by `POST /api/v1/auth/login` (or the session
 * exchange) and returns the user id it names, or `null` when the token
 * is expired/tampered with or carries no usable id.
 */
const userIdFromJwt = (token: string): string | null => {
  try {
    const decoded = verifyToken(token);
    if (typeof decoded === "string" || !decoded.userId) return null;
    return String(decoded.userId);
  } catch {
    return null;
  }
};

/** Reads the httpOnly `accessToken` JWT cookie set at login, if present. */
const jwtFromCookie = (req: Request): string | null => {
  const cookie = req.cookies?.accessToken;
  return typeof cookie === "string" && cookie ? cookie : null;
};

/**
 * Resolves the authenticated caller. Order of trust:
 * 1. `Authorization: Bearer <token>` — a JWT is verified by signature,
 *    an opaque token is verified against the `session` collection.
 * 2. The httpOnly `accessToken` JWT cookie set at login/exchange.
 * 3. The Better Auth session cookie forwarded to the auth route.
 * Returns `null` when none of them proves a live session.
 */
export const resolveAuthUser = async (req: Request): Promise<AuthUser | null> => {
  let userId: string | null = null;

  const token = readBearerToken(req);
  if (token) {
    userId = isJwtLike(token)
      ? userIdFromJwt(token)
      : await userIdFromToken(token);
  }
  if (!userId) {
    const jwt = jwtFromCookie(req);
    if (jwt) userId = userIdFromJwt(jwt);
  }
  if (!userId) {
    userId = await userIdFromCookie(req);
  }
  if (!userId || !ObjectId.isValid(userId)) return null;

  const user = await getDb()
    .collection<UserDoc>("user")
    .findOne({ _id: new ObjectId(userId) });
  if (!user) return null;

  return {
    id: user._id.toHexString(),
    name: user.name ?? "",
    email: user.email ?? "",
    role: user.role ?? "normal-user",
    isActive: user.isActive !== false,
    storeId: readStoreId(user.storeId),
  };
};

/** Sends the standard JSON payload used by every auth failure. */
const reject = (res: Response, status: number, message: string): void => {
  res.status(status).json({ success: false, message });
};

/** Requires any valid Better Auth session. */
export const requireAuth: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const auth = await resolveAuthUser(req);
    if (!auth) {
      reject(res, 401, "Your session has expired. Please sign in again.");
      return;
    }
    req.auth = auth;
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Requires a signed-in Store Manager. Customers and anonymous visitors
 * are rejected before any handler runs, so a store manager can never be
 * impersonated by sending a `storeId` in the request body.
 */
export const requireManager: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const auth = await resolveAuthUser(req);
    if (!auth) {
      reject(res, 401, "Your session has expired. Please sign in again.");
      return;
    }
    if (auth.role !== "store-manager") {
      reject(res, 403, "Only store managers can manage this resource.");
      return;
    }
    if (!auth.isActive) {
      reject(
        res,
        403,
        "Your store manager account is currently inactive. Please contact an administrator.",
      );
      return;
    }
    req.auth = auth;
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Requires a signed-in customer (the shopping role). The cart, order
 * placement and order history are customer-only: managers and admins
 * manage the platform, they do not check out here.
 */
export const requireCustomer: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const auth = await resolveAuthUser(req);
    if (!auth) {
      reject(res, 401, "Your session has expired. Please sign in again.");
      return;
    }
    if (auth.role !== "normal-user") {
      reject(res, 403, "Only customer accounts can access this resource.");
      return;
    }
    req.auth = auth;
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Requires a signed-in platform administrator (`admin` role).
 */
export const requireAdmin: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const auth = await resolveAuthUser(req);
    if (!auth) {
      reject(res, 401, "Your session has expired. Please sign in again.");
      return;
    }
    if (auth.role !== "admin") {
      reject(res, 403, "Only administrators can access this resource.");
      return;
    }
    req.auth = auth;
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Returns the store id the signed-in manager owns, or `null`. Used by
 * handlers that already ran `requireManager`.
 */
export const currentStoreId = (req: Request): string | null =>
  req.auth?.storeId ?? null;
