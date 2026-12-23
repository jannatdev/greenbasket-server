
import { Request, Response } from "express";

import type { ChatHistoryEntry } from "./ai.model.js";
import { AiAssistantError, askGroceryAssistant } from "./ai.service.js";

/** Longest conversation history the client may send as context. */
const MAX_HISTORY_ENTRIES = 20;
/** Longest single history entry kept as context. */
const MAX_HISTORY_LENGTH = 1000;
/** Longest customer message accepted. */
const MAX_MESSAGE_LENGTH = 1000;

/**
 * Validates the optional `history` array from the request body.
 * Returns the sanitized turns, `[]` when absent, or `null` when the
 * payload is not a well-formed chat history (→ 400).
 */
const parseHistory = (raw: unknown): ChatHistoryEntry[] | null => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_HISTORY_ENTRIES) return null;

  const entries: ChatHistoryEntry[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) return null;
    const { role, content } = item as { role?: unknown; content?: unknown };

    if (role !== "user" && role !== "assistant") return null;
    if (typeof content !== "string" || !content.trim()) return null;

    entries.push({
      role,
      content: content.trim().slice(0, MAX_HISTORY_LENGTH),
    });
  }
  return entries;
};

/**
 * POST /api/v1/ai/chat — Gemini-backed grocery assistant.
 *
 * Thin handler: validates the payload, delegates the model call and the
 * catalogue reads to `ai.service.ts`, and maps `AiAssistantError` onto
 * its safe HTTP status. Response contract (additive, unchanged shape):
 * `{ success, message, data: { reply, recommendations } }`.
 */
export const chatWithAI = async (req: Request, res: Response) => {
  try {
    const { message, history } = (req.body ?? {}) as {
      message?: unknown;
      history?: unknown;
    };

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid message.",
      });
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({
        success: false,
        message: "Message is too long.",
      });
    }

    const turns = parseHistory(history);
    if (turns === null) {
      return res.status(400).json({
        success: false,
        message: "Conversation history is invalid.",
      });
    }

    const data = await askGroceryAssistant(message.trim(), turns);

    return res.status(200).json({
      success: true,
      message: "AI response generated successfully",
      data,
    });
  } catch (error) {
    // Service errors already carry a customer-safe message + status.
    if (error instanceof AiAssistantError) {
      console.error(`AI Assistant Error (${error.status}):`, error.message);
      return res.status(error.status).json({
        success: false,
        message: error.message,
      });
    }

    console.error("AI Assistant Error:", error);
    return res.status(500).json({
      success: false,
      message: "The AI assistant is unavailable right now. Please try again.",
    });
  }
};
