// PayFast (Pakistan, gopayfast.com) hosted checkout for wallet top-ups: cards, JazzCash, Easypaisa
// and bank accounts through one merchant account.
//
// Flow:
//   1. The server asks PayFast for a one-time ACCESS_TOKEN for this basket and amount
//      (POST {base}/Ecommerce/api/Transaction/GetAccessToken, form-encoded, with the secured key).
//   2. The browser posts a form to {base}/Ecommerce/api/Transaction/PostTransaction and the customer
//      pays on PayFast's page. Card and wallet details never reach LocalFix.
//   3. PayFast sends the customer back to SUCCESS_URL / FAILURE_URL and notifies CHECKOUT_URL (IPN)
//      with basket_id, err_code, transaction_id and validation_hash.
//   4. The server checks validation_hash = sha256(basket_id|secured_key|merchant_id|err_code) and, if
//      err_code means success, credits the amount stored for that basket, exactly once.
//
// Enabled only when PAYFAST_MERCHANT_ID and PAYFAST_SECURED_KEY are set. Confirm the field list and
// hash with PayFast's integration team during onboarding; the base URL is configurable
// (UAT https://ipguat.apps.net.pk, live https://ipg1.apps.net.pk).
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { PayfastOrder } from '../models/PayfastOrder.js';
import { ProcessedEvent } from '../models/ProcessedEvent.js';
import { move } from '../services/wallet.js';
import { paymentEvents } from '../utils/metrics.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'payfast' });

function configFromEnv() {
  if (!env.PAYFAST_MERCHANT_ID || !env.PAYFAST_SECURED_KEY) return null;
  return {
    merchantId: env.PAYFAST_MERCHANT_ID,
    securedKey: env.PAYFAST_SECURED_KEY,
    merchantName: env.PAYFAST_MERCHANT_NAME || 'LocalFix',
    base: env.PAYFAST_BASE_URL,
  };
}

let config = configFromEnv();
let fetchImpl = (...args) => fetch(...args);

/** Tests inject credentials and a fake fetch; pass null to go back to the environment. */
export function setPayfastConfig(next) {
  config = next === undefined ? configFromEnv() : next;
}
export function setPayfastFetch(next) {
  fetchImpl = next || ((...args) => fetch(...args));
}

export function payfastEnabled() {
  return Boolean(config);
}
export function payfastOrigin() {
  return config ? new URL(config.base).origin : null;
}

/** PayFast reports success as "000" on the hosted page (some integrations document "00"). */
const SUCCESS_CODES = new Set(['000', '00']);

export function validationHash(basketId, errCode, cfg = config) {
  return crypto.createHash('sha256').update(`${basketId}|${cfg.securedKey}|${cfg.merchantId}|${errCode}`).digest('hex');
}

function hashMatches(expected, received) {
  const a = Buffer.from(String(expected).toLowerCase());
  const b = Buffer.from(String(received || '').toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function returnUrl() {
  return `${env.APP_URL}/payments/payfast/return`;
}

/**
 * Starts a hosted checkout. Returns the PayFast form action and the fields the browser must post.
 */
export async function createPayfastCheckout(user, amount, method) {
  const basketId = `LF${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const txnAmount = amount.toFixed(2);

  const res = await fetchImpl(`${config.base}/Ecommerce/api/Transaction/GetAccessToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      MERCHANT_ID: config.merchantId,
      SECURED_KEY: config.securedKey,
      BASKET_ID: basketId,
      TXNAMT: txnAmount,
      CURRENCY_CODE: 'PKR',
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({}));
  const token = data?.ACCESS_TOKEN;
  if (!res.ok || typeof token !== 'string' || !token) {
    log.warn({ status: res.status, body: data }, 'payfast token request failed');
    throw Object.assign(new Error('The payment gateway is not responding. Please try again in a minute.'), { status: 502 });
  }

  await PayfastOrder.create({ basketId, user: user._id, amount, method });
  log.info({ basketId, amount, method }, 'payfast checkout started');

  const back = returnUrl();
  return {
    basketId,
    action: `${config.base}/Ecommerce/api/Transaction/PostTransaction`,
    fields: {
      MERCHANT_ID: config.merchantId,
      MERCHANT_NAME: config.merchantName,
      TOKEN: token,
      PROCCODE: '00',
      TXNAMT: txnAmount,
      CURRENCY_CODE: 'PKR',
      BASKET_ID: basketId,
      ORDER_DATE: new Date().toISOString().slice(0, 19).replace('T', ' '),
      TXNDESC: 'LocalFix wallet top-up',
      CUSTOMER_EMAIL_ADDRESS: user.email,
      CUSTOMER_MOBILE_NO: user.phone || '',
      SUCCESS_URL: `${back}?outcome=success`,
      FAILURE_URL: `${back}?outcome=failure`,
      CHECKOUT_URL: `${env.APP_URL}/webhooks/payfast`,
      SIGNATURE: crypto.randomBytes(8).toString('hex'),
      VERSION: 'MERCHANT-CART-0.1',
    },
  };
}

/**
 * Handles a PayFast callback (return URL or IPN). Verifies the hash, records the outcome and credits
 * the wallet once on success. Returns { status: 'paid' | 'failed' | 'invalid', amount?, credited? }.
 */
export async function handlePayfastCallback(params) {
  const basketId = String(params.basket_id || params.BASKET_ID || '').slice(0, 40);
  const errCode = String(params.err_code ?? params.ERR_CODE ?? '');
  const hash = params.validation_hash || params.VALIDATION_HASH;
  if (!basketId || !errCode || !hashMatches(validationHash(basketId, errCode), hash)) {
    log.warn({ basketId, errCode }, 'rejected payfast callback with a bad validation hash');
    return { status: 'invalid' };
  }
  const order = await PayfastOrder.findOne({ basketId });
  if (!order) return { status: 'invalid' };

  const transactionId = String(params.transaction_id || params.TRANSACTION_ID || '').slice(0, 80);
  if (!SUCCESS_CODES.has(errCode)) {
    if (order.status === 'pending') {
      order.status = 'failed';
      order.errCode = errCode;
      order.errMessage = String(params.err_msg || '').slice(0, 300);
      order.transactionId = transactionId;
      await order.save();
    }
    return { status: order.status === 'paid' ? 'paid' : 'failed', amount: order.amount, message: order.errMessage };
  }

  // A reported amount that disagrees with the stored one is not credited.
  const reported = Number(params.transaction_amount ?? params.TXNAMT);
  if (Number.isFinite(reported) && reported > 0 && Math.round(reported) !== order.amount) {
    log.error({ basketId, reported, expected: order.amount }, 'payfast amount mismatch; not credited');
    return { status: 'invalid' };
  }

  try {
    await ProcessedEvent.create({ key: `payfast:${basketId}`, kind: 'payfast.topup', user: order.user, amount: order.amount });
  } catch (err) {
    if (err?.code === 11000) return { status: 'paid', amount: order.amount, credited: false, user: order.user };
    throw err;
  }
  await move(order.user, order.amount, 'topup', { note: `Added by ${order.method} (PayFast)`, reference: (transactionId || basketId).slice(0, 60) });
  order.status = 'paid';
  order.errCode = errCode;
  order.transactionId = transactionId;
  await order.save();
  paymentEvents.inc({ event: 'topup' });
  log.info({ basketId, amount: order.amount }, 'wallet credited from PayFast');
  return { status: 'paid', amount: order.amount, credited: true, user: order.user };
}

/** Lets the Wallet page show the result of a basket after the redirect. Only the owner can read it. */
export async function getPayfastOrder(basketId, userId) {
  const order = await PayfastOrder.findOne({ basketId: String(basketId).slice(0, 40), user: userId }).lean();
  if (!order) return null;
  return { basketId: order.basketId, status: order.status, amount: order.amount, method: order.method, message: order.errMessage };
}
