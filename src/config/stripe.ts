import Stripe from "stripe";

/**
 * Lazily initialised Stripe client.
 *
 * The secret key never leaves the server: it is read from
 * `STRIPE_SECRETE_KEY` (see `.env`) only when a payment endpoint is
 * actually used, so the rest of the API keeps working when Stripe is
 * not configured yet.
 */
let client: Stripe | null = null;

export const getStripe = (): Stripe => {
  if (client) return client;

  const secretKey = process.env.STRIPE_SECRETE_KEY?.trim();
  if (!secretKey) {
    throw new Error(
      "Stripe is not configured. Set STRIPE_SECRETE_KEY in the server .env file.",
    );
  }

  client = new Stripe(secretKey);
  return client;
};

/**
 * Webhook signing secret (`whsec_…`), or null when it is missing.
 *
 * Returned as null instead of throwing so the webhook handler can answer
 * with an actionable 503 instead of a generic 500.
 *
 * Local development: `stripe listen --forward-to localhost:8000/api/v1/payment/webhook`
 * Production: the signing secret of the endpoint in the Stripe dashboard.
 */
export const getWebhookSecret = (): string | null =>
  process.env.STRIPE_WEBHOOK_SECRET?.trim() || null;

/**
 * Optional explicit list of payment methods Checkout may offer, read from
 * `STRIPE_ALLOWED_PAYMENT_METHODS` (comma separated, e.g. `card,link`).
 *
 * When it is not set, nothing is sent and Stripe offers exactly the
 * payment methods enabled in the Stripe Dashboard (the dynamically
 * computed eligible set) - which is the recommended default.
 */
export const getAllowedPaymentMethodTypes = ():
  | Stripe.Checkout.SessionCreateParams.AllowedPaymentMethodType[]
  | undefined => {
  const raw = process.env.STRIPE_ALLOWED_PAYMENT_METHODS?.trim();
  if (!raw) return undefined;

  const types = raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  return types.length > 0
    ? (types as Stripe.Checkout.SessionCreateParams.AllowedPaymentMethodType[])
    : undefined;
};

export default getStripe;
