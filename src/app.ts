import express, { Application, NextFunction, Request, Response } from 'express';
import cors from 'cors';

import { env } from './config/env.js';
import router from './route/index.js';
import { UPLOAD_DIR } from './route/upload.route.js';
import globalErrorHandler from './middlewares/globalErrorHandler.js';
import { stripeWebhookHandler } from './modules/payment/payment.module.js';
import path from "path";
import cookieParser from "cookie-parser";
const app:Application = express();

// Browser origins allowed to call the API.
//
// The checkout flow fetches `http://localhost:8000` from the Next.js app;
// when the origin is not accepted, the browser blocks the response and
// the payment step fails with a bare "Failed to fetch". Local origins
// (localhost / 127.0.0.1 on any port - `next dev` may fall back to 3001
// when 3000 is taken) are allowed in development, and `CORS_ORIGINS`
// (comma separated) adds e.g. a LAN address for testing from a phone.
const configuredOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const isLocalOrigin = (origin: string): boolean =>
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

app.use(
  cors({
    origin: (origin, callback) => {
      // Requests without an Origin header (curl, server-to-server) pass.
      if (!origin) {
        callback(null, true);
        return;
      }
      const allowed =
        configuredOrigins.includes(origin) ||
        origin === env.APP_BASE_URL ||
        (process.env.NODE_ENV !== "production" && isLocalOrigin(origin));
      callback(null, allowed);
    },
    // The client sends the Better Auth session cookie on API calls, so
    // the browser must accept cross-origin responses (preflight + credentialed requests).
    credentials: true,
  }),
);

// Stripe signs the webhook payload over the exact raw bytes, so this
// route must run before express.json() parses the body.
// POST /api/v1/payment/webhook
app.post(
  '/api/v1/payment/webhook',
  express.raw({ type: 'application/json' }),
  stripeWebhookHandler,
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Uploaded images — POST /api/v1/upload/profile saves them into UPLOAD_DIR
// and returns URLs like http://localhost:8000/uploads/<file>.png




app.use(
  "/uploads",
  express.static(path.join(process.cwd(), "uploads"))
);

app.use(cookieParser());

app.get('/', (req:Request, res:Response) => {
  res.status(200).json({
    success: true,
    message: 'Express TypeScript API is running',
  });
});



// API routes — e.g. POST /api/v1/upload/profile
app.use('/api/v1', router);

app.use((err:any,req:Request,res:Response,next:NextFunction)=>{
    res.status(500).json({
        success:false,
        message:err.message || "Internal Server Error"
    })
})

app.use(globalErrorHandler);

export default app;