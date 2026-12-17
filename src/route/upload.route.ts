import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';

import { env } from '../config/env.js';

/** Profile photos are limited to 2 MB. */
const MAX_FILE_SIZE = 2 * 1024 * 1024;

/** JPG, JPEG, PNG and WEBP are accepted. */
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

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

const router = Router();

/**
 * POST /api/v1/upload/profile
 *
 * Receives a profile image (multipart/form-data, field name: "image"),
 * forwards it to ImgBB using the server-side API key and returns the
 * hosted image URL:
 *   { "success": true, "url": "https://i.ibb.co/..." }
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

      if (!env.IMGBB_API_KEY) {
        res.status(500).json({
          success: false,
          message:
            'Image upload is not configured. Set IMGBB_API_KEY in the server environment.',
        });
        return;
      }

      const form = new FormData();
      form.append('image', image.buffer.toString('base64'));

      const response = await fetch(
        `https://api.imgbb.com/1/upload?key=${env.IMGBB_API_KEY}`,
        {
          method: 'POST',
          body: form,
        },
      );

      const payload = (await response.json()) as {
        data?: { url?: string; display_url?: string };
        error?: { message?: string };
      };

      const url = payload.data?.url ?? payload.data?.display_url;

      if (!response.ok || !url) {
        res.status(502).json({
          success: false,
          message: payload.error?.message ?? 'ImgBB could not process the image.',
        });
        return;
      }

      res.status(200).json({ success: true, url });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Image upload failed.';
      res.status(500).json({ success: false, message });
    }
  },
);

export default router;
