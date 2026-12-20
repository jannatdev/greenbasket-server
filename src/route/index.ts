import { Router } from 'express';

import uploadRouter from './upload.route.js';
import productsModule from '../modules/products/products.module.js';
import ordersModule from '../modules/orders/orders.module.js';
import paymentModule from '../modules/payment/payment.module.js';
import storesModule from '../modules/stores/stores.module.js';

const router = Router();

// POST /api/v1/upload/profile
router.use('/upload', uploadRouter);

// Stores — GET/PATCH /api/v1/stores/mine · GET /api/v1/stores/:idOrSlug
router.use('/stores', storesModule);

// Products — POST /api/v1/products · GET /api/v1/products
router.use('/products', productsModule);

// Orders - POST /api/v1/orders (place) and GET /api/v1/orders/:id (details)
router.use('/orders', ordersModule);

// Payments - POST /api/v1/payment/create-checkout-session and /verify
router.use('/payment', paymentModule);

export default router;
