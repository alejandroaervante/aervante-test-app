// Monthly subscription per shop, through Stripe Checkout. Card details never touch this server.
const crypto = require('node:crypto');

const API = 'https://api.stripe.com/v1';
const PRICE_CENTS = 999;
const PRICE_TEXT = '$9.99 a month';
// A subscription in one of these states keeps the shop switched on. Stripe retries a failed
// payment for a while ("past_due") before it cancels, and the shop stays on during that.
const PAID = new Set(['active', 'trialing', 'past_due']);

function loadConfig(env = process.env) {
  if (!env.STRIPE_SECRET_KEY) return null;
  return { secretKey: env.STRIPE_SECRET_KEY, priceId: env.STRIPE_PRICE_ID || '', webhookSecret: env.STRIPE_WEBHOOK_SECRET || '' };
}

async function call(cfg, method, path, params) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${cfg.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params ? new URLSearchParams(params) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Stripe ${path} failed: ${data.error?.message || res.status}`);
  return data;
}

// Starts a payment page for one shop. Returns { url } to send the owner to.
function createCheckout(cfg, { shop, email, successUrl, cancelUrl }) {
  const params = {
    mode: 'subscription',
    client_reference_id: shop.id,
    success_url: successUrl,
    cancel_url: cancelUrl,
    'line_items[0][quantity]': '1',
    'subscription_data[metadata][shop]': shop.id,
    'subscription_data[description]': `${shop.name} loyalty card`,
  };
  if (cfg.priceId) {
    params['line_items[0][price]'] = cfg.priceId;
  } else {
    params['line_items[0][price_data][currency]'] = 'usd';
    params['line_items[0][price_data][unit_amount]'] = String(PRICE_CENTS);
    params['line_items[0][price_data][recurring][interval]'] = 'month';
    params['line_items[0][price_data][product_data][name]'] = 'Stampcard';
  }
  if (shop.stripe_customer) params.customer = shop.stripe_customer;
  else if (email) params.customer_email = email;
  return call(cfg, 'POST', '/checkout/sessions', params);
}

const getCheckout = (cfg, id) => call(cfg, 'GET', `/checkout/sessions/${encodeURIComponent(id)}`);

// Stripe's own page for changing the card on file or cancelling.
const createPortal = (cfg, { customer, returnUrl }) => call(cfg, 'POST', '/billing_portal/sessions', { customer, return_url: returnUrl });

// Takes one month's price off the customer's next bill.
const addCredit = (cfg, customer) => call(cfg, 'POST', `/customers/${encodeURIComponent(customer)}/balance_transactions`, { amount: String(-PRICE_CENTS), currency: 'usd', description: 'Free month for referring a shop' });

// Checks that a webhook really came from Stripe and is recent, then returns the event.
function readWebhook(cfg, raw, header, now = Date.now()) {
  if (!cfg.webhookSecret || !Buffer.isBuffer(raw)) return null;
  const parts = String(header || '').split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sent = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !/^\d+$/.test(t) || Math.abs(now / 1000 - Number(t)) > 300) return null;
  const want = crypto.createHmac('sha256', cfg.webhookSecret).update(`${t}.`).update(raw).digest('hex');
  const ok = sent.some((sig) => sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want)));
  if (!ok) return null;
  try { return JSON.parse(raw.toString('utf8')); } catch { return null; }
}

module.exports = { loadConfig, createCheckout, getCheckout, createPortal, addCredit, readWebhook, PAID, PRICE_TEXT };
