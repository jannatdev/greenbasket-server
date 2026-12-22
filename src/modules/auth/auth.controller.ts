import type { Request, Response } from "express";

import { AuthService, AuthError } from "./auth.service.js";
import type { AuthRequest } from "../../middlewares/auth.middlewares.js";

/** Parses `JWT_EXPIRES_IN` (`30m`, `12h`, `7d`…) into milliseconds so the
 *  cookie lifetime always matches the token it carries. */
const parseDurationMs = (value: string | undefined, fallbackMs: number) => {
  if (!value) return fallbackMs;
  const match = /^(\d+)([smhd])$/.exec(value.trim());
  if (!match) return fallbackMs;
  const units = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return Number(match[1]) * units[match[2] as keyof typeof units];
};

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: parseDurationMs(process.env.JWT_EXPIRES_IN, 7 * 86_400_000),
};

/** Responds with the thrown AuthError status, or 500 for unexpected errors. */
const fail = (res: Response, error: unknown, fallbackStatus = 500) => {
  if (error instanceof AuthError) {
    res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
    return;
  }
  res.status(fallbackStatus).json({
    success: false,
    message:
      error instanceof Error && error.message
        ? error.message
        : "Something went wrong. Please try again.",
  });
};

// =============== REGISTER ===============

const register = async (req: Request, res: Response) => {
  try {
    const user = await AuthService.registerUser(req.body);

    // Sign-up does not sign the user in — the form redirects to /login.
    res.status(201).json({
      success: true,
      message: "Registration successful",
      data: { user },
    });
  } catch (error) {
    fail(res, error, 400);
  }
};

// =============== LOGIN ===============

const login = async (req: Request, res: Response) => {
  try {
    const result = await AuthService.loginUser(req.body);

    // httpOnly JWT cookie = the app session (also returned for the
    // `Authorization: Bearer` header on the current page load).
    res.cookie("accessToken", result.token, cookieOptions);

    res.status(200).json({
      success: true,
      message: "Login successful",
      data: result,
    });
  } catch (error) {
    fail(res, error, 401);
  }
};

// =============== MY PROFILE ===============

const getMe = async (req: AuthRequest, res: Response) => {
  try {
    const profile = await AuthService.getMyProfile(
      req.user!.userId
    );

    res.status(200).json({
      success: true,
      message: "Profile retrieved successfully",
      data: profile,
    });
  } catch (error) {
    fail(res, error, 404);
  }
};

// =============== SESSION EXCHANGE (Google → JWT) ===============

const sessionExchange = async (req: Request, res: Response) => {
  try {
    const result = await AuthService.exchangeSession(
      req.body?.token ?? req.body?.sessionToken
    );

    res.cookie("accessToken", result.token, cookieOptions);

    res.status(200).json({
      success: true,
      message: "Session established",
      data: result,
    });
  } catch (error) {
    fail(res, error, 401);
  }
};

// =============== LOGOUT ===============

const logout = async (
  _req: Request,
  res: Response
) => {
  res.clearCookie("accessToken", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });

  res.status(200).json({
    success: true,
    message: "Logout successful",
  });
};

export const AuthController = {
  register,
  login,
  getMe,
  sessionExchange,
  logout,
};
