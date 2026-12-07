// Inbound webhooks from payment providers. These are not part of the browser API: they carry no
// session and no AJAX header, and are trusted only after their signature has been verified.
import { env } from '../config/env.js';
import { creditCheckoutSession, stripeEnabled, verifyWebhook } from '../integrations/stripe.js';
import { handlePayfastCallback, payfastEnabled } from '../integrations/payfast.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'webhooks' });

/** POST /webhooks/stripe — raw body, verified with STRIPE_WEBHOOK_SECRET. */
export async function stripeWebhook(req, res) {
  if (!stripeEnabled() || !env.STRIPE_WEBHOOK_SECRET) return res.status(404).json({ error: { message: 'Not found.' } });
  let event;
  try {
    event = verifyWebhook(req.body, req.get('stripe-signature') || '');
  } catch (err) {
    log.warn({ reqId: req.id, err: err.message }, 'rejected stripe webhook with a bad signature');
    return res.status(400).json({ error: { message: 'Invalid signature.' } });
  }
  try {
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const tx = await creditCheckoutSession(event.data.object);
      log.info({ reqId: req.id, eventId: event.id, credited: Boolean(tx) }, 'stripe checkout event handled');
    }
    // Acknowledge everything else so Stripe does not keep retrying events we do not use.
    return res.json({ received: true });
  } catch (err) {
    // A 500 makes Stripe retry later; the idempotency key prevents a double credit when it does.
    log.error({ reqId: req.id, eventId: event.id, err }, 'stripe webhook handling failed');
    return res.status(500).json({ error: { message: 'Webhook handling failed.' } });
  }
}

/**
 * PayFast IPN (CHECKOUT_URL), GET or POST, trusted only after validation_hash checks out.
 * Crediting is idempotent, so it does not matter whether this or the customer's return arrives first.
 */
export async function payfastIpn(req, res) {
  if (!payfastEnabled()) return res.status(404).json({ error: { message: 'Not found.' } });
  try {
    const result = await handlePayfastCallback({ ...req.query, ...(req.body || {}) });
    log.info({ reqId: req.id, status: result.status, credited: Boolean(result.credited) }, 'payfast ipn handled');
    if (result.status === 'invalid') return res.status(400).json({ error: { message: 'Invalid callback.' } });
    return res.json({ received: true });
  } catch (err) {
    log.error({ reqId: req.id, err }, 'payfast ipn handling failed');
    return res.status(500).json({ error: { message: 'Callback handling failed.' } });
  }
}

/** Where PayFast sends the customer back (SUCCESS_URL / FAILURE_URL). Credits, then redirects to /wallet. */
export async function payfastReturn(req, res) {
  if (!payfastEnabled()) return res.redirect(303, `${env.APP_URL}/wallet`);
  const params = { ...req.query, ...(req.body || {}) };
  let outcome = 'failed';
  try {
    const result = await handlePayfastCallback(params);
    outcome = result.status === 'paid' ? 'success' : result.status === 'invalid' ? 'invalid' : 'failed';
  } catch (err) {
    log.error({ reqId: req.id, err }, 'payfast return handling failed');
    outcome = 'pending';
  }
  const basket = encodeURIComponent(String(params.basket_id || params.BASKET_ID || '').slice(0, 40));
  return res.redirect(303, `${env.APP_URL}/wallet?payfast=${outcome}&basket=${basket}`);
}
