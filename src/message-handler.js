import { downloadMediaMessage, getInteractiveResponse, isPnUser, normalizeMessageContent } from 'baileys';
import { config } from './config.js';
import { currentSession } from './session-context.js';
import { findCommand, messageHooks } from './commands/registry.js';
import { checkCommand } from './protection.js';
import { botSettings, groupSettings, prefixFor } from './settings.js';
import { contextInfoOf, sameUser, textOf, toPnJid, userOf } from './lib/utils.js';
import * as antiDelete from './features/anti-delete.js';
import './commands/index.js';
import { menuImage } from './menu.js';
import { askPin, onPinReply } from './features/admin-pin.js';

/** Button ids look like "cf:menu group": the part after "cf:" runs as a command. */
export const BUTTON_PREFIX = 'cf:';

const sentIds = new Set();
/** Remember messages the bot sent so it never answers itself. */
export function rememberSent(id) {
  if (!id) return;
  sentIds.add(id);
  if (sentIds.size > 2000) sentIds.delete(sentIds.values().next().value);
}

export async function handleMessage(sock, msg, { logger, getGroupMetadata }) {
  if (!msg?.message || !msg.key?.remoteJid) return;
  const chat = msg.key.remoteJid;
  if (chat === 'status@broadcast' || chat.endsWith('@newsletter')) return;
  if (sentIds.has(msg.key.id)) return;

  const isGroup = chat.endsWith('@g.us');
  const content = normalizeMessageContent(msg.message);

  // Anti-delete keeps a short memory of recent messages and reacts to deletions
  if (content?.protocolMessage) {
    await antiDelete.onProtocolMessage(sock, msg, { logger });
    return;
  }
  antiDelete.remember(msg);

  if (isGroup && !config.respondInGroups) return;

  const ctx = buildContext(sock, msg, { isGroup, logger, getGroupMetadata });

  // A password for a waiting secret command (owner bot only)
  if (currentSession().isMain && ctx.isOwner && (await onPinReply(ctx))) return;

  for (const hook of messageHooks()) {
    try {
      if (await hook(ctx)) return;
    } catch (error) {
      logger.error({ err: error }, 'Message hook failed');
    }
  }

  const parsed = parseCommand(ctx);
  if (!parsed) return;
  const { name, args, usedPrefix } = parsed;
  const command = findCommand(name);
  if (!command) return;

  Object.assign(ctx, { command: command.name, args, text: args.join(' '), usedPrefix });

  if (botSettings.mode === 'private' && !ctx.isOwner) return;
  if (isGroup && groupSettings(chat).muted && !ctx.isOwner && !(await ctx.isAdmin())) return;

  if (command.mainOnly && !currentSession().isMain) return;
  // Secret commands don't exist for anyone but you on your owner bot, and need the password
  if (command.secret) {
    if (!currentSession().isMain || !ctx.isOwner) return;
    return askPin(ctx, command.name, () => runCommand(ctx, command, logger));
  }
  if (command.ownerOnly && !ctx.isOwner) return ctx.reply('👑 Only the bot owner can use this command.');
  if (command.groupOnly && !isGroup) return ctx.reply('👥 This command only works in groups.');
  if (command.adminOnly && isGroup && !ctx.isOwner && !(await ctx.isAdmin())) {
    return ctx.reply('🛡️ Only group admins can use this command.');
  }
  if (command.botAdmin && isGroup && !(await ctx.isBotAdmin())) {
    return ctx.reply('🤖 Make me a group admin first, then try again.');
  }

  const verdict = checkCommand({ chat, user: ctx.senderKey, cmd: command.name, isOwner: ctx.isOwner, prefix: ctx.prefix });
  if (!verdict.ok) {
    if (verdict.reply) await ctx.reply(verdict.reply);
    return;
  }

  return runCommand(ctx, command, logger);
}

async function runCommand(ctx, command, logger) {
  try {
    await command.run(ctx);
  } catch (error) {
    if (!error.userMessage) logger.error({ err: error, command: command.name }, 'Command failed');
    const text = error.plain
      ? error.userMessage
      : error.userMessage
      ? `⚠️ ${error.userMessage[0].toUpperCase()}${error.userMessage.slice(1)}\n\n⌨️ ${ctx.prefix}${command.name}${command.usage ? ` ${command.usage}` : ''}`
      : `❌ *${ctx.prefix}${command.name}* hit an error. Please try again later.`;
    await ctx.reply(text).catch(() => {});
  }
}

function parseCommand(ctx) {
  const interactive = getInteractiveResponse(ctx.msg);
  if (interactive?.id?.startsWith(BUTTON_PREFIX)) {
    const [name, ...args] = interactive.id.slice(BUTTON_PREFIX.length).trim().split(/\s+/);
    return { name: name.toLowerCase(), args, usedPrefix: ctx.prefix };
  }

  const body = ctx.body.trimStart();
  const usedPrefix = [ctx.prefix, config.prefix].find((p) => p && body.startsWith(p));
  if (!usedPrefix) return null;
  const [name, ...args] = body.slice(usedPrefix.length).trim().split(/\s+/);
  if (!name) return null;
  return { name: name.toLowerCase(), args, usedPrefix };
}

function buildContext(sock, msg, { isGroup, logger, getGroupMetadata }) {
  const chat = msg.key.remoteJid;
  const me = sock.user ?? {};
  const fromMe = Boolean(msg.key.fromMe);

  const sender = fromMe ? me.id : isGroup ? msg.key.participant : chat;
  const candidates = [msg.key.participant, msg.key.participantAlt, msg.key.remoteJid, msg.key.remoteJidAlt];
  const senderPn = fromMe
    ? me.id
    : (isGroup ? [msg.key.participant, msg.key.participantAlt] : candidates).find((jid) => jid && isPnUser(jid)) ?? sender;

  const isOwner = fromMe || currentSession().ownerNumbers.some((n) => n === userOf(senderPn) || n === userOf(sender));
  const senderKey = `${userOf(senderPn || sender)}`;
  const body = textOf(msg.message);
  const info = contextInfoOf(msg.message);

  const quoted = info?.quotedMessage
    ? {
        key: {
          remoteJid: chat,
          id: info.stanzaId,
          participant: info.participant,
          fromMe: sameUser(info.participant, me.id) || sameUser(info.participant, me.lid),
        },
        message: info.quotedMessage,
        sender: info.participant || chat,
        text: textOf(info.quotedMessage),
      }
    : null;

  let metadataPromise;
  const groupMetadata = () => {
    if (!isGroup) return Promise.resolve(null);
    metadataPromise ??= getGroupMetadata(chat);
    return metadataPromise;
  };

  const findParticipant = async (...jids) => {
    const meta = await groupMetadata();
    return meta?.participants.find((p) =>
      jids.some((jid) => jid && (sameUser(p.id, jid) || sameUser(p.phoneNumber, jid) || sameUser(p.lid, jid))));
  };

  const ctx = {
    sock,
    msg,
    logger,
    chat,
    isGroup,
    fromMe,
    sender,
    senderPn,
    senderKey,
    pushName: msg.pushName || userOf(senderPn),
    isOwner,
    body,
    quoted,
    mentions: info?.mentionedJid ?? [],
    prefix: prefixFor(senderKey),
    groupMetadata,
    findParticipant,

    async isAdmin() {
      const participant = await findParticipant(sender, senderPn);
      return Boolean(participant?.admin);
    },
    async isBotAdmin() {
      const participant = await findParticipant(me.id, me.lid);
      return Boolean(participant?.admin);
    },

    async send(content, options = {}) {
      return sock.sendMessage(chat, typeof content === 'string' ? { text: content } : content, options);
    },
    async reply(content, extra = {}) {
      const payload = typeof content === 'string' ? { text: content, ...extra } : { ...content, ...extra };
      return sock.sendMessage(chat, payload, { quoted: msg });
    },
    /** Sends text on the bot banner image, or as plain text when there is no banner or it fails. */
    async card(text, extra = {}) {
      const image = menuImage();
      if (image) {
        try {
          return await sock.sendMessage(chat, { image, caption: text, ...extra }, { quoted: msg });
        } catch (error) {
          logger.warn({ err: error }, 'Card image failed; sending text');
        }
      }
      return sock.sendMessage(chat, { text, ...extra }, { quoted: msg });
    },
    async react(emoji) {
      return sock.sendMessage(chat, { react: { text: emoji, key: msg.key } }).catch(() => {});
    },

    /** Downloads media from this message or the quoted one. Returns { buffer, type } or null. */
    async downloadMedia({ types = ['imageMessage', 'videoMessage', 'stickerMessage', 'audioMessage', 'documentMessage'] } = {}) {
      for (const source of [msg, quoted]) {
        if (!source) continue;
        const media = normalizeMessageContent(source.message);
        const type = types.find((t) => media?.[t]);
        if (!type) continue;
        const buffer = await downloadMediaMessage(
          { key: source.key, message: media },
          'buffer',
          {},
          { logger, reuploadRequest: sock.updateMediaMessage },
        );
        return { buffer, type, mimetype: media[type].mimetype };
      }
      return null;
    },

    /**
     * People a command is aimed at: @mentions, the author of a quoted message, then numbers typed as arguments.
     */
    targets() {
      const list = [...(info?.mentionedJid ?? [])];
      if (quoted?.sender && !list.length) list.push(quoted.sender);
      for (const arg of ctx.args ?? []) {
        const digits = arg.replace(/\D/g, '');
        if (/^\d{8,15}$/.test(digits) && !arg.startsWith('@')) list.push(toPnJid(digits));
      }
      return [...new Set(list)];
    },
  };
  return ctx;
}
