import makeWASocket, { Browsers, DisconnectReason, fetchLatestBaileysVersion, makeCacheableSignalKeyStore } from 'baileys';
import { handleMessage, rememberSent } from './message-handler.js';
import { onParticipantsUpdate } from './features/group-events.js';
import { onMessagesUpdate } from './features/delivery.js';
import { mediaCache } from './lib/media-cache.js';
import { runInSession } from './session-context.js';

const GROUP_TTL = 5 * 60 * 1000;

let versionPromise;
const latestVersion = () => {
  versionPromise ??= fetchLatestBaileysVersion()
    .then(({ version }) => version)
    .catch(() => undefined)
    .finally(() => setTimeout(() => (versionPromise = undefined), 6 * 60 * 60 * 1000).unref());
  return versionPromise;
};

/**
 * One WhatsApp connection with reconnects, shared by the owner bot and every customer bot.
 *
 * options:
 *  - session      { id, isMain, ownerNumbers }: who this bot belongs to (see session-context.js)
 *  - loadAuth()   returns { state, saveCreds }
 *  - clearAuth()  deletes the saved login
 *  - logger       pino logger
 *  - say(level, text)  short human messages (reconnects, problems)
 *  - hooks:
 *      onQr(qr, { first })          a QR code is ready (first = first one for this connection)
 *      onState(state, detail)       'connecting' | 'waiting' | 'online' | 'closed' | 'stopped'
 *      onOpen(user)                 connected
 *      onLoggedOut() -> boolean     the phone removed this device; return true to start a new login
 *      onFatal(reason, message)     'replaced' | 'forbidden': the bot stops
 *      keepLinking() -> boolean     while not linked yet, should expired codes be renewed?
 */
export function createBot({ session, loadAuth, clearAuth, logger, say = (level, text) => logger[level](text), hooks = {}, makeSocket = makeWASocket }) {
  const groupCache = new Map();
  let socket = null;
  let stopped = false;
  let attempt = 0;
  let reconnectTimer;
  let state = 'stopped';

  const setState = (next, detail) => {
    state = next;
    hooks.onState?.(next, detail);
  };

  async function getGroupMetadata(jid) {
    const hit = groupCache.get(jid);
    if (hit && Date.now() - hit.at < GROUP_TTL) return hit.data;
    const data = await socket.groupMetadata(jid);
    groupCache.set(jid, { data, at: Date.now() });
    return data;
  }

  function scheduleReconnect(delayMs, reason) {
    clearTimeout(reconnectTimer);
    if (stopped) return;
    if (delayMs > 0 && reason) say('warn', `${reason} Reconnecting in ${Math.round(delayMs / 1000)}s…`);
    reconnectTimer = setTimeout(() => void connect(), delayMs);
    reconnectTimer.unref?.();
  }

  async function connect() {
    if (stopped) return;
    let auth;
    try {
      auth = await loadAuth();
    } catch (error) {
      say('error', `Could not read the saved login: ${error.message}`);
      setState('closed', { reason: 'auth-unreadable', message: error.message });
      return scheduleReconnect(10_000, 'Login files unreadable.');
    }
    if (stopped) return;

    setState('connecting');
    const sock = makeSocket({
      version: await latestVersion(),
      logger,
      auth: { creds: auth.state.creds, keys: makeCacheableSignalKeyStore(auth.state.keys, logger) },
      browser: Browsers.macOS('Chrome'),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      // Status updates are never used, and decrypting them fills the log with "no sender key" errors
      shouldIgnoreJid: (jid) => jid === 'status@broadcast',
      generateHighQualityLinkPreview: true,
      cachedGroupMetadata: async (jid) => groupCache.get(jid)?.data,
      mediaCache,
    });
    socket = sock;

    // Track what the bot sends so it never answers its own messages
    const send = sock.sendMessage.bind(sock);
    sock.sendMessage = async (...args) => {
      const sent = await send(...args);
      rememberSent(sent?.key?.id);
      return sent;
    };

    sock.ev.on('creds.update', () => {
      // A stopped or replaced connection must not write login files any more (they may be deleted)
      if (sock !== socket) return;
      auth.saveCreds().catch((error) => say('warn', `Could not save the login: ${error.message}`));
    });

    let qrCount = 0;
    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (sock !== socket) return; // an old connection talking after a reconnect
      if (qr) {
        qrCount += 1;
        setState('waiting');
        await hooks.onQr?.(qr, { first: qrCount === 1 });
      }

      if (connection === 'open') {
        attempt = 0;
        setState('online', { user: sock.user });
        await hooks.onOpen?.(sock.user);
      }

      if (connection !== 'close') return;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const message = lastDisconnect?.error?.message || 'unknown reason';
      setState('closed', { statusCode, message });
      if (stopped) return;

      if (statusCode === DisconnectReason.loggedOut || statusCode === DisconnectReason.multideviceMismatch) {
        await clearAuth();
        groupCache.clear();
        if (await hooks.onLoggedOut?.()) return scheduleReconnect(1000);
        return stop();
      }
      if (statusCode === DisconnectReason.connectionReplaced) {
        await hooks.onFatal?.('replaced', 'Another copy of this bot opened the same session.');
        return stop();
      }
      if (statusCode === DisconnectReason.forbidden) {
        await hooks.onFatal?.('forbidden', 'WhatsApp refused this session (403). The number may be restricted.');
        return stop();
      }
      if (statusCode === DisconnectReason.restartRequired) return scheduleReconnect(0);

      if (!sock.authState.creds.registered && qrCount > 0) {
        // The QR codes or pairing code ran out
        if (hooks.keepLinking && !hooks.keepLinking()) return stop();
        return scheduleReconnect(1000, 'The login code expired. Getting a new one.');
      }
      attempt += 1;
      if (statusCode === DisconnectReason.badSession && attempt >= 5) {
        say('error', 'The saved login looks broken. Unlink and link again if this keeps happening.');
      }
      const wait = Math.min(30_000, 1000 * 2 ** Math.min(attempt - 1, 5)) + Math.floor(Math.random() * 250);
      return scheduleReconnect(wait, `Connection lost (${statusCode ?? 'network'}: ${message}).`);
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') return;
      return runInSession(session, async () => {
        for (const message of messages) {
          try {
            await handleMessage(sock, message, { logger, getGroupMetadata });
          } catch (error) {
            logger.error({ err: error }, 'Message handler error');
          }
        }
      });
    });

    sock.ev.on('group-participants.update', (update) =>
      runInSession(session, async () => {
        groupCache.delete(update.id);
        await onParticipantsUpdate(sock, update, { logger, getGroupMetadata }).catch(() => {});
      }));

    sock.ev.on('messages.update', (updates) => onMessagesUpdate(updates));

    sock.ev.on('groups.update', (updates) => {
      for (const update of updates) if (update.id) groupCache.delete(update.id);
    });
  }

  function stop() {
    stopped = true;
    clearTimeout(reconnectTimer);
    const sock = socket;
    socket = null;
    try {
      sock?.end(undefined);
    } catch {}
    setState('stopped');
  }

  return {
    session,
    get socket() {
      return socket;
    },
    get state() {
      return state;
    },
    get linked() {
      return Boolean(socket?.authState?.creds?.registered);
    },
    start() {
      stopped = false;
      attempt = 0;
      void connect();
    },
    stop,
    /** Logs this device out of WhatsApp (when connected), then stops. */
    async logout() {
      const sock = socket;
      stopped = true;
      clearTimeout(reconnectTimer);
      try {
        if (sock?.authState?.creds?.registered) await sock.logout();
      } catch {}
      stop();
    },
    async requestPairingCode(phoneNumber, custom) {
      if (!socket) throw new Error('The connection is not ready yet.');
      if (socket.authState.creds.registered) throw new Error('This bot is already linked.');
      return socket.requestPairingCode(phoneNumber, custom);
    },
  };
}
