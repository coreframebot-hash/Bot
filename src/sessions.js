import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { createBot } from './bot.js';
import { jsonStore, sessionDataDirectory } from './store.js';
import { deleteAuthFolder, isLinked, sessionKey, useEncryptedAuthState } from './lib/encrypted-auth.js';
import { onSubscriptionChange, subscriptionFor } from './features/access.js';
import { forgetSessionSettings } from './settings.js';
import { forgetSessionLimits } from './protection.js';
import { forgetSessionMessages } from './features/anti-delete.js';
import { userOf } from './lib/utils.js';
import { markCoreframeUser, unmarkCoreframeUser } from './features/coreframe-users.js';

/**
 * Customer bots: every paying account links its own WhatsApp number on the website and gets its
 * own bot. Each bot has its own encrypted login folder (sessions/<id>/) and its own settings
 * folder (data/sessions/<id>/), and only runs while the account's subscription is active.
 */

const SESSIONS_DIRECTORY = process.env.SESSIONS_DIR || 'sessions';
const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 25);
const LINK_WINDOW = 3 * 60 * 1000; // how long a login QR / pairing code keeps renewing
const CHECK_EVERY = 10 * 60 * 1000;
const siteUrl = () => process.env.PUBLIC_URL || `http://${config.dashboardHost}:${config.dashboardPort}`;

export const events = new EventEmitter(); // 'update' (email, status)
events.setMaxListeners(0);

const accounts = jsonStore('customers.json', {}); // email -> { id, email, number, createdAt, linkedAt, note }
const live = new Map(); // email -> { bot, session, qr, pairingCode, linkUntil, pairingPhone, error }
let logger;
let makeSocket; // only replaced in tests
let started = false;

const authFolder = (account) => path.join(SESSIONS_DIRECTORY, account.id);
const key = () => sessionKey(config.dataDirectory);

function accountFor(email) {
  let account = accounts.data[email];
  if (!account) {
    account = { id: crypto.randomBytes(8).toString('hex'), email, number: null, createdAt: new Date().toISOString() };
    accounts.data[email] = account;
    accounts.save();
  }
  return account;
}

/** What the website shows the customer about their bot. */
export function statusFor(email) {
  const account = accounts.data[email];
  const entry = live.get(email);
  const sub = subscriptionFor(email);
  let state = 'unlinked';
  if (account?.adminPaused) state = 'admin-paused';
  else if (entry) {
    const s = entry.bot.state;
    if (s === 'online') state = 'online';
    else if (s === 'waiting') state = 'linking';
    else if (s === 'connecting' || s === 'closed') state = entry.bot.linked || account?.linkedAt ? 'connecting' : 'linking';
  } else if (account?.linkedAt) state = sub.active ? 'stopped' : 'paused';
  return {
    state,
    number: account?.number ?? null,
    linkedAt: account?.linkedAt ?? null,
    error: entry?.error ?? account?.note ?? null,
    qr: state === 'linking' && !entry?.pairingPhone ? entry?.qr ?? null : null,
    pairingCode: state === 'linking' ? entry?.pairingCode ?? null : null,
    subscription: sub,
  };
}

const publish = (email) => events.emit('update', email, statusFor(email));

function note(email, text) {
  const account = accounts.data[email];
  if (!account) return;
  account.note = text;
  accounts.save();
}

function startBot(email) {
  const account = accountFor(email);
  const existing = live.get(email);
  if (existing) return existing;
  if (live.size >= MAX_SESSIONS) throw new Error('Coreframe is full right now. Please try again later or contact support.');

  const session = { id: account.id, isMain: false, email, ownerNumbers: account.number ? [account.number] : [] };
  const entry = { session, qr: null, pairingCode: null, linkUntil: 0, pairingPhone: null, error: null };
  const log = logger.child({ bot: account.id });

  entry.bot = createBot({
    session,
    logger: log,
    say: (level, text) => log[level](`[${account.number ? `+${account.number}` : account.id}] ${text}`),
    loadAuth: () => useEncryptedAuthState(authFolder(account), key()),
    clearAuth: () => deleteAuthFolder(authFolder(account)),
    hooks: {
      async onQr(qr, { first }) {
        entry.qr = qr;
        if (first && entry.pairingPhone) {
          try {
            entry.pairingCode = await entry.bot.requestPairingCode(entry.pairingPhone);
          } catch (error) {
            entry.error = `Could not create a pairing code: ${error.message}`;
          }
        }
        publish(email);
      },
      onState(state) {
        // A bot stops itself when a login code runs out or WhatsApp refuses it: forget it
        if (state === 'stopped' && live.get(email) === entry) live.delete(email);
        publish(email);
      },
      async onOpen(user) {
        const number = userOf(user?.id);
        // One number can only belong to one Coreframe account, or two bots would answer every message
        const owner = Object.values(accounts.data).find((a) => a.number === number && a.email !== email && a.linkedAt);
        if (owner) {
          live.delete(email);
          note(email, 'That WhatsApp number is already linked to another Coreframe account.');
          await entry.bot.logout();
          await deleteAuthFolder(authFolder(account));
          live.delete(email);
          return publish(email);
        }
        account.number = number;
        markCoreframeUser(number);
        account.linkedAt ??= new Date().toISOString();
        account.note = null;
        accounts.save();
        session.ownerNumbers = [number];
        Object.assign(entry, { qr: null, pairingCode: null, pairingPhone: null, error: null, linkUntil: 0 });
        publish(email);
      },
      onLoggedOut() {
        // Removed from the phone's Linked devices: forget the login, keep the account
        unmarkCoreframeUser(account.number);
        account.linkedAt = null;
        account.note = 'This bot was logged out from your phone. Link it again to switch it back on.';
        accounts.save();
        live.delete(email);
        publish(email);
        return false;
      },
      onFatal(reason, message) {
        note(email, reason === 'replaced' ? 'Another device took over this bot session. Link again if it stays off.' : message);
        live.delete(email);
        publish(email);
      },
      keepLinking: () => Date.now() < entry.linkUntil,
    },
    ...(makeSocket ? { makeSocket } : {}),
  });

  live.set(email, entry);
  entry.bot.start();
  return entry;
}

/** Starts linking: the customer gets a QR (method 'qr') or a pairing code for `phone`. */
const busy = new Set();
export async function link(email, options = {}) {
  if (busy.has(email)) throw new Error('Already working on it. Wait a few seconds.');
  busy.add(email);
  try {
    await startLink(email, options);
  } finally {
    busy.delete(email);
  }
}

async function startLink(email, { method = 'qr', phone } = {}) {
  if (!subscriptionFor(email).active) throw new Error('Your subscription has ended. Renew to link your WhatsApp.');
  const digits = String(phone || '').replace(/\D/g, '');
  if (method === 'pairing' && !/^\d{8,15}$/.test(digits)) throw new Error('Enter your WhatsApp number with its country code, e.g. 2348012345678.');

  const account = accountFor(email);
  if (account.adminPaused) throw new Error('Your bot has been temporarily paused by the owner.');
  const running = live.get(email);
  if (running?.bot.linked || (await isLinked(authFolder(account), key()))) {
    if (!running) startBot(email);
    throw new Error('Your WhatsApp is already linked. Unlink it first to link another number.');
  }

  // Start over so the new code is for this request
  running?.bot.stop();
  await deleteAuthFolder(authFolder(account));
  const entry = startBot(email);
  entry.linkUntil = Date.now() + LINK_WINDOW;
  entry.pairingPhone = method === 'pairing' ? digits : null;
  entry.error = null;
  note(email, null);
  publish(email);
}

/** Stops a link that has not finished yet. */
export function cancel(email) {
  const entry = live.get(email);
  if (entry && !entry.bot.linked) {
    live.delete(email);
    entry.bot.stop();
  }
  publish(email);
}

/** Logs the bot out of WhatsApp and deletes its login files. Settings stay for next time. */
export async function unlink(email) {
  const account = accounts.data[email];
  if (!account) return;
  const entry = live.get(email);
  live.delete(email);
  await entry?.bot.logout();
  await deleteAuthFolder(authFolder(account));
  forget(account.id);
  unmarkCoreframeUser(account.number);
  account.linkedAt = null;
  account.number = null;
  account.note = null;
  account.adminPaused = false;
  accounts.save();
  publish(email);
}

function forget(sessionId) {
  forgetSessionMessages(sessionId);
  forgetSessionLimits(sessionId);
  forgetSessionSettings(sessionId);
}

/** Subscription ended: tell the customer in their own chat, then pause the bot (login is kept). */
async function pause(email) {
  const entry = live.get(email);
  if (!entry) return;
  const sock = entry.bot.socket;
  if (sock?.user?.id && entry.bot.state === 'online') {
    await sock
      .sendMessage(sock.user.id, { text: `⏸️ *Coreframe* is paused because your subscription has ended.\n\nRenew at ${siteUrl()} and your bot switches back on by itself. Your settings are kept.` })
      .catch(() => {});
  }
  live.delete(email);
  entry.bot.stop();
  forget(entry.session.id);
  publish(email);
}

/** Starts or pauses one account's bot to match its subscription. */
export async function refresh(email) {
  const account = accounts.data[email];
  if (!account) return;
  const active = subscriptionFor(email).active;
  if (!active) return pause(email);
  if (account.adminPaused) {
    publish(email);
    return;
  }
  if (!live.has(email) && (await isLinked(authFolder(account), key()))) {
    try {
      startBot(email);
    } catch (error) {
      logger.warn(`Customer bot ${account.id} not started: ${error.message}`);
    }
  }
  publish(email);
}

export function listCustomerBots() {
  return Object.values(accounts.data).map((account) => {
    const status = statusFor(account.email);
    return {
      email: account.email,
      number: account.number,
      state: status.state,
      daysLeft: status.subscription.expiresAt ? status.subscription.daysLeft : null,
      adminPaused: Boolean(account.adminPaused),
    };
  });
}

export async function adminPause(email) {
  const account = accounts.data[String(email || '').trim().toLowerCase()];
  if (!account) return false;
  account.adminPaused = true;
  accounts.save();
  const entry = live.get(account.email);
  if (entry) {
    live.delete(account.email);
    entry.bot.stop();
    forget(entry.session.id);
  }
  publish(account.email);
  return true;
}

export async function adminResume(email) {
  const account = accounts.data[String(email || '').trim().toLowerCase()];
  if (!account) return false;
  account.adminPaused = false;
  accounts.save();
  await refresh(account.email);
  return true;
}

export async function startSessionManager(options) {
  if (started) return;
  started = true;
  logger = options.logger;
  makeSocket = options.makeSocket;
  fs.mkdirSync(SESSIONS_DIRECTORY, { recursive: true, mode: 0o700 });
  key(); // creates the secret now, not during someone's first login
  onSubscriptionChange((email) => void refresh(email));
  for (const account of Object.values(accounts.data)) if (account.linkedAt && account.number) markCoreframeUser(account.number);
  for (const email of Object.keys(accounts.data)) await refresh(email);
  const timer = setInterval(() => {
    for (const email of [...new Set([...Object.keys(accounts.data), ...live.keys()])]) void refresh(email);
  }, CHECK_EVERY);
  timer.unref();
  const running = [...live.values()].length;
  if (running) console.log(`  Started ${running} customer bot${running === 1 ? '' : 's'}.`);
}

export function stopAll() {
  for (const entry of live.values()) entry.bot.stop();
  live.clear();
}

/** For tests and the owner: where a customer's files live. */
export const foldersFor = (email) => {
  const account = accounts.data[email];
  return account ? { auth: authFolder(account), data: sessionDataDirectory(account.id) } : null;
};
