import { Router } from 'express';
import { AuthRoutes } from "../modules/auth/auth.route.js";

import {
  authenticate,
  authorize,
} from "../middlewares/auth.middlewares.js";


import uploadRouter from './upload.route.js';
import adminRouter from '../modules/admin/admin.route.js';
import dashboardRouter from '../modules/dashboard/dashboard.route.js';
import usersRouter from '../modules/users/users.route.js';
import productsModule from '../modules/products/products.module.js';
import ordersModule from '../modules/orders/orders.module.js';
import paymentModule from '../modules/payment/payment.module.js';
import storesModule from '../modules/stores/stores.module.js';
import cartsModule from '../modules/carts/carts.module.js';
import wishlistModule from '../modules/wishlist/wishlist.module.js';

const router = Router();

// POST /api/v1/upload/profile
router.use('/upload', uploadRouter);

// Admin — GET /managers · PATCH /managers/:id/status · GET /transactions
router.use('/admin', adminRouter);

// Dashboard — GET /api/v1/dashboard/overview (admin aggregation pipeline)
router.use('/dashboard', dashboardRouter);

// Users — GET/PATCH /api/v1/users/me
router.use('/users', usersRouter);

// Carts — GET/PUT /api/v1/carts · item add/update/remove (customer only)
router.use('/carts', cartsModule);

// Wishlist — GET/DELETE /api/v1/wishlist · save/remove /:productId (customer only)
router.use('/wishlist', wishlistModule);

// Stores — GET/PATCH /api/v1/stores/mine · GET /api/v1/stores/:idOrSlug
router.use('/stores', storesModule);

// Products — POST/GET /api/v1/products · GET/PATCH/DELETE /api/v1/products/:id
router.use('/products', productsModule);

// Orders - POST /api/v1/orders (place) and GET /api/v1/orders/:id (details)
router.use('/orders', ordersModule);

// Payments - POST /api/v1/payment/create-checkout-session and /verify
router.use('/payment', paymentModule);





// Authentication routes
router.use("/auth", AuthRoutes);

// =============== ADMIN DASHBOARD ===============

router.get(
  "/admin/dashboard",
  authenticate,
  authorize("admin"),
  (req, res) => {
    res.status(200).json({
      success: true,
      message: "Welcome to Admin Dashboard",
    });
  }
);

// =============== STORE MANAGER DASHBOARD ===============

router.get(
  "/manager/dashboard",
  authenticate,
  authorize("store-manager"),
  (req, res) => {
    res.status(200).json({
      success: true,
      message: "Welcome to Store Manager Dashboard",
    });
  }
);

// =============== CUSTOMER DASHBOARD ===============

router.get(
  "/customer/dashboard",
  authenticate,
  authorize("normal-user"),
  (req, res) => {
    res.status(200).json({
      success: true,
      message: "Welcome to Customer Dashboard",
    });
  }
);



export default router;
