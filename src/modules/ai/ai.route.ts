import { Router } from "express";

import { requireAuth } from "../../middlewares/auth.js";
import { chatWithAI } from "./ai.controller.js";

const router = Router();

/**
 * POST /api/v1/ai/chat — Gemini-powered grocery shopping assistant.
 *
 * Requires a signed-in session (`requireAuth`, any role): the assistant
 * only reads the public product catalogue, but chat is an app feature
 * for signed-in users and is never anonymous. The Gemini API key stays
 * server-side inside `ai.service.ts`.
 */
router.post("/chat", requireAuth, chatWithAI);

export default router;
