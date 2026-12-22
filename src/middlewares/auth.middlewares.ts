import type {
  Request,
  Response,
  NextFunction,
} from "express";

import { ObjectId } from "mongodb";

import {
  verifyToken,
  isJwtLike,
} from "../modules/auth/auth.utils.js";
import { getDb } from "../config/db.js";
import { resolveAuthUser } from "./auth.js";

import type {
  IAuthUser,
  IUser,
  UserRole,
} from "../modules/auth/auth.model.js";

export interface AuthRequest extends Request {
  user?: IAuthUser;
}

/** Reads an `Authorization: Bearer <token>` header, if present. */
const readBearerToken = (req: Request): string | null => {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
};

const reject = (res: Response, status: number, message: string): void => {
  res.status(status).json({ success: false, message });
};

// =============== AUTHENTICATION ===============

/**
 * Resolves the signed-in caller. Order of trust:
 * 1. `Authorization: Bearer <jwt>` — verified by signature.
 * 2. The httpOnly `accessToken` cookie set at login/exchange.
 * 3. A Better Auth session (Bearer session token or cookie) — the
 *    fallback that keeps pre-migration and Google sessions working.
 *
 * The role is always re-read from MongoDB; the token only proves who
 * the caller is. Never trusts anything the client says about role.
 */
export const authenticate = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    // --- 1 + 2: JWT from header, then cookie ---
    const candidates: string[] = [];
    const bearer = readBearerToken(req);
    if (bearer) candidates.push(bearer);
    const cookieToken = req.cookies?.accessToken;
    if (typeof cookieToken === "string" && cookieToken) {
      candidates.push(cookieToken);
    }

    for (const token of candidates) {
      if (!isJwtLike(token)) continue; // opaque Better Auth session token
      try {
        const decoded = verifyToken(token);
        if (
          typeof decoded === "string" ||
          !decoded.userId ||
          !ObjectId.isValid(decoded.userId)
        ) {
          continue;
        }

        const user = await getDb()
          .collection<IUser>("user")
          .findOne({ _id: new ObjectId(decoded.userId) });

        if (!user) continue;

        // Always use the current database role (never the JWT claim).
        req.user = {
          userId: user._id!.toString(),
          role: user.role ?? "normal-user",
        };
        return next();
      } catch {
        // Expired/tampered JWT — try the next candidate / fallback.
        continue;
      }
    }

    // --- 3: Better Auth session fallback ---
    const auth = await resolveAuthUser(req);
    if (auth) {
      req.user = {
        userId: auth.id,
        role: auth.role as UserRole,
      };
      return next();
    }

    reject(res, 401, "Unauthorized access. Please login.");
  } catch (error) {
    next(error);
  }
};

// =============== AUTHORIZATION ===============

/** Requires one of the given roles (`normal-user` | `store-manager` | `admin`). */
export const authorize = (...roles: UserRole[]) => {
  return (
    req: AuthRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user) {
      reject(res, 401, "Please login first");
      return;
    }

    if (!roles.includes(req.user.role)) {
      reject(res, 403, "You do not have permission");
      return;
    }

    next();
  };
};
