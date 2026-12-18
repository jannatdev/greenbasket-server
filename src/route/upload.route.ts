import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';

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
 * Folder that stores every upload: <project-root>/uploads.
 * Exported so app.ts can serve the same folder statically under /uploads.
 */
export const UPLOAD_DIR = path.resolve(
  fileURLToPath(new URL('../../uploads', import.meta.url)),
);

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
 * Receives an image (multipart/form-data, field name: "image"), saves it in
 * the server's uploads folder and returns its URL:
 *   { "success": true, "url": "http://localhost:8000/uploads/<uuid>.png" }
 *
 * The URL is built from the request's host so it works on localhost and on
 * the local network alike. Files are served statically by app.ts.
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

      await mkdir(UPLOAD_DIR, { recursive: true });

      const extension = EXTENSION_BY_TYPE[image.mimetype] ?? 'png';
      const filename = `${randomUUID()}.${extension}`;
      await writeFile(path.join(UPLOAD_DIR, filename), image.buffer);

      const url = `${req.protocol}://${req.get('host')}/uploads/${filename}`;
      res.status(200).json({ success: true, url });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Image upload failed.';
      res.status(500).json({ success: false, message });
    }
  },
);

export default router;
