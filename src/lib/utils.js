import { jidDecode, normalizeMessageContent } from 'baileys';

/** The user part of a JID, without device or server: 2349...@s.whatsapp.net:3 -> 2349... */
export const userOf = (jid) => (jid ? (jidDecode(jid)?.user ?? String(jid).split('@')[0].split(':')[0]) : '');

/** True when two JIDs (phone number or LID, any device) point at the same account. */
export const sameUser = (a, b) => Boolean(a && b && userOf(a) === userOf(b));

export const toPnJid = (number) => `${String(number).replace(/\D/g, '')}@s.whatsapp.net`;

export const mention = (jid) => `@${userOf(jid)}`;

/** The text of a message, whatever kind it is. */
export function textOf(message) {
  const content = normalizeMessageContent(message);
  if (!content) return '';
  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.documentMessage?.caption ||
    content.documentWithCaptionMessage?.message?.documentMessage?.caption ||
    ''
  );
}

export function contextInfoOf(message) {
  const content = normalizeMessageContent(message);
  if (!content) return undefined;
  for (const value of Object.values(content)) {
    if (value && typeof value === 'object' && value.contextInfo) return value.contextInfo;
  }
  return undefined;
}

export function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const parts = [
    [Math.floor(s / 86400), 'd'],
    [Math.floor((s % 86400) / 3600), 'h'],
    [Math.floor((s % 3600) / 60), 'm'],
    [s % 60, 's'],
  ].filter(([n]) => n > 0);
  return parts.length ? parts.map(([n, u]) => `${n}${u}`).join(' ') : '0s';
}

export const pick = (list) => list[Math.floor(Math.random() * list.length)];

export const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

/** Parses durations like 10s, 5m, 2h, 1d. Returns ms or null. */
export function parseDuration(text) {
  const match = /^(\d+)\s*(s|sec|m|min|h|hr|d)?$/i.exec(String(text || '').trim());
  if (!match) return null;
  const n = Number(match[1]);
  const unit = (match[2] || 'm').toLowerCase()[0];
  return n * { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit];
}

export const isUrl = (text) => /^https?:\/\/\S+$/i.test(String(text || ''));
