// Stripe Checkout for card top-ups (test mode or live, depending on the key).
//
// Card details never reach LocalFix: the server creates a Checkout Session, the browser is sent to
// Stripe's hosted page, and the wallet is credited only when Stripe confirms the payment, either by
// the signed webhook (checkout.session.completed) or when the customer returns and the server
// re-reads the session from Stripe. Both paths go through creditCheckoutSession(), which is
// idempotent per session, so a retried webhook or a double return can never credit twice.
//
// Enabled only when STRIPE_SECRET_KEY is set. Without it, top-ups use the sandbox gateway.
import Stripe from 'stripe';
import { env } from '../config/env.js';
import { ProcessedEvent } from '../models/ProcessedEvent.js';
import { move } from '../services/wallet.js';
import { paymentEvents } from '../utils/metrics.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'stripe' });

let client = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2, timeout: 10_000, appInfo: { name: 'LocalFix' } }) : null;

/** Tests inject a fake with the same shape (checkout.sessions.create/retrieve, webhooks.constructEvent). */
export function setStripeClient(next) {
  client = next;
}

export function stripeEnabled() {
  return Boolean(client);
}

/** Smallest charge Stripe accepts in PKR is roughly USD 0.50; keep a round, safe floor. */
export const STRIPE_MIN_TOPUP = 200;

export async function createTopupSession(user, amount) {
  const session = await client.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    customer_email: user.email,
    client_reference_id: user._id.toString(),
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: 'pkr',
          unit_amount: amount * 100, // Stripe uses the minor unit (paisa)
          product_data: { name: 'LocalFix wallet top-up', description: 'Money held in your LocalFix wallet for jobs paid through escrow.' },
        },
      },
    ],
    metadata: { purpose: 'wallet_topup', userId: user._id.toString(), amount: String(amount) },
    success_url: `${env.APP_URL}/wallet?topup=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.APP_URL}/wallet?topup=cancelled`,
  });
  log.info({ sessionId: session.id, amount }, 'checkout session created');
  return { id: session.id, url: session.url };
}

/**
 * Credits the wallet for a paid top-up session, exactly once. Returns the ledger transaction, or
 * null when the session is not (yet) paid or was already credited.
 */
export async function creditCheckoutSession(session) {
  if (session?.metadata?.purpose !== 'wallet_topup' || session.payment_status !== 'paid') return null;
  const userId = session.metadata.userId || session.client_reference_id;
  const amount = Math.round((session.amount_total ?? 0) / 100);
  if (!userId || amount <= 0) return null;
  try {
    // The unique key is the idempotency guard: a second delivery fails here and credits nothing.
    await ProcessedEvent.create({ key: `checkout:${session.id}`, kind: 'stripe.topup', user: userId, amount });
  } catch (err) {
    if (err?.code === 11000) return null;
    throw err;
  }
  const tx = await move(userId, amount, 'topup', { note: 'Added by card (Stripe)', reference: session.id.slice(0, 60) });
  paymentEvents.inc({ event: 'topup' });
  log.info({ sessionId: session.id, userId, amount }, 'wallet credited from Stripe');
  return tx;
}

/** Used when the customer returns from Checkout; only sessions that belong to this user are read. */
export async function confirmTopupSession(sessionId, userId) {
  const session = await client.checkout.sessions.retrieve(sessionId);
  if (String(session.metadata?.userId || session.client_reference_id) !== String(userId)) return { status: 'not_found' };
  if (session.payment_status !== 'paid') return { status: session.status === 'expired' ? 'expired' : 'pending' };
  const tx = await creditCheckoutSession(session);
  return { status: 'paid', credited: Boolean(tx), amount: Math.round(session.amount_total / 100) };
}

/** Verifies the Stripe-Signature header against the raw body. Throws if it does not match. */
export function verifyWebhook(rawBody, signature) {
  return client.webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
}
