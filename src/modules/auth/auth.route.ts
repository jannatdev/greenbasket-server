import { Router } from "express";

import { AuthController } from "./auth.controller.js";

import { authenticate } from "../../middlewares/auth.middlewares.js";

const router = Router();

// Public routes — email/password sign-up and sign-in (JWT cookie).
router.post("/register", AuthController.register);
router.post("/login", AuthController.login);

// Public — exchanges a verified Better Auth session token (Google
// sign-in) for a JWT cookie.
router.post("/session-exchange", AuthController.sessionExchange);

// Protected — current JWT (or Better Auth session) profile.
router.get("/me", authenticate, AuthController.getMe);

// Clears the JWT cookie (the client also ends any Better Auth session).
router.post("/logout", AuthController.logout);

export const AuthRoutes = router;
