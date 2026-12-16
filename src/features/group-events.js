import { config } from '../config.js';
import { groupSettings } from '../settings.js';
import { mention, userOf } from '../lib/utils.js';
import { findUrl, omega } from '../lib/omegatech.js';

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);

/** An always-valid avatar picture with the person's initials, for people who hide their photo. */
const initialsAvatar = (name) =>
  `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'User')}&size=512&background=b7f36b&color=101512&bold=true&format=png`;

/**
 * Builds a welcome or goodbye card image with the Omegatech welcome-card API.
 * The API rejects anything that is not a real image (error 422), so every picture here is
 * one WhatsApp just served, or the initials avatar above. Returns a Buffer, { url } or null.
 */
export async function makeCard(sock, { groupJid, userJid, name, groupName, count, kind = 'welcome' }) {
  const avatar = (await sock.profilePictureUrl(userJid, 'image').catch(() => null)) || initialsAvatar(name);
  const background =
    process.env.WELCOME_BACKGROUND ||
    (await sock.profilePictureUrl(groupJid, 'image').catch(() => null)) ||
    avatar;
  try {
    const result = await omega('welcomeCard', null, {
      background,
      avatar,
      text1: kind === 'welcome' ? 'WELCOME' : 'GOODBYE',
      text2: String(name).slice(0, 30),
      text3: kind === 'welcome' ? `${groupName} · member #${count}`.slice(0, 40) : String(groupName).slice(0, 40),
    }, { timeout: 30_000 });
    if (result.buffer?.length && result.mimetype.startsWith('image/')) return result.buffer;
    const url = findUrl(result.json, ['image', 'url', 'result', 'card']);
    return url ? { url } : null;
  } catch {
    return null;
  }
}

/** Sends the welcome or goodbye message for one person: card image, else profile photo, else text. */
export async function greet(sock, { groupJid, userJid, kind, logger, getGroupMetadata }) {
  const settings = groupSettings(groupJid);
  const meta = await getGroupMetadata(groupJid);
  const participant = meta?.participants?.find((p) => p.id === userJid || p.phoneNumber === userJid);
  const number = userOf(participant?.phoneNumber || userJid);
  const name = participant?.notify || participant?.name || `+${number}`;
  const count = String(meta?.participants?.length ?? '');
  const text = fill(kind === 'welcome' ? settings.welcomeText : settings.goodbyeText, {
    user: mention(userJid),
    group: meta?.subject ?? 'the group',
    count,
    desc: meta?.desc ?? '',
  });

  const card = await makeCard(sock, { groupJid, userJid, name, groupName: meta?.subject ?? 'Group', count, kind });
  if (card) {
    try {
      return await sock.sendMessage(groupJid, { image: card, caption: text, mentions: [userJid] });
    } catch (error) {
      logger.warn({ err: error }, 'Welcome card could not be sent');
    }
  }
  const picture = kind === 'welcome' ? await sock.profilePictureUrl(userJid, 'image').catch(() => null) : null;
  if (picture) return sock.sendMessage(groupJid, { image: { url: picture }, caption: text, mentions: [userJid] });
  return sock.sendMessage(groupJid, { text, mentions: [userJid] });
}

/** Welcome and goodbye messages, from the group-participants.update event. */
export async function onParticipantsUpdate(sock, { id, participants, action }, { logger, getGroupMetadata }) {
  if (!['add', 'remove'].includes(action)) return;
  const settings = groupSettings(id);
  if (action === 'add' && !settings.welcome) return;
  if (action === 'remove' && !settings.goodbye) return;

  const me = sock.user;
  for (const participant of participants) {
    const jid = typeof participant === 'string' ? participant : participant.id;
    if (!jid || [me?.id, me?.lid].some((own) => own && userOf(own) === userOf(jid))) continue;
    try {
      await greet(sock, { groupJid: id, userJid: jid, kind: action === 'add' ? 'welcome' : 'goodbye', logger, getGroupMetadata });
    } catch (error) {
      logger.warn({ err: error }, `${config.botName}: welcome/goodbye message failed`);
    }
  }
}
