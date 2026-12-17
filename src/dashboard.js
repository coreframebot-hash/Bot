import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { Server } from 'socket.io';
import { config } from './config.js';
import {
  AccessError,
  accessConfig,
  accountExists,
  emailLoginEnabled,
  finishReferral,
  sendLoginCode,
  subscriptionFor,
  verifyLoginCode,
  applyPayment,
  checkSession,
  checkAdminSession,
  createSession,
  createAdminSession,
  endAllSessions,
  endSession,
  handleWebhook,
  referralStatus,
  restoreAccess,
  tryReferral,
  verifyTransaction,
  verifyAdminPin,
  webhookIsGenuine,
} from './features/access.js';

const publicDirectory = fileURLToPath(new URL('../public/', import.meta.url));
const assetsDirectory = fileURLToPath(new URL('../assets/', import.meta.url));
const ACCESS_COOKIE = 'cf_access';
const ADMIN_COOKIE = 'cf_admin';
const DEVICE_COOKIE = 'cf_device';

function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0) cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return cookies;
}

function setCookie(req, res, name, value, { maxAgeMs } = {}) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (secure) parts.push('Secure');
  if (maxAgeMs !== undefined) parts.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`);
  res.append('Set-Cookie', parts.join('; '));
}

/** A code sent a moment ago is still good, so asking again just goes to the code step. */
const codeAlreadySent = (error) => {
  if (!error.recent) throw error;
};

/** True when a request comes from this site's own pages. */
function sameOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'same-origin') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const host = req.headers['x-forwarded-host'] && process.env.TRUST_PROXY ? req.headers['x-forwarded-host'] : req.headers.host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Small per-address limiter. */
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();
  return (req, res, next) => {
    const count = (hits.get(req.ip) || 0) + 1;
    hits.set(req.ip, count);
    if (count > max) return res.status(429).json({ error: 'Too many attempts. Wait a minute and try again.' });
    next();
  };
}

export async function startDashboard({ sessions }) {
  const app = express();
  const server = createServer(app);
  // Live updates only from this site's own pages, and only small messages
  const io = new Server(server, { maxHttpBufferSize: 10_000, serveClient: true, allowRequest: (req, done) => done(null, sameOrigin(req)) });
  const host = config.dashboardHost;
  const port = config.dashboardPort;
  if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? true : process.env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.disable('etag');

  // ─── Security headers on every response ───
  app.use((req, res, next) => {
    res.locals.nonce = crypto.randomBytes(16).toString('base64');
    res.set({
      'Content-Security-Policy': [
        "default-src 'none'",
        `script-src 'self' 'nonce-${res.locals.nonce}'`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "connect-src 'self'",
        "font-src 'self'",
        "form-action 'self'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "object-src 'none'",
      ].join('; '),
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  // A whole-site limit per address, on top of the stricter one for logins and codes
  app.use(rateLimit({ windowMs: 60_000, max: 240 }));

  // Every visitor gets a random device id, used to count wrong referral codes per browser
  app.use((req, res, next) => {
    req.cookies = parseCookies(req.headers.cookie);
    if (!req.cookies[DEVICE_COOKIE]) {
      req.cookies[DEVICE_COOKIE] = crypto.randomBytes(16).toString('hex');
      setCookie(req, res, DEVICE_COOKIE, req.cookies[DEVICE_COOKIE], { maxAgeMs: 365 * 24 * 60 * 60 * 1000 });
    }
    req.access = checkSession(req.cookies[ACCESS_COOKIE]);
    next();
  });

  // The cookie only says which account this browser belongs to. Whether the account still has
  // access is checked against its subscription on every request.
  const grant = (req, res, details) => {
    const token = createSession(details);
    setCookie(req, res, ACCESS_COOKIE, token, { maxAgeMs: 180 * 24 * 60 * 60 * 1000 });
  };

  app.use('/assets', express.static(assetsDirectory, { maxAge: '1h', dotfiles: 'deny', index: false }));
  app.get('/guard.js', (req, res) => res.sendFile('guard.js', { root: publicDirectory, maxAge: '1h' }));

  // The page: the paywall for visitors, the dashboard for people with access.
  // Each page's scripts get this response's nonce, so injected scripts can't run.
  app.get('/', async (req, res, next) => {
    try {
      const html = await readFile(`${publicDirectory}${req.access ? 'index.html' : 'paywall.html'}`, 'utf8');
      res.set('Cache-Control', 'no-store');
      res.type('html').send(html.replaceAll('<script', `<script nonce="${res.locals.nonce}"`));
    } catch (error) {
      next(error);
    }
  });

  app.get('/pay', (req, res) => res.redirect(302, accessConfig.paymentLink));

  /**
   * Flutterwave sends the payer here after checkout (set this URL as the payment link's
   * redirect URL). The query string is only a hint: the server asks Flutterwave itself.
   */
  app.get('/payment/callback', async (req, res) => {
    const id = req.query.transaction_id;
    if (!id || String(req.query.status) === 'cancelled') return res.redirect(302, '/?error=' + encodeURIComponent('Payment was cancelled.'));
    try {
      const tx = await verifyTransaction(id);
      const existed = accountExists(tx.email);
      const { subscription } = applyPayment(tx, 'redirect');
      // Paying into an account that already exists does not log you into it: the owner of the
      // email must confirm with a code (unless this browser is already logged into it)
      if (existed && emailLoginEnabled() && req.access?.email !== subscription.email) {
        await sendLoginCode(subscription.email, 'login').catch(() => {});
        return res.redirect(302, `/?paid=1&login=${encodeURIComponent(subscription.email)}`);
      }
      grant(req, res, { kind: 'payment', email: subscription.email });
      res.redirect(302, '/?welcome=1');
    } catch (error) {
      const message = error instanceof AccessError ? error.message : 'Something went wrong while confirming your payment.';
      res.redirect(302, '/?error=' + encodeURIComponent(message));
    }
  });

  // Flutterwave webhook: needs the raw body to check the signature
  app.post('/api/flutterwave/webhook', express.raw({ type: '*/*', limit: '200kb' }), async (req, res) => {
    if (!webhookIsGenuine(req.headers, req.body)) return res.status(401).end();
    res.status(200).end(); // answer fast; Flutterwave retries non-200s
    try {
      await handleWebhook(JSON.parse(req.body.toString('utf8')));
    } catch (error) {
      console.error('Flutterwave webhook could not be processed:', error.message);
    }
  });

  const api = express.Router();
  // Only this site's own pages may call these (stops other sites acting with a visitor's cookie)
  api.use((req, res, next) => (req.method === 'GET' || sameOrigin(req) ? next() : res.status(403).json({ error: 'Not allowed.' })));
  api.use(express.json({ limit: '10kb', strict: true }));
  api.use(rateLimit({ windowMs: 60_000, max: 20 }));

  const adminLoginLimit = rateLimit({ windowMs: 15 * 60_000, max: 5 });
  const adminSession = (req) => checkAdminSession(req.cookies[ADMIN_COOKIE]);
  api.post('/admin/login', adminLoginLimit, (req, res) => {
    if (accessConfig.adminPin === '2483') {
      return res.status(503).json({ error: 'Set a private ADMIN_PIN in .env before enabling website admin.' });
    }
    if (!verifyAdminPin(req.body?.pin)) return res.status(401).json({ error: 'That admin PIN is not correct.' });
    const token = createAdminSession();
    setCookie(req, res, ADMIN_COOKIE, token, { maxAgeMs: 8 * 60 * 60 * 1000 });
    res.json({ ok: true });
  });

  api.get('/admin/sessions', (req, res) => {
    if (!adminSession(req)) return res.status(401).json({ error: 'Admin login required.' });
    res.json({ sessions: sessions.listCustomerBots() });
  });

  api.post('/admin/sessions/action', async (req, res) => {
    if (!adminSession(req)) return res.status(401).json({ error: 'Admin login required.' });
    const { email, action } = req.body || {};
    if (!['pause', 'resume'].includes(action) || typeof email !== 'string') {
      return res.status(400).json({ error: 'Choose a session and a valid action.' });
    }
    try {
      const found = action === 'pause' ? await sessions.adminPause(email) : await sessions.adminResume(email);
      if (!found) return res.status(404).json({ error: 'That customer session was not found.' });
      res.json({ ok: true });
    } catch (error) {
      console.error('Admin session action failed:', error.message);
      res.status(500).json({ error: 'Could not update that session.' });
    }
  });

  api.post('/admin/logout', (req, res) => {
    endSession(req.cookies[ADMIN_COOKIE]);
    setCookie(req, res, ADMIN_COOKIE, '', { maxAgeMs: 0 });
    res.json({ ok: true });
  });

  api.get('/status', (req, res) => {
    res.json({
      access: req.access,
      price: accessConfig.price,
      currency: accessConfig.currency,
      days: accessConfig.days,
      referral: referralStatus(req.cookies[DEVICE_COOKIE]),
      emailLogin: emailLoginEnabled(),
    });
  });

  api.post('/referral', async (req, res) => {
    try {
      const result = tryReferral(req.body?.code, req.cookies[DEVICE_COOKIE], req.ip, req.body?.email);
      if (result.needsCode) {
        await sendLoginCode(result.account, 'referral').catch(codeAlreadySent);
        return res.json({ ok: true, needsCode: true, email: result.account });
      }
      grant(req, res, { kind: 'referral', email: result.subscription.email });
      res.json({ ok: true, accountKey: result.accountKey });
    } catch (error) {
      if (!(error instanceof AccessError)) return res.status(500).json({ error: 'Something went wrong. Try again.' });
      res.status(error.locked ? 423 : 400).json({
        error: error.message,
        triesLeft: error.triesLeft,
        locked: Boolean(error.locked),
        badEmail: Boolean(error.badEmail),
        accountExists: Boolean(error.accountExists),
      });
    }
  });

  api.post('/restore', async (req, res) => {
    try {
      const sub = await restoreAccess(req.body?.email, req.body?.reference);
      if (emailLoginEnabled()) {
        await sendLoginCode(sub.email, 'login').catch(codeAlreadySent);
        return res.json({ ok: true, needsCode: true, email: sub.email });
      }
      grant(req, res, { kind: 'payment', email: sub.email });
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ error: error instanceof AccessError ? error.message : 'Could not restore access.' });
    }
  });

  // Email login: ask for a code, then confirm it
  const codeLimit = rateLimit({ windowMs: 10 * 60_000, max: 15 });
  api.post('/login-code', codeLimit, async (req, res) => {
    try {
      await sendLoginCode(req.body?.email, 'login');
      res.json({ ok: true, message: 'If that email has a Coreframe account, a 6-digit code is on its way. Check spam too.' });
    } catch (error) {
      res.status(400).json({ error: error instanceof AccessError ? error.message : 'Could not send a code.' });
    }
  });

  api.post('/login-verify', codeLimit, (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const purpose = verifyLoginCode(email, req.body?.code);
      const sub = purpose === 'referral' ? finishReferral(email) : null;
      const access = { kind: purpose === 'referral' ? 'referral' : 'payment', email };
      if (!sub && !accountExists(email)) throw new AccessError('No account found for that email.');
      grant(req, res, access);
      res.json({ ok: true, active: subscriptionFor(email).active });
    } catch (error) {
      res.status(400).json({ error: error instanceof AccessError ? error.message : 'Could not log in.' });
    }
  });

  // Lost phone or shared computer: every other browser of this account must log in again
  api.post('/logout-others', (req, res) => {
    if (!req.access) return res.status(401).json({ error: 'Please log in again.' });
    const count = endAllSessions(req.access.email, req.cookies[ACCESS_COOKIE]);
    res.json({ ok: true, count });
  });

  api.post('/logout', (req, res) => {
    endSession(req.cookies[ACCESS_COOKIE]);
    setCookie(req, res, ACCESS_COOKIE, '', { maxAgeMs: 0 });
    res.json({ ok: true });
  });

  app.use('/api/access', api);

  // ─── Live bot status, only for the account that owns the bot ───
  const room = (email) => `account:${crypto.createHash('sha256').update(email).digest('hex')}`;
  const qrImages = new Map(); // raw QR -> data URL
  async function forBrowser(status) {
    if (!status.qr) return status;
    if (!qrImages.has(status.qr)) {
      if (qrImages.size > 50) qrImages.clear();
      qrImages.set(status.qr, await QRCode.toDataURL(status.qr, { margin: 1, width: 280 }));
    }
    return { ...status, qr: qrImages.get(status.qr) };
  }

  sessions.events.on('update', async (email, status) => {
    io.to(room(email)).emit('bot:status', await forBrowser(status));
  });

  const accessOf = (client) => checkSession(parseCookies(client.request.headers.cookie)[ACCESS_COOKIE]);

  io.use((client, next) => {
    const access = accessOf(client);
    if (!access) return next(new Error('unauthorized'));
    client.data.email = access.email;
    next();
  });

  io.on('connection', async (client) => {
    const { email } = client.data;
    client.join(room(email));
    client.emit('bot:status', await forBrowser(sessions.statusFor(email)));

    // Every action checks the login again, so an expired or signed-out browser cannot act
    const guarded = (handler) => async (payload = {}) => {
      const access = accessOf(client);
      if (!access || access.email !== email) {
        client.emit('bot:error', { message: 'Your access has ended. Reload the page.' });
        return client.disconnect(true);
      }
      try {
        await handler(payload);
      } catch (error) {
        client.emit('bot:error', { message: error.message || 'Something went wrong.' });
      }
    };

    client.on('bot:link', guarded(({ method, phone }) => sessions.link(email, { method: method === 'pairing' ? 'pairing' : 'qr', phone })));
    client.on('bot:cancel', guarded(() => sessions.cancel(email)));
    client.on('bot:unlink', guarded(() => sessions.unlink(email)));
  });

  // Unknown pages and errors say nothing about how the site is built
  app.use((req, res) => res.status(404).type('text').send('Not found'));
  app.use((error, req, res, _next) => {
    if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') return res.status(400).json({ error: 'Bad request.' });
    console.error('Website error:', error?.message);
    res.status(500).type('text').send('Something went wrong');
  });

  server.headersTimeout = 20_000;
  server.requestTimeout = 30_000;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  console.log(`Coreframe website: http://${host}:${port}`);
  if (!accessConfig.secretKey) console.log('  ! Payments cannot be confirmed until FLW_SECRET_KEY is set in .env');

  return { app, server, io };
}
