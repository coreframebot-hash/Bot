import { define, onMessage } from './registry.js';
import { groupSettings, saveGroups, updateGroup } from '../settings.js';
import { mention, sameUser, userOf } from '../lib/utils.js';
import { fail } from '../lib/http.js';
import { greet } from '../features/group-events.js';
import { checkTargets, isCoreframeUser, numberOf, requireConnection } from '../features/coreframe-users.js';

const G = { category: 'group', groupOnly: true };
const ADMIN = { ...G, adminOnly: true };
const BOT_ADMIN = { ...ADMIN, botAdmin: true };

const onOff = (value) => {
  const v = String(value || '').toLowerCase();
  if (['on', 'enable', '1', 'yes'].includes(v)) return true;
  if (['off', 'disable', '0', 'no'].includes(v)) return false;
  return null;
};

/** Defines an on/off group setting command. */
function toggle(name, key, label, description, extra = {}) {
  define({
    ...ADMIN,
    ...extra,
    name,
    usage: 'on|off',
    description,
    async run(ctx) {
      const value = onOff(ctx.args[0]);
      const current = groupSettings(ctx.chat)[key];
      if (value === null) return ctx.reply(`${label} is *${current ? 'ON' : 'OFF'}*.\nUse ${ctx.prefix}${name} on|off`);
      updateGroup(ctx.chat, { [key]: value });
      return ctx.reply(`✅ ${label} is now *${value ? 'ON' : 'OFF'}*.`);
    },
  });
}

async function needTargets(ctx, verb) {
  const targets = ctx.targets();
  if (!targets.length) fail(`mention someone, reply to their message, or type their number to ${verb}.`);
  return targets;
}

/** Runs a participant action and reports who succeeded. */
async function participantAction(ctx, action, verb, emoji) {
  let targets = await needTargets(ctx, verb);
  requireConnection(ctx);
  let guardNote = '';
  if (action === 'remove' || action === 'demote') {
    const checked = await checkTargets(ctx, targets, action === 'remove' ? 'remove' : 'demote');
    targets = checked.allowed;
    guardNote = checked.note;
  }
  const meta = await ctx.groupMetadata();
  const me = ctx.sock.user;
  const safe = targets.filter((jid) => !sameUser(jid, me.id) && !sameUser(jid, me.lid));
  if (action === 'remove') {
    const owner = meta.owner;
    if (safe.some((jid) => owner && sameUser(jid, owner))) fail('I can’t remove the group creator.');
  }
  if (!safe.length) fail('I can’t do that to myself.');
  const results = await ctx.sock.groupParticipantsUpdate(ctx.chat, safe, action);
  const ok = results.filter((r) => String(r.status) === '200').map((r) => r.jid);
  const failed = results.filter((r) => String(r.status) !== '200');
  const lines = [];
  if (guardNote) lines.push(guardNote);
  if (ok.length) lines.push(`${emoji} ${verb[0].toUpperCase()}${verb.slice(1)}: ${ok.map(mention).join(', ')}`);
  for (const r of failed) {
    const why = { 403: 'they don’t allow being added. Send them the link with .link', 408: 'they recently left', 409: 'already in the group', 401: 'they blocked the bot' }[r.status] || `error ${r.status}`;
    lines.push(`⚠️ ${mention(r.jid)}: ${why}`);
  }
  return ctx.reply(lines.join('\n') || 'Nothing changed.', { mentions: [...results.map((r) => r.jid), ...targets] });
}

define({ ...BOT_ADMIN, name: 'kick', aliases: ['remove'], usage: '@user', description: 'Removes members from the group.', run: (ctx) => participantAction(ctx, 'remove', 'removed', '👢') });
define({ ...BOT_ADMIN, name: 'add', usage: '<number>', description: 'Adds a member by phone number.', run: (ctx) => participantAction(ctx, 'add', 'added', '➕') });
define({ ...BOT_ADMIN, name: 'promote', usage: '@user', description: 'Makes members admins.', run: (ctx) => participantAction(ctx, 'promote', 'promoted', '⬆️') });
define({ ...BOT_ADMIN, name: 'demote', usage: '@user', description: 'Removes admin rights.', run: (ctx) => participantAction(ctx, 'demote', 'demoted', '⬇️') });

define({
  ...ADMIN,
  name: 'tagall',
  aliases: ['everyone'],
  usage: '[message]',
  description: 'Mentions every member with a list.',
  async run(ctx) {
    const meta = await ctx.groupMetadata();
    const ids = meta.participants.map((p) => p.id);
    const list = ids.map((id, i) => `│ ${String(i + 1).padStart(2, '0')}. ${mention(id)}`).join('\n');
    return ctx.send({
      text: `╭─❒ 「 📢 *TAG ALL* 」\n│ ${ctx.text || 'Attention everyone!'}\n│\n${list}\n╰──────────────❒`,
      mentions: ids,
    });
  },
});

define({
  ...ADMIN,
  name: 'hidetag',
  aliases: ['ht'],
  usage: '<message>',
  description: 'Sends a message that notifies everyone without listing them.',
  async run(ctx) {
    const meta = await ctx.groupMetadata();
    return ctx.send({ text: ctx.text || ctx.quoted?.text || '📢', mentions: meta.participants.map((p) => p.id) });
  },
});

define({
  ...G,
  name: 'tagadmins',
  aliases: ['admins'],
  usage: '[message]',
  description: 'Mentions the group admins.',
  async run(ctx) {
    const meta = await ctx.groupMetadata();
    const admins = meta.participants.filter((p) => p.admin).map((p) => p.id);
    return ctx.send({ text: `🛡️ *Admins*${ctx.text ? ` — ${ctx.text}` : ''}\n${admins.map((a) => `• ${mention(a)}`).join('\n')}`, mentions: admins });
  },
});

define({
  ...G,
  name: 'groupinfo',
  aliases: ['ginfo'],
  description: 'Shows details about this group.',
  async run(ctx) {
    const meta = await ctx.groupMetadata();
    const admins = meta.participants.filter((p) => p.admin).length;
    const s = groupSettings(ctx.chat);
    const created = meta.creation ? new Date(meta.creation * 1000).toLocaleDateString('en-GB') : 'unknown';
    const flag = (v) => (v ? 'ON' : 'OFF');
    return ctx.reply(
      [
        `╭─❒ 「 👥 *${meta.subject}* 」`,
        `│ 🆔 ${meta.id}`,
        `│ 👑 Creator : ${meta.owner ? mention(meta.owner) : 'unknown'}`,
        `│ 📅 Created : ${created}`,
        `│ 👤 Members : ${meta.participants.length} (${admins} admins)`,
        `│ 🔒 Only admins send : ${flag(meta.announce)}`,
        `│ ✏️ Only admins edit : ${flag(meta.restrict)}`,
        '│',
        `│ 🔗 Anti-link : ${flag(s.antilink)}`,
        `│ 🗑️ Anti-delete : ${flag(s.antidelete)}`,
        `│ 👋 Welcome : ${flag(s.welcome)} · Goodbye : ${flag(s.goodbye)}`,
        '╰──────────────❒',
        meta.desc ? `\n📝 ${meta.desc}` : '',
      ].join('\n'),
      { mentions: meta.owner ? [meta.owner] : [] },
    );
  },
});

define({ ...G, name: 'members', aliases: ['count'], description: 'Counts members and admins.', async run(ctx) {
  const meta = await ctx.groupMetadata();
  const admins = meta.participants.filter((p) => p.admin).length;
  return ctx.reply(`👤 *${meta.participants.length}* members · 🛡️ *${admins}* admins`);
} });

define({ ...BOT_ADMIN, name: 'link', aliases: ['invite', 'gclink'], description: 'Gets the group invite link.', async run(ctx) {
  const code = await ctx.sock.groupInviteCode(ctx.chat);
  return ctx.reply(`🔗 https://chat.whatsapp.com/${code}`);
} });

define({ ...BOT_ADMIN, name: 'revoke', aliases: ['resetlink'], description: 'Resets the invite link so the old one stops working.', async run(ctx) {
  const code = await ctx.sock.groupRevokeInvite(ctx.chat);
  return ctx.reply(`♻️ New link: https://chat.whatsapp.com/${code}`);
} });

define({ ...BOT_ADMIN, name: 'close', aliases: ['mute'], description: 'Only admins can send messages.', async run(ctx) {
  await ctx.sock.groupSettingUpdate(ctx.chat, 'announcement');
  return ctx.reply('🔒 Group closed. Only admins can send messages.');
} });

define({ ...BOT_ADMIN, name: 'open', aliases: ['unmute'], description: 'Everyone can send messages.', async run(ctx) {
  await ctx.sock.groupSettingUpdate(ctx.chat, 'not_announcement');
  return ctx.reply('🔓 Group opened. Everyone can send messages.');
} });

define({ ...BOT_ADMIN, name: 'lock', description: 'Only admins can edit group info.', async run(ctx) {
  await ctx.sock.groupSettingUpdate(ctx.chat, 'locked');
  return ctx.reply('🔐 Only admins can edit group info now.');
} });

define({ ...BOT_ADMIN, name: 'unlock', description: 'Everyone can edit group info.', async run(ctx) {
  await ctx.sock.groupSettingUpdate(ctx.chat, 'unlocked');
  return ctx.reply('🔓 Everyone can edit group info now.');
} });

define({ ...BOT_ADMIN, name: 'setname', aliases: ['setsubject'], usage: '<name>', description: 'Renames the group.', async run(ctx) {
  if (!ctx.text) fail('give the new group name.');
  await ctx.sock.groupUpdateSubject(ctx.chat, ctx.text.slice(0, 100));
  return ctx.reply('✅ Group name updated.');
} });

define({ ...BOT_ADMIN, name: 'setdesc', usage: '<text>', description: 'Changes the group description.', async run(ctx) {
  await ctx.sock.groupUpdateDescription(ctx.chat, ctx.text || ctx.quoted?.text || undefined);
  return ctx.reply('✅ Group description updated.');
} });

define({ ...BOT_ADMIN, name: 'setgpp', aliases: ['setgrouppic'], usage: '(reply to an image)', description: 'Sets the group picture from an image.', async run(ctx) {
  const media = await ctx.downloadMedia({ types: ['imageMessage'] });
  if (!media) fail('send or reply to an image.');
  await ctx.sock.updateProfilePicture(ctx.chat, media.buffer);
  return ctx.reply('🖼️ Group picture updated.');
} });

define({ ...G, name: 'grouppic', aliases: ['gpp'], description: 'Sends the group picture.', async run(ctx) {
  const url = await ctx.sock.profilePictureUrl(ctx.chat, 'image').catch(() => null);
  if (!url) fail('this group has no picture.');
  return ctx.reply({ image: { url }, caption: '🖼️ Group picture' });
} });

define({ ...BOT_ADMIN, name: 'disappear', aliases: ['ephemeral'], usage: 'off|24h|7d|90d', description: 'Sets disappearing messages.', async run(ctx) {
  const map = { off: 0, '24h': 86400, '1d': 86400, '7d': 604800, '90d': 7776000 };
  const seconds = map[(ctx.args[0] || '').toLowerCase()];
  if (seconds === undefined) fail('choose off, 24h, 7d or 90d.');
  await ctx.sock.groupToggleEphemeral(ctx.chat, seconds);
  return ctx.reply(seconds ? `⏳ Disappearing messages: *${ctx.args[0]}*` : '⏳ Disappearing messages turned off.');
} });

define({ ...ADMIN, name: 'delete', aliases: ['del'], usage: '(reply to a message)', description: 'Deletes the replied message.', async run(ctx) {
  if (!ctx.quoted) fail('reply to the message you want deleted.');
  if (!ctx.quoted.key.fromMe && !(await ctx.isBotAdmin())) fail('I need to be an admin to delete other people’s messages.');
  await ctx.sock.sendMessage(ctx.chat, { delete: ctx.quoted.key });
} });

define({ ...ADMIN, name: 'pin', usage: '[24h|7d|30d] (reply)', description: 'Pins the replied message.', async run(ctx) {
  if (!ctx.quoted) fail('reply to the message you want pinned.');
  const time = { '24h': 86400, '7d': 604800, '30d': 2592000 }[ctx.args[0]] || 86400;
  await ctx.sock.sendMessage(ctx.chat, { pin: ctx.quoted.key, type: 1, time });
  return ctx.react('📌');
} });

define({ ...ADMIN, name: 'unpin', usage: '(reply)', description: 'Unpins the replied message.', async run(ctx) {
  if (!ctx.quoted) fail('reply to the pinned message.');
  await ctx.sock.sendMessage(ctx.chat, { pin: ctx.quoted.key, type: 2 });
  return ctx.react('✅');
} });

define({ ...G, name: 'poll', usage: 'Question | option 1 | option 2 …', description: 'Creates a poll.', async run(ctx) {
  const [name, ...values] = ctx.text.split('|').map((s) => s.trim()).filter(Boolean);
  if (!name || values.length < 2) fail(`use ${ctx.prefix}poll Question | Option 1 | Option 2`);
  return ctx.send({ poll: { name, values: values.slice(0, 12), selectableCount: 1 } });
} });

define({ ...BOT_ADMIN, name: 'requests', description: 'Lists people waiting to join.', async run(ctx) {
  const list = await ctx.sock.groupRequestParticipantsList(ctx.chat);
  if (!list?.length) return ctx.reply('📭 No pending join requests.');
  const ids = list.map((r) => r.jid);
  return ctx.reply(`📨 *${ids.length} pending*\n${ids.map((j) => `• ${mention(j)}`).join('\n')}\n\nUse ${ctx.prefix}approve all or ${ctx.prefix}reject all`, { mentions: ids });
} });

for (const [name, action, emoji, done] of [['approve', 'approve', '✅', 'Approved'], ['reject', 'reject', '🚫', 'Rejected']]) {
  define({ ...BOT_ADMIN, name, usage: 'all|@user', description: `${name[0].toUpperCase()}${name.slice(1)}s join requests.`, async run(ctx) {
    let ids = ctx.targets();
    if (ctx.args[0] === 'all' || !ids.length) ids = (await ctx.sock.groupRequestParticipantsList(ctx.chat)).map((r) => r.jid);
    if (!ids.length) return ctx.reply('📭 No pending join requests.');
    await ctx.sock.groupRequestParticipantsUpdate(ctx.chat, ids, action);
    return ctx.reply(`${emoji} ${done} ${ids.length} request(s).`);
  } });
}

// Warnings: three strikes and the member is removed
const WARN_LIMIT = 3;
define({ ...ADMIN, name: 'warn', usage: '@user [reason]', description: `Warns a member. ${WARN_LIMIT} warnings = kick.`, async run(ctx) {
  const [first] = await needTargets(ctx, 'warn');
  const { allowed: [target] } = await checkTargets(ctx, [first], 'warn');
  const s = groupSettings(ctx.chat);
  const key = userOf(target);
  s.warns[key] = (s.warns[key] || 0) + 1;
  saveGroups();
  const reason = ctx.args.filter((a) => !a.startsWith('@')).join(' ') || 'no reason given';
  if (s.warns[key] >= WARN_LIMIT) {
    s.warns[key] = 0;
    saveGroups();
    await ctx.reply(`🚨 ${mention(target)} reached ${WARN_LIMIT} warnings and is removed.`, { mentions: [target] });
    if (await ctx.isBotAdmin()) await ctx.sock.groupParticipantsUpdate(ctx.chat, [target], 'remove');
    return;
  }
  return ctx.reply(`⚠️ ${mention(target)} warned (${s.warns[key]}/${WARN_LIMIT})\n📝 ${reason}`, { mentions: [target] });
} });

define({ ...ADMIN, name: 'unwarn', aliases: ['resetwarn'], usage: '@user', description: 'Clears a member’s warnings.', async run(ctx) {
  const [target] = await needTargets(ctx, 'clear warnings for');
  delete groupSettings(ctx.chat).warns[userOf(target)];
  saveGroups();
  return ctx.reply(`✅ Warnings cleared for ${mention(target)}`, { mentions: [target] });
} });

define({ ...G, name: 'warnings', aliases: ['warns'], usage: '[@user]', description: 'Shows warnings.', async run(ctx) {
  const warns = groupSettings(ctx.chat).warns;
  const target = ctx.targets()[0];
  if (target) return ctx.reply(`⚠️ ${mention(target)} has ${warns[userOf(target)] || 0}/${WARN_LIMIT} warnings.`, { mentions: [target] });
  const entries = Object.entries(warns).filter(([, n]) => n > 0);
  if (!entries.length) return ctx.reply('✅ Nobody has warnings.');
  return ctx.reply(`⚠️ *Warnings*\n${entries.map(([u, n]) => `• @${u}: ${n}/${WARN_LIMIT}`).join('\n')}`);
} });

toggle('antilink', 'antilink', '🔗 Anti-link', 'Deletes WhatsApp group links from non-admins.', { botAdmin: true });
toggle('antidelete', 'antidelete', '🗑️ Anti-delete', 'Re-posts deleted messages and shows edits.');
toggle('welcome', 'welcome', '👋 Welcome messages', 'Greets new members.');
toggle('goodbye', 'goodbye', '👋 Goodbye messages', 'Says goodbye when members leave.');
toggle('botmute', 'muted', '🤫 Bot mute', 'When on, only admins can use the bot here.');

define({ ...ADMIN, name: 'setwelcome', usage: '<text with {user} {group} {count}>', description: 'Sets the welcome text.', async run(ctx) {
  if (!ctx.text) fail('write the welcome text. You can use {user}, {group}, {count} and {desc}.');
  updateGroup(ctx.chat, { welcomeText: ctx.text, welcome: true });
  return ctx.reply('✅ Welcome message saved and turned on.');
} });

define({ ...ADMIN, name: 'setgoodbye', usage: '<text with {user} {group}>', description: 'Sets the goodbye text.', async run(ctx) {
  if (!ctx.text) fail('write the goodbye text. You can use {user} and {group}.');
  updateGroup(ctx.chat, { goodbyeText: ctx.text, goodbye: true });
  return ctx.reply('✅ Goodbye message saved and turned on.');
} });

for (const kind of ['welcome', 'goodbye']) {
  define({ ...ADMIN, name: `test${kind}`, description: `Previews the ${kind} card for you.`, async run(ctx) {
    await ctx.react('🖼️');
    const meta = await ctx.groupMetadata();
    const getGroupMetadata = async () => meta;
    await greet(ctx.sock, { groupJid: ctx.chat, userJid: ctx.sender, kind, logger: ctx.logger, getGroupMetadata });
  } });
}

// Anti-link: removes WhatsApp invite links posted by non-admins
const LINK = /chat\.whatsapp\.com\/[A-Za-z0-9]{10,}|whatsapp\.com\/channel\//i;
onMessage(async (ctx) => {
  if (!ctx.isGroup || ctx.fromMe || !LINK.test(ctx.body)) return false;
  if (!groupSettings(ctx.chat).antilink || ctx.isOwner || (await ctx.isAdmin())) return false;
  if (!(await ctx.isBotAdmin())) return false;
  // Coreframe users are left alone by other people's bots
  if (isCoreframeUser(await numberOf(ctx, ctx.senderPn || ctx.sender))) return false;
  await ctx.sock.sendMessage(ctx.chat, { delete: ctx.msg.key });
  await ctx.send({ text: `🔗 ${mention(ctx.sender)}, group links are not allowed here.`, mentions: [ctx.sender] });
  return true;
});
