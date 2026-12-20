import type { Request, Response } from "express";

import { UserError, getMyProfile, updateMyProfile } from "./users.service.js";

const sendError = (res: Response, error: unknown): void => {
  const statusCode = error instanceof UserError ? error.statusCode : 500;
  const message =
    error instanceof Error ? error.message : "Something went wrong.";
  res.status(statusCode).json({ success: false, message });
};

/** GET /api/v1/users/me — authenticated user profile. */
export const getMyProfileHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const data = await getMyProfile(req.auth!.id);
    res.status(200).json({
      success: true,
      message: "Profile retrieved successfully",
      data,
    });
  } catch (error) {
    sendError(res, error);
  }
};

/** PATCH /api/v1/users/me — update authenticated user's own profile. */
export const updateMyProfileHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const data = await updateMyProfile(req.auth!.id, req.body);
    res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data,
    });
  } catch (error) {
    sendError(res, error);
  }
};
