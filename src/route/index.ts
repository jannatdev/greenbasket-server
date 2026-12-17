import { Router } from 'express';

import uploadRouter from './upload.route.js';

const router = Router();

// POST /api/v1/upload/profile
router.use('/upload', uploadRouter);

export default router;
