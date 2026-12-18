import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';

import { env } from '../config/env.js';

/** Uploaded images are limited to 2 MB. */
const MAX_FILE_SIZE = 2 * 1024 * 1024;

/** JPG, JPEG, PNG and WEBP are accepted. */
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Extension written on disk for each accepted MIME type. */
const EXTENSION_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Folder that stores the local fallback uploads: <project-root>/uploads.
 * Exported so app.ts can serve the same folder statically under /uploads.
 */
export const UPLOAD_DIR = path.resolve(
  fileURLToPath(new URL('../../uploads', import.meta.url)),
);

/** ImgBB must answer within this long, otherwise the local fallback runs. */
const IMGBB_TIMEOUT_MS = 20_000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (_req, file, callback) => {
    if (ALLOWED_TYPES.includes(file.mimetype)) {
      callback(null, true);
      return;
    }
    callback(
      new Error(
        'Unsupported file type. Only JPG, JPEG, PNG and WEBP images are allowed.',
      ),
    );
  },
});

/** Wraps multer so validation failures return JSON instead of HTML errors. */
const uploadSingleImage = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  upload.single('image')(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }

    const multerError = error as multer.MulterError;
    if (multerError.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        success: false,
        message: 'Image is too large. The maximum allowed size is 2 MB.',
      });
      return;
    }

    const message =
      error instanceof Error ? error.message : 'Image upload failed.';
    res.status(400).json({ success: false, message });
  });
};

/**
 * Forwards the image to ImgBB (base64 payload, multipart request) and
 * resolves with the hosted URL. Returns null instead of throwing so the
 * caller can fall back to local storage — an upload must never fail just
 * because the image host is unreachable.
 */
const uploadToImgbb = async (
  image: Express.Multer.File,
): Promise<string | null> => {
  if (!env.IMGBB_API_KEY) {
    console.warn(
      '[upload] IMGBB_API_KEY is missing — saving the image locally instead.',
    );
    return null;
  }

  try {
    const form = new FormData();
    form.append('image', image.buffer.toString('base64'));

    const response = await fetch(
      `https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.IMGBB_API_KEY)}`,
      {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(IMGBB_TIMEOUT_MS),
      },
    );

    const payload = (await response.json().catch(() => null)) as {
      data?: { url?: string; display_url?: string };
      error?: { message?: string };
    } | null;

    const url = payload?.data?.url ?? payload?.data?.display_url;

    if (!response.ok || !url) {
      console.warn(
        `[upload] ImgBB rejected the image (HTTP ${response.status}): ${
          payload?.error?.message ?? 'no URL in response'
        }`,
      );
      return null;
    }

    return url;
  } catch (error) {
    console.warn(
      '[upload] ImgBB request failed:',
      error instanceof Error ? error.message : error,
    );
    return null;
  }
};

/** Writes the image into UPLOAD_DIR and resolves with its filename. */
const saveLocally = async (image: Express.Multer.File): Promise<string> => {
  await mkdir(UPLOAD_DIR, { recursive: true });

  const extension = EXTENSION_BY_TYPE[image.mimetype] ?? 'png';
  const filename = `${randomUUID()}.${extension}`;
  await writeFile(path.join(UPLOAD_DIR, filename), image.buffer);

  return filename;
};

const router = Router();

/**
 * POST /api/v1/upload/profile
 *
 * Receives an image (multipart/form-data, field name: "image") and uploads
 * it to ImgBB using the server-side API key, returning the hosted URL:
 *   { "success": true, "url": "https://i.ibb.co/...", "source": "imgbb" }
 *
 * If ImgBB cannot be reached or rejects the request, the image is stored in
 * the server's uploads folder instead (served statically by app.ts) so the
 * upload still succeeds:
 *   { "success": true, "url": "http://localhost:8000/uploads/<uuid>.png", "source": "local" }
 */
router.post(
  '/profile',
  uploadSingleImage,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const image = req.file;

      if (!image) {
        res.status(400).json({
          success: false,
          message: 'No image file was provided.',
        });
        return;
      }

      const imgbbUrl = await uploadToImgbb(image);
      if (imgbbUrl) {
        res.status(200).json({ success: true, url: imgbbUrl, source: 'imgbb' });
        return;
      }

      const filename = await saveLocally(image);
      res.status(200).json({
        success: true,
        url: `${req.protocol}://${req.get('host')}/uploads/${filename}`,
        source: 'local',
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Image upload failed.';
      res.status(500).json({ success: false, message });
    }
  },
);

export default router;
