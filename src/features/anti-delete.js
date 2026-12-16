import { normalizeMessageContent, proto } from 'baileys';
import { botSettings, groupSettings } from '../settings.js';
import { mention, textOf } from '../lib/utils.js';
import { forgetSession, sessionKey } from '../session-context.js';

const KEEP_MS = 3 * 60 * 60 * 1000; // remember messages for 3 hours
const MAX_MESSAGES = 3000;
const recent = new Map(); // `${session}|${chat}|${id}` -> { msg, at }

const { Type } = proto.Message.ProtocolMessage;

const enabledFor = (chat) =>
  chat.endsWith('@g.us') ? groupSettings(chat).antidelete : botSettings.antideleteDM !== false;

/** Keeps a recent message in memory (never on disk) so it can be restored if deleted. */
export function remember(msg) {
  const chat = msg.key.remoteJid;
  if (msg.key.fromMe || !enabledFor(chat)) return;
  const content = normalizeMessageContent(msg.message);
  if (!content || content.reactionMessage || content.pollUpdateMessage) return;
  recent.set(sessionKey(`${chat}|${msg.key.id}`), { msg, at: Date.now() });
  if (recent.size > MAX_MESSAGES) recent.delete(recent.keys().next().value);
}

export async function onProtocolMessage(sock, msg, { logger }) {
  const protocol = normalizeMessageContent(msg.message)?.protocolMessage;
  const chat = msg.key.remoteJid;
  if (!protocol?.key?.id || msg.key.fromMe || !enabledFor(chat)) return;

  const stored = recent.get(sessionKey(`${chat}|${protocol.key.id}`));
  const isGroup = chat.endsWith('@g.us');
  // Deleted DMs are reported privately to the bot's own chat, never back to the other person
  const target = isGroup ? chat : sock.user?.id;
  if (!target) return;

  const actor = isGroup ? msg.key.participant : chat;
  const when = new Date().toLocaleString('en-GB', { hour12: false });

  try {
    if (protocol.type === Type.REVOKE) {
      if (!stored) return;
      recent.delete(sessionKey(`${chat}|${protocol.key.id}`));
      const original = stored.msg;
      const author = original.key.participant || chat;
      const content = normalizeMessageContent(original.message);
      if (content?.viewOnceMessage || content?.imageMessage?.viewOnce || content?.videoMessage?.viewOnce) return;

      const sentAt = new Date(Number(original.messageTimestamp) * 1000).toLocaleTimeString('en-GB', { hour12: false });
      const header = [
        '╭─❒ *ANTI-DELETE* 🗑️',
        `│ 👤 Author : ${mention(author)}`,
        actor && actor !== author ? `│ 🧹 Deleted by : ${mention(actor)}` : null,
        `│ 🕒 Sent : ${sentAt}`,
        `│ ❌ Deleted : ${when}`,
        isGroup ? null : `│ 💬 Chat : ${mention(chat)}`,
        '╰────────────❒',
      ].filter(Boolean).join('\n');

      const text = textOf(original.message);
      const isPlainText = Boolean(content?.conversation || content?.extendedTextMessage);
      if (isPlainText) {
        await sock.sendMessage(target, { text: `${header}\n\n${text}`, mentions: [...new Set([author, actor].filter(Boolean))] });
      } else {
        await sock.sendMessage(target, { text: header, mentions: [...new Set([author, actor].filter(Boolean))] });
        await sock.sendMessage(target, { forward: original, force: true });
      }
    } else if (protocol.type === Type.MESSAGE_EDIT) {
      if (!stored) return;
      const before = textOf(stored.msg.message);
      const after = textOf(protocol.editedMessage);
      if (!before || before === after) return;
      await sock.sendMessage(target, {
        text: [
          '╭─❒ *ANTI-EDIT* ✏️',
          `│ 👤 ${mention(actor)} edited a message`,
          '╰────────────❒',
          '',
          `*Before:* ${before}`,
          `*After:* ${after}`,
        ].join('\n'),
        mentions: [actor],
      });
      stored.msg = { ...stored.msg, message: protocol.editedMessage };
    }
  } catch (error) {
    logger.warn({ err: error }, 'Anti-delete could not restore a message');
  }
}

setInterval(() => {
  const cutoff = Date.now() - KEEP_MS;
  for (const [key, { at }] of recent) {
    if (at >= cutoff) break;
    recent.delete(key);
  }
}, 5 * 60 * 1000).unref();

export const stats = () => ({ remembered: recent.size });

/** Drops everything remembered for a session that stopped. */
export const forgetSessionMessages = (sessionId) => forgetSession(recent, sessionId);
