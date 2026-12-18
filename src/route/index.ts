import { Router } from 'express';

import uploadRouter from './upload.route.js';
import productsModule from '../modules/products/products.module.js';

const router = Router();

// POST /api/v1/upload/profile
router.use('/upload', uploadRouter);

// Products — POST /api/v1/products · GET /api/v1/products
router.use('/products', productsModule);

export default router;
