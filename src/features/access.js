import crypto from 'node:crypto';
import axios from 'axios';
import { jsonStore } from '../store.js';
import { mailEnabled, sendMail } from '../lib/mailer.js';

/**
 * Paid access to the Coreframe website.
 *
 * - A subscription belongs to the payer's email address (their Coreframe account), never to a
 *   browser, phone or WhatsApp session, so changing devices does not lose paid days.
 * - Payments are only trusted after the server checks them with Flutterwave's API. A browser
 *   landing on the "payment successful" page proves nothing by itself.
 * - Each Flutterwave transaction can add days only once (webhook retries and page reloads are
 *   ignored), and paying before expiry adds 30 days to the current expiry.
 * - The referral code is checked on the server: 3 wrong tries lock that browser, and 10 wrong
 *   tries from one network address pause it for a day. A correct code gives the email account
 *   30 days, once per email.
 * - Every website login belongs to an email account, so each customer's WhatsApp bot is tied to
 *   their account and its subscription.
 */

const DAY = 24 * 60 * 60 * 1000;
const MAX_REFERRAL_TRIES = 3;

export const accessConfig = {
  apiBase: process.env.FLW_API_BASE || 'https://api.flutterwave.com/v3',
  paymentLink: process.env.FLW_PAYMENT_LINK || 'https://flutterwave.com/pay/sg2sauhaa5fb',
  secretKey: process.env.FLW_SECRET_KEY || '',
  webhookHash: process.env.FLW_SECRET_HASH || '',
  price: Number(process.env.SUBSCRIPTION_PRICE || 2000),
  currency: (process.env.SUBSCRIPTION_CURRENCY || 'NGN').toUpperCase(),
  days: Number(process.env.SUBSCRIPTION_DAYS || 30),
  referralCode: String(process.env.REFERRAL_CODE ?? '201222'),
  referralDays: Number(process.env.REFERRAL_ACCESS_DAYS || 30),
  adminPin: String(process.env.ADMIN_PIN || '2483'),
};

const store = jsonStore('access.json', {
  payments: {}, // flutterwave transaction id -> payment record
  subscriptions: {}, // email -> { email, expiresAt, createdAt, payments: [ids], referralAt? }
  sessions: {}, // sha256(token) -> { kind: 'payment'|'referral', email, createdAt }
  referralTries: {}, // 'device:<id>' or 'ip:<addr>' -> { wrong, lastAt }
  webhookEvents: {}, // flutterwave event id -> receivedAt
  loginCodes: {}, // email -> { hash, expiresAt, tries, purpose, sends: [times] }
});
const db = store.data;
for (const key of ['payments', 'subscriptions', 'sessions', 'referralTries', 'webhookEvents', 'loginCodes']) db[key] ??= {};

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const sameText = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};
const normalEmail = (email) => String(email || '').trim().toLowerCase();
const validEmail = (email) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i.test(email);

// Lets the bot session manager switch a customer's bot on as soon as they pay
const listeners = new Set();
export const onSubscriptionChange = (fn) => listeners.add(fn);
const changed = (email) => {
  for (const fn of listeners) {
    try {
      fn(email);
    } catch (error) {
      console.error('Subscription listener failed:', error.message);
    }
  }
};

/** The account's subscription state. */
export function subscriptionFor(email) {
  const sub = db.subscriptions[normalEmail(email)];
  if (!sub) return { active: false, expiresAt: null, daysLeft: 0 };
  const left = Date.parse(sub.expiresAt) - Date.now();
  return { active: left > 0, expiresAt: sub.expiresAt, daysLeft: Math.max(0, Math.ceil(left / DAY)) };
}

/** A key a referral customer saves to open their account on another device (shown once). */
function newAccountKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(12);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `CF-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

// ─── Email login codes ───
// When email is set up (SMTP_* in .env), every login to an existing account needs a 6-digit code
// sent to that email. Paying with someone's email, knowing their transaction ID or knowing the
// referral code is then not enough to get into their account.

const CODE_TTL = 10 * 60 * 1000;
const CODE_TRIES = 5;
const RESEND_WAIT = 45 * 1000;
const SENDS_PER_HOUR = 5;

export const emailLoginEnabled = () => mailEnabled();
export const accountExists = (email) => Boolean(db.subscriptions[normalEmail(email)]);

const codeHash = (email, code) => crypto.createHash('sha256').update(`${email}|${code}|${accessConfig.secretKey}`).digest('hex');

/**
 * Emails a login code. For purpose 'login' nothing is sent to emails without an account, but the
 * answer looks the same, so the page can't be used to find out who has an account.
 */
export async function sendLoginCode(email, purpose = 'login') {
  const account = normalEmail(email);
  if (!validEmail(account)) throw new AccessError('Enter a valid email address.');
  if (!mailEnabled()) throw new AccessError('Email login is not set up on this server yet. Please contact Coreframe support.');
  if (purpose === 'login' && !db.subscriptions[account]) return { sent: true };

  const now = Date.now();
  const entry = db.loginCodes[account];
  const sends = (entry?.sends ?? []).filter((t) => now - t < 60 * 60 * 1000);
  if (sends.length && now - sends.at(-1) < RESEND_WAIT) {
    throw new AccessError(`A code was just sent. Wait ${Math.ceil((RESEND_WAIT - (now - sends.at(-1))) / 1000)}s before asking for another.`, { recent: true });
  }
  if (sends.length >= SENDS_PER_HOUR) throw new AccessError('Too many codes for this email. Try again in an hour.');

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  db.loginCodes[account] = { hash: codeHash(account, code), expiresAt: now + CODE_TTL, tries: 0, purpose, sends: [...sends, now] };
  store.save();
  try {
    await sendMail({
      to: account,
      subject: `${code} is your Coreframe login code`,
      text: `Your Coreframe login code is ${code}\n\nIt expires in 10 minutes. If you did not ask for it, ignore this email: nobody can log in without the code.\n\nCoreframe Technologies™ · Your WhatsApp. Your rules.`,
      html: `<div style="font-family:system-ui,sans-serif;background:#0b0a10;color:#f3f2f7;padding:28px;border-radius:14px;max-width:420px"><div style="color:#a78bfa;font-size:12px;letter-spacing:.15em;font-weight:700">COREFRAME TECHNOLOGIES™</div><p style="color:#c9c5d8">Your login code is</p><div style="font:700 34px ui-monospace,monospace;letter-spacing:.3em;color:#a78bfa">${code}</div><p style="color:#8b87a0;font-size:13px">It expires in 10 minutes. If you did not ask for it, ignore this email: nobody can log in without the code.</p></div>`,
    });
  } catch (error) {
    delete db.loginCodes[account];
    store.save();
    console.error('Login code email failed:', error.message);
    throw new AccessError('Could not send the email right now. Please try again in a minute.');
  }
  return { sent: true };
}

/** Checks a login code. Returns its purpose ('login' | 'referral'). 5 wrong codes cancel it. */
export function verifyLoginCode(email, code) {
  const account = normalEmail(email);
  const entry = db.loginCodes[account];
  if (!entry || Date.now() > entry.expiresAt) {
    delete db.loginCodes[account];
    store.save();
    throw new AccessError('That code has expired. Ask for a new one.');
  }
  if (!sameText(codeHash(account, String(code || '').replace(/\D/g, '')), entry.hash)) {
    entry.tries += 1;
    if (entry.tries >= CODE_TRIES) delete db.loginCodes[account];
    store.save();
    throw new AccessError(entry.tries >= CODE_TRIES ? 'Too many wrong codes. Ask for a new one.' : `Wrong code. ${CODE_TRIES - entry.tries} tries left.`);
  }
  delete db.loginCodes[account];
  store.save();
  return entry.purpose;
}

/** Second step of a referral when email login is on: the email is proven, so open the account. */
export function finishReferral(email) {
  const account = normalEmail(email);
  if (db.subscriptions[account]) return db.subscriptions[account];
  const sub = extend(account, accessConfig.referralDays);
  sub.referralAt = new Date().toISOString();
  store.save();
  changed(account);
  return sub;
}

/** Owner command: adds days by hand, for a payment the owner has seen themselves. */
export function grantManually(email, days, note = 'manual') {
  const account = normalEmail(email);
  if (!validEmail(account)) throw new AccessError('That email does not look right.');
  const isNew = !db.subscriptions[account];
  const sub = extend(account, days);
  const id = `manual-${Date.now()}`;
  sub.payments.push(id);
  db.payments[id] = { id, email: account, amount: 0, currency: accessConfig.currency, source: note, recordedAt: new Date().toISOString(), expiresAfter: sub.expiresAt, manualDays: days };
  let accountKey = null;
  if (!mailEnabled() && (isNew || !sub.accountKeyHash)) {
    accountKey = newAccountKey();
    sub.accountKeyHash = hashToken(accountKey);
  }
  store.save();
  changed(account);
  return { subscription: sub, accountKey };
}

export const allSubscriptions = () => Object.values(db.subscriptions);

function extend(email, days) {
  const now = Date.now();
  const sub = (db.subscriptions[email] ??= { email, expiresAt: new Date(now).toISOString(), createdAt: new Date(now).toISOString(), payments: [] });
  sub.payments ??= [];
  const base = Math.max(now, Date.parse(sub.expiresAt) || 0); // renew early = add on top
  sub.expiresAt = new Date(base + days * DAY).toISOString();
  return sub;
}

export class AccessError extends Error {
  constructor(message, extra = {}) {
    super(message);
    Object.assign(this, extra);
  }
}

// ─── Sessions ───

export function createSession({ kind, email }) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.sessions[hashToken(token)] = { kind, email: normalEmail(email), createdAt: new Date().toISOString() };
  store.save();
  return token;
}

/**
 * Returns the browser's account details while its subscription is active, else null. Checked on
 * every request, so renewing or expiring takes effect at once on every device.
 */
export function checkSession(token) {
  if (!token) return null;
  const session = db.sessions[hashToken(token)];
  if (!session?.email) return null; // old referral logins without an email must enter the code again
  const sub = db.subscriptions[session.email];
  if (!sub || Date.parse(sub.expiresAt) <= Date.now()) return null;
  return { kind: session.kind, email: sub.email, expiresAt: sub.expiresAt };
}

const ADMIN_SESSION_MS = 8 * 60 * 60 * 1000;

export const verifyAdminPin = (pin) => sameText(String(pin || ''), accessConfig.adminPin);

export function createAdminSession() {
  const token = crypto.randomBytes(32).toString('base64url');
  db.sessions[hashToken(token)] = {
    kind: 'admin',
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + ADMIN_SESSION_MS).toISOString(),
  };
  store.save();
  return token;
}

export function checkAdminSession(token) {
  if (!token) return false;
  const session = db.sessions[hashToken(token)];
  return session?.kind === 'admin' && Date.parse(session.expiresAt) > Date.now();
}

export function endSession(token) {
  if (!token) return;
  delete db.sessions[hashToken(token)];
  store.save();
}

/** Signs out every browser of this email (for a lost or stolen phone). */
export function endAllSessions(email, keepToken) {
  const keep = keepToken ? hashToken(keepToken) : null;
  let count = 0;
  for (const [key, session] of Object.entries(db.sessions)) {
    if (session.email === email && key !== keep) {
      delete db.sessions[key];
      count += 1;
    }
  }
  store.save();
  return count;
}

// ─── Flutterwave ───

/** Asks Flutterwave for the real state of a transaction. Never trust what the browser says. */
export async function verifyTransaction(transactionId) {
  if (!accessConfig.secretKey) {
    throw new AccessError('Payments are not set up on this server yet (FLW_SECRET_KEY is missing). Please contact Coreframe support.', { code: 'not_configured' });
  }
  if (!/^\d{1,20}$/.test(String(transactionId))) throw new AccessError('That transaction ID does not look right.');
  let data;
  try {
    ({ data } = await axios.get(`${accessConfig.apiBase}/transactions/${transactionId}/verify`, {
      headers: { Authorization: `Bearer ${accessConfig.secretKey}` },
      timeout: 20_000,
    }));
  } catch (error) {
    if (error.response?.status === 400 || error.response?.status === 404) throw new AccessError('Flutterwave could not find that payment.');
    throw new AccessError('Could not reach Flutterwave to confirm the payment. Please try again in a minute.');
  }
  const tx = data?.data;
  if (data?.status !== 'success' || !tx) throw new AccessError('Flutterwave could not confirm that payment.');
  if (tx.status !== 'successful') throw new AccessError(`That payment is "${tx.status}", not completed.`);
  if (String(tx.currency).toUpperCase() !== accessConfig.currency) throw new AccessError(`The payment was not in ${accessConfig.currency}.`);
  if (Number(tx.amount) < accessConfig.price) throw new AccessError(`The payment was less than ${accessConfig.currency} ${accessConfig.price.toLocaleString()}.`);
  const email = normalEmail(tx.customer?.email);
  if (!email) throw new AccessError('The payment has no customer email, so it cannot be linked to an account.');
  return { id: String(tx.id), txRef: tx.tx_ref, flwRef: tx.flw_ref, amount: Number(tx.amount), currency: tx.currency, email, paidAt: tx.created_at };
}

/**
 * Records a verified payment and extends the payer's subscription. Safe to call many times for
 * the same transaction: only the first call adds days.
 */
export function applyPayment(tx, source) {
  const existing = db.payments[tx.id];
  if (existing) return { subscription: db.subscriptions[existing.email], duplicate: true };

  const sub = extend(tx.email, accessConfig.days);
  sub.payments.push(tx.id);
  db.payments[tx.id] = { ...tx, source, recordedAt: new Date().toISOString(), expiresAfter: sub.expiresAt };
  store.save();
  changed(tx.email);
  return { subscription: sub, duplicate: false };
}

/** Checks a Flutterwave webhook (v4 HMAC signature or v3 secret hash). */
export function webhookIsGenuine(headers, rawBody) {
  const secret = accessConfig.webhookHash;
  if (!secret) return false;
  const signature = headers['flutterwave-signature'];
  if (signature) {
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
    return sameText(signature, expected) || sameText(signature, secret);
  }
  const hash = headers['verif-hash'];
  return Boolean(hash) && sameText(hash, secret);
}

/** Handles a genuine webhook body. Re-verifies the transaction with the API before using it. */
export async function handleWebhook(body) {
  const eventId = String(body?.id ?? body?.data?.id ?? '');
  const event = body?.event || body?.type;
  const transactionId = body?.data?.id;
  if (!transactionId || !/charge\.completed/i.test(String(event))) return { ignored: true };
  if (eventId && db.webhookEvents[`${event}:${eventId}`]) return { duplicate: true };
  const tx = await verifyTransaction(transactionId);
  const result = applyPayment(tx, 'webhook');
  db.webhookEvents[`${event}:${eventId}`] = new Date().toISOString();
  store.save();
  return result;
}

/** Lets a payer open the site on a new device with their payment email and transaction ID. */
export async function restoreAccess(email, reference) {
  const wanted = normalEmail(email);
  const ref = String(reference || '').trim();
  if (!wanted || !ref) throw new AccessError('Enter the email you paid with and the transaction ID from your receipt.');
  const account = db.subscriptions[wanted];
  if (!mailEnabled() && account?.accountKeyHash && /^CF-/i.test(ref) && sameText(hashToken(ref.toUpperCase()), account.accountKeyHash)) {
    if (Date.parse(account.expiresAt) <= Date.now()) throw new AccessError('That subscription has expired. Please pay again to renew.');
    return account;
  }
  let payment = db.payments[ref] || Object.values(db.payments).find((p) => p.txRef === ref || p.flwRef === ref);
  if (!payment && /^\d+$/.test(ref)) {
    const tx = await verifyTransaction(ref);
    applyPayment(tx, 'restore');
    payment = db.payments[tx.id];
  }
  if (!payment || payment.email !== wanted) throw new AccessError('No payment matches that email and transaction ID.');
  const sub = db.subscriptions[wanted];
  if (!sub || Date.parse(sub.expiresAt) <= Date.now()) throw new AccessError('That subscription has expired. Please pay again to renew.');
  return sub;
}

// ─── Referral code ───

// Mobile networks put many people behind one address, so the 3-try limit is per browser.
// A looser per-address limit stops someone from clearing cookies to guess the code.
const IP_WRONG_LIMIT = 10;

function ipLocked(ip) {
  const entry = db.referralTries[`ip:${ip}`];
  if (!entry) return false;
  if (Date.now() - Date.parse(entry.firstAt || entry.lastAt) > DAY) {
    delete db.referralTries[`ip:${ip}`];
    return false;
  }
  return entry.wrong >= IP_WRONG_LIMIT;
}

export function referralStatus(deviceId) {
  const used = db.referralTries[`device:${deviceId}`]?.wrong ?? 0;
  return { triesLeft: Math.max(0, MAX_REFERRAL_TRIES - used), locked: used >= MAX_REFERRAL_TRIES };
}

export function tryReferral(code, deviceId, ip, email) {
  const account = normalEmail(email);
  if (!validEmail(account)) throw new AccessError('Enter your email address. Your access and your WhatsApp bot are saved to it.', { ...referralStatus(deviceId), badEmail: true });
  const status = referralStatus(deviceId);
  if (status.locked) throw new AccessError('Too many wrong codes. Referral access is locked on this device.', { triesLeft: 0, locked: true });
  if (ipLocked(ip)) throw new AccessError('Too many wrong codes from your network today. Try again tomorrow.', { triesLeft: status.triesLeft, locked: false });
  const cleaned = String(code || '').trim();
  if (accessConfig.referralCode && cleaned && sameText(cleaned, accessConfig.referralCode)) {
    // A right code is not a wrong try. It can only open a NEW account: otherwise anyone with the
    // code could type a paying customer's email and get into their account.
    if (db.subscriptions[account]) {
      throw new AccessError('This email already has a Coreframe account. Use "Already paid?" with your transaction ID or account key.', { ...status, accountExists: true });
    }
    if (mailEnabled()) return { needsCode: true, account };
    const sub = extend(account, accessConfig.referralDays);
    sub.referralAt = new Date().toISOString();
    const accountKey = newAccountKey();
    sub.accountKeyHash = hashToken(accountKey);
    store.save();
    changed(account);
    return { subscription: sub, accountKey };
  }
  const now = new Date().toISOString();
  for (const key of [`device:${deviceId}`, `ip:${ip}`]) {
    const entry = (db.referralTries[key] ??= { wrong: 0, firstAt: now });
    entry.wrong += 1;
    entry.lastAt = now;
  }
  store.save();
  const after = referralStatus(deviceId);
  throw new AccessError(
    after.locked ? 'Wrong code. That was the last try, so referral access is now locked on this device.' : `Wrong code. ${after.triesLeft} ${after.triesLeft === 1 ? 'try' : 'tries'} left.`,
    after,
  );
}

/** Clears wrong referral tries (owner command). */
export function resetReferralTries() {
  db.referralTries = {};
  store.save();
}

// ─── Owner overview ───

export function overview() {
  const now = Date.now();
  const subs = Object.values(db.subscriptions);
  const payments = Object.values(db.payments).sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
  return {
    active: subs.filter((s) => Date.parse(s.expiresAt) > now),
    referrals: subs.filter((s) => s.referralAt).length,
    expired: subs.filter((s) => Date.parse(s.expiresAt) <= now),
    payments,
    revenue: payments.reduce((sum, p) => sum + (p.currency === accessConfig.currency ? p.amount : 0), 0),
    lockedDevices: Object.entries(db.referralTries).filter(([k, t]) => k.startsWith('device:') && t.wrong >= MAX_REFERRAL_TRIES).length,
  };
}

// Tidy expired sessions once an hour
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [key, session] of Object.entries(db.sessions)) {
    const sub = session.email ? db.subscriptions[session.email] : null;
    const expires = Date.parse(sub?.expiresAt ?? session.expiresAt);
    if (!expires || expires < now - DAY) {
      delete db.sessions[key];
      changed = true;
    }
  }
  if (changed) store.save();
}, 60 * 60 * 1000).unref();
