import { sessionStore } from './store.js';
import { currentSession, forgetSession, sessionKey } from './session-context.js';

// Per user, per chat flood limit
const FLOOD_LIMIT = 10; // commands allowed...
const FLOOD_WINDOW = 8_000; // ...within this window
const FLOOD_TIMEOUT = 15_000; // block duration once exceeded

// Whole-bot limit so a busy group cannot overload it
const GLOBAL_LIMIT = 30;
const GLOBAL_WINDOW = 8_000;

// Strikes (flood blocks) before a user is banned
const BAN_LIMIT = 5;

/** Cooldown in ms for heavy commands, per user */
export const commandCooldowns = {
  yt: 10_000,
  tiktok: 8_000,
  ig: 8_000,
  fb: 8_000,
  webzip: 15_000,
  sticker: 4_000,
  toimg: 4_000,
};

// Every bot session has its own limits and ban list (keys start with the session id)
const floodDB = new Map(); // `${session}|${chat}|${user}` -> { count, windowStart, blockedUntil, warned }
const cooldownDB = new Map(); // `${session}|${user}|${cmd}` -> last use
const globalFloods = new Map(); // session id -> { count, windowStart, warned }
const bans = sessionStore('bans.json', {}); // user -> { strikes, banned, reason, at }

const globalFloodFor = () => {
  const id = currentSession().id;
  if (!globalFloods.has(id)) globalFloods.set(id, { count: 0, windowStart: 0, warned: false });
  return globalFloods.get(id);
};

/**
 * Decides whether a command may run.
 * Returns { ok: true } or { ok: false, reply } where reply is a message to send (or null to stay quiet,
 * so blocked users do not make the bot spam the chat).
 */
export function checkCommand({ chat, user, cmd, isOwner, prefix }) {
  if (isOwner) return { ok: true };
  const now = Date.now();

  // 5. Bans
  const record = bans.data[user];
  if (record?.banned) {
    if (record.notified) return { ok: false, reply: null };
    record.notified = true;
    bans.save();
    return { ok: false, reply: '🚫 You are banned from using commands.' };
  }

  // 3. Global flood
  const globalFlood = globalFloodFor();
  if (now - globalFlood.windowStart > GLOBAL_WINDOW) {
    globalFlood.windowStart = now;
    globalFlood.count = 0;
    globalFlood.warned = false;
  }
  globalFlood.count += 1;
  if (globalFlood.count > GLOBAL_LIMIT) {
    if (globalFlood.warned) return { ok: false, reply: null };
    globalFlood.warned = true;
    return { ok: false, reply: '🚦 The bot is busy right now. Try again in a few seconds.' };
  }

  // 2. Per chat, per user flood
  const key = sessionKey(`${chat}|${user}`);
  let entry = floodDB.get(key);
  if (!entry) {
    entry = { count: 0, windowStart: now, blockedUntil: 0, warned: false };
    floodDB.set(key, entry);
  }
  if (now < entry.blockedUntil) {
    if (entry.warned) return { ok: false, reply: null };
    entry.warned = true;
    return { ok: false, reply: '⛔ You are sending commands too fast. Wait a moment.' };
  }
  if (now - entry.windowStart > FLOOD_WINDOW) {
    entry.windowStart = now;
    entry.count = 0;
  }
  entry.count += 1;
  if (entry.count > FLOOD_LIMIT) {
    entry.blockedUntil = now + FLOOD_TIMEOUT;
    entry.count = 0;
    entry.warned = true;
    const strikes = addStrike(user);
    if (strikes >= BAN_LIMIT) {
      ban(user, 'Repeated command spam');
      return { ok: false, reply: '🚫 You have been banned for repeated spam.' };
    }
    return {
      ok: false,
      reply: `⚠️ Slow down! Commands are paused for ${FLOOD_TIMEOUT / 1000}s. (Strike ${strikes}/${BAN_LIMIT})`,
    };
  }

  // 4. Per command cooldown
  const wait = commandCooldowns[cmd];
  if (wait) {
    const cdKey = sessionKey(`${user}|${cmd}`);
    const last = cooldownDB.get(cdKey) || 0;
    if (now - last < wait) {
      const seconds = ((wait - (now - last)) / 1000).toFixed(1);
      return { ok: false, reply: `⏳ Wait ${seconds}s before using ${prefix}${cmd} again.` };
    }
    cooldownDB.set(cdKey, now);
  }

  return { ok: true };
}

function addStrike(user) {
  const record = (bans.data[user] ??= { strikes: 0, banned: false });
  record.strikes += 1;
  bans.save();
  return record.strikes;
}

export function ban(user, reason = 'Banned by owner') {
  bans.data[user] = { ...(bans.data[user] || { strikes: 0 }), banned: true, notified: false, reason, at: new Date().toISOString() };
  bans.save();
}

export function unban(user) {
  const existed = Boolean(bans.data[user]?.banned);
  delete bans.data[user];
  bans.save();
  return existed;
}

export function listBans() {
  return Object.entries(bans.data)
    .filter(([, record]) => record.banned)
    .map(([user, record]) => ({ user, ...record }));
}

export function cooldownsFor(user) {
  const now = Date.now();
  return Object.entries(commandCooldowns)
    .map(([cmd, wait]) => ({ cmd, left: Math.max(0, wait - (now - (cooldownDB.get(sessionKey(`${user}|${cmd}`)) || 0))) }))
    .filter(({ left }) => left > 0);
}

export function floodStats() {
  const now = Date.now();
  const prefix = sessionKey('');
  const globalFlood = globalFloodFor();
  let blocked = 0;
  let tracked = 0;
  for (const [key, entry] of floodDB) {
    if (!key.startsWith(prefix)) continue;
    tracked += 1;
    if (now < entry.blockedUntil) blocked += 1;
  }
  return {
    trackedUsers: tracked,
    blockedNow: blocked,
    globalInWindow: now - globalFlood.windowStart <= GLOBAL_WINDOW ? globalFlood.count : 0,
    globalLimit: GLOBAL_LIMIT,
    banned: listBans().length,
  };
}

// Forget idle entries so memory does not grow forever
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of floodDB) {
    if (now > entry.blockedUntil && now - entry.windowStart > FLOOD_WINDOW * 4) floodDB.delete(key);
  }
  for (const [key, last] of cooldownDB) if (now - last > 60_000) cooldownDB.delete(key);
}, 60_000).unref();

/** Drops a stopped session's in-memory limits. */
export function forgetSessionLimits(sessionId) {
  forgetSession(floodDB, sessionId);
  forgetSession(cooldownDB, sessionId);
  globalFloods.delete(sessionId);
  bans.forget(sessionId);
}
