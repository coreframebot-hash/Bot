import { delay } from 'baileys';
import { define } from './registry.js';
import { ban, cooldownsFor, floodStats, listBans, unban } from '../protection.js';
import { botSettings, saveBotSettings } from '../settings.js';
import { mention, userOf } from '../lib/utils.js';
import { fail } from '../lib/http.js';
import { checkTargets } from '../features/coreframe-users.js';

const OWNER = { category: 'owner', ownerOnly: true };

define({ ...OWNER, name: 'ban', usage: '@user [reason]', description: 'Stops someone from using the bot.', async run(ctx) {
  const wanted = ctx.targets();
  if (!wanted.length) fail('mention, reply to or type the number of the person to ban.');
  const { allowed: targets, note } = await checkTargets(ctx, wanted, 'ban');
  const reason = ctx.args.filter((a) => !a.startsWith('@') && !/^\+?\d{8,}$/.test(a)).join(' ') || 'Banned by owner';
  for (const jid of targets) ban(userOf(jid), reason);
  return ctx.reply(`${note ? `${note}\n` : ''}🚫 Banned ${targets.map(mention).join(', ')}\n📝 ${reason}`, { mentions: wanted });
} });

define({ ...OWNER, name: 'unban', usage: '@user', description: 'Lets a banned person use the bot again.', async run(ctx) {
  const targets = ctx.targets();
  if (!targets.length) fail('mention, reply to or type the number of the person to unban.');
  const lines = targets.map((jid) => `${unban(userOf(jid)) ? '✅' : 'ℹ️ not banned:'} ${mention(jid)}`);
  return ctx.reply(lines.join('\n'), { mentions: targets });
} });

define({ ...OWNER, name: 'banlist', aliases: ['bans'], description: 'Lists banned users.', async run(ctx) {
  const bans = listBans();
  if (!bans.length) return ctx.reply('✅ Nobody is banned.');
  return ctx.reply(`🚫 *Banned (${bans.length})*\n${bans.map((b) => `• +${b.user} — ${b.reason || 'spam'}`).join('\n')}`);
} });

define({ ...OWNER, name: 'floodstats', description: 'Shows anti-spam numbers.', async run(ctx) {
  const s = floodStats();
  return ctx.reply(
    [
      '╭─❒ 「 🛡️ *ANTI-SPAM* 」',
      `│ 👥 Users tracked : ${s.trackedUsers}`,
      `│ ⛔ Blocked now : ${s.blockedNow}`,
      `│ 🌐 Global load : ${s.globalInWindow}/${s.globalLimit} per 8s`,
      `│ 🚫 Banned : ${s.banned}`,
      '╰──────────────❒',
    ].join('\n'),
  );
} });

define({ category: 'main', name: 'cooldowns', aliases: ['cd'], description: 'Shows your active command cooldowns.', async run(ctx) {
  const list = cooldownsFor(ctx.senderKey);
  if (!list.length) return ctx.reply('✅ No cooldowns. You can use every command.');
  return ctx.reply(`⏳ *Cooldowns*\n${list.map((c) => `• ${ctx.prefix}${c.cmd}: ${(c.left / 1000).toFixed(1)}s`).join('\n')}`);
} });

define({ ...OWNER, name: 'mode', usage: 'public|private', description: 'Private mode: only the owner can use the bot.', async run(ctx) {
  const mode = (ctx.args[0] || '').toLowerCase();
  if (!['public', 'private', 'self'].includes(mode)) return ctx.reply(`🔐 Mode is *${botSettings.mode}*. Use ${ctx.prefix}mode public|private`);
  botSettings.mode = mode === 'self' ? 'private' : mode;
  saveBotSettings();
  return ctx.reply(`✅ Mode set to *${botSettings.mode}*.`);
} });

define({ ...OWNER, name: 'antideletedm', usage: 'on|off', description: 'Sends deleted private messages to your own chat.', async run(ctx) {
  const v = (ctx.args[0] || '').toLowerCase();
  if (!['on', 'off'].includes(v)) return ctx.reply(`🗑️ DM anti-delete is *${botSettings.antideleteDM ? 'ON' : 'OFF'}*.`);
  botSettings.antideleteDM = v === 'on';
  saveBotSettings();
  return ctx.reply(`✅ DM anti-delete *${v.toUpperCase()}*. Restored messages go to the bot’s own chat ("Message yourself").`);
} });

for (const action of ['block', 'unblock']) {
  define({ ...OWNER, name: action, usage: '@user', description: `${action === 'block' ? 'Blocks' : 'Unblocks'} a WhatsApp user.`, async run(ctx) {
    const wanted = ctx.isGroup ? ctx.targets() : ctx.targets().concat(ctx.targets().length ? [] : [ctx.chat]);
    if (!wanted.length) fail(`mention or type the number to ${action}.`);
    const { allowed: targets, note } = action === 'block' ? await checkTargets(ctx, wanted, 'block') : { allowed: wanted, note: '' };
    for (const jid of targets) await ctx.sock.updateBlockStatus(jid, action);
    return ctx.reply(`${note ? `${note}\n` : ''}✅ ${action}ed ${targets.map(mention).join(', ')}`, { mentions: wanted });
  } });
}

define({ ...OWNER, name: 'join', usage: '<invite link>', description: 'Joins a group from an invite link.', async run(ctx) {
  const code = /chat\.whatsapp\.com\/([A-Za-z0-9]+)/.exec(ctx.text)?.[1];
  if (!code) fail('send a valid chat.whatsapp.com link.');
  const jid = await ctx.sock.groupAcceptInvite(code);
  return ctx.reply(`✅ Joined ${jid}`);
} });

define({ ...OWNER, name: 'leave', groupOnly: true, description: 'Makes the bot leave this group.', async run(ctx) {
  await ctx.reply('👋 Goodbye everyone!');
  await ctx.sock.groupLeave(ctx.chat);
} });

define({ ...OWNER, name: 'listgroups', aliases: ['groups'], description: 'Lists groups the bot is in.', async run(ctx) {
  const groups = Object.values(await ctx.sock.groupFetchAllParticipating());
  if (!groups.length) return ctx.reply('The bot is not in any group.');
  return ctx.reply(`👥 *${groups.length} groups*\n${groups.map((g, i) => `${i + 1}. ${g.subject} (${g.participants.length})`).join('\n')}`);
} });

define({ ...OWNER, name: 'broadcast', aliases: ['bc'], usage: '<message>', description: 'Sends a message to every group (slowly, to avoid bans).', async run(ctx) {
  if (!ctx.text) fail('write the message to broadcast.');
  const groups = Object.keys(await ctx.sock.groupFetchAllParticipating());
  await ctx.reply(`📣 Sending to ${groups.length} groups, about one every 3 seconds…`);
  let sent = 0;
  for (const jid of groups) {
    try {
      await ctx.sock.sendMessage(jid, { text: `📣 *Broadcast*\n\n${ctx.text}` });
      sent += 1;
    } catch {}
    await delay(3000);
  }
  return ctx.reply(`✅ Broadcast sent to ${sent}/${groups.length} groups.`);
} });

define({ ...OWNER, name: 'setbio', usage: '<text>', description: 'Changes the bot’s About text.', async run(ctx) {
  if (!ctx.text) fail('write the new bio.');
  await ctx.sock.updateProfileStatus(ctx.text.slice(0, 139));
  return ctx.reply('✅ Bio updated.');
} });

define({ ...OWNER, name: 'setbotname', usage: '<name>', description: 'Changes the bot’s WhatsApp name.', async run(ctx) {
  if (!ctx.text) fail('write the new name.');
  await ctx.sock.updateProfileName(ctx.text.slice(0, 25));
  return ctx.reply('✅ Name updated.');
} });

define({ ...OWNER, name: 'setbotpp', usage: '(reply to an image)', description: 'Changes the bot’s profile picture.', async run(ctx) {
  const media = await ctx.downloadMedia({ types: ['imageMessage'] });
  if (!media) fail('send or reply to an image.');
  await ctx.sock.updateProfilePicture(ctx.sock.user.id, media.buffer);
  return ctx.reply('✅ Profile picture updated.');
} });

define({ ...OWNER, name: 'restart', description: 'Restarts the connection to WhatsApp.', async run(ctx) {
  await ctx.reply('♻️ Reconnecting…');
  ctx.sock.end(new Error('Restart requested by owner'));
} });

define({ ...OWNER, mainOnly: true, secret: true, name: 'payments', aliases: ['subs', 'revenue'], description: 'Website subscriptions and Flutterwave payments.', async run(ctx) {
  const { overview, accessConfig } = await import('../features/access.js');
  const o = overview();
  const money = (n) => `${accessConfig.currency === 'NGN' ? '₦' : `${accessConfig.currency} `}${n.toLocaleString()}`;
  const recent = o.payments.slice(0, 8).map((p) => `│ • ${p.email} · ${money(p.amount)} · ${new Date(p.recordedAt).toLocaleDateString('en-GB')}`);
  return ctx.reply([
    '╭─❒ 「 💳 *PAYMENTS* 」',
    `│ ✅ Active subscriptions : ${o.active.length}`,
    `│ ⌛ Expired : ${o.expired.length}`,
    `│ 💰 Total received : ${money(o.revenue)}`,
    `│ 🔒 Browsers locked out of referral : ${o.lockedDevices}`,
    recent.length ? '│' : null,
    recent.length ? '│ *Latest payments*' : null,
    ...recent,
    '╰──────────────❒',
  ].filter(Boolean).join('\n'));
} });

define({ ...OWNER, mainOnly: true, secret: true, name: 'resettries', description: 'Unlocks browsers that used up their 3 referral code tries.', async run(ctx) {
  const { resetReferralTries } = await import('../features/access.js');
  resetReferralTries();
  return ctx.reply('🔓 Referral tries cleared. Everyone gets 3 tries again.');
} });

define({ ...OWNER, mainOnly: true, secret: true, name: 'customers', aliases: ['bots', 'sessions'], description: 'Lists customer bots and whether they are online.', async run(ctx) {
  const { listCustomerBots } = await import('../sessions.js');
  const bots = listCustomerBots();
  if (!bots.length) return ctx.reply('🤖 No customer has linked a WhatsApp number yet.');
  const icon = { online: '🟢', connecting: '🟡', linking: '🟡', paused: '⏸️', stopped: '⚪', error: '🔴' };
  const lines = bots.map((b) => `│ ${icon[b.state] || '⚪'} ${b.number ? `+${b.number}` : '(not linked)'} · ${b.email} · ${b.state}${b.daysLeft !== null ? ` · ${b.daysLeft}d left` : ''}`);
  return ctx.reply(['╭─❒ 「 🤖 *CUSTOMER BOTS* 」', `│ Running: ${bots.filter((b) => b.state === 'online').length}/${bots.length}`, '│', ...lines, '╰──────────────❒'].join('\n'));
} });

define({ ...OWNER, mainOnly: true, secret: true, name: 'grant', aliases: ['activate'], usage: '<email> [days]', description: 'Activates or extends a customer by hand after you have seen their payment.', async run(ctx) {
  const { grantManually, emailLoginEnabled } = await import('../features/access.js');
  const email = ctx.args.find((a) => a.includes('@') && a.includes('.'));
  const days = Number(ctx.args.find((a) => /^\d{1,3}$/.test(a)) || 30);
  if (!email) fail('type the customer’s email, e.g. .grant ada@gmail.com 30');
  if (days < 1 || days > 366) fail('days must be from 1 to 366.');
  const { subscription, accountKey } = grantManually(email, days, `manual by owner`);
  const until = new Date(subscription.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const howToLogIn = emailLoginEnabled()
    ? 'They can now log in on the website with their email (a code is emailed to them).'
    : accountKey
      ? `Send them this account key. They use it with their email under "Paid but can't get in?":\n*${accountKey}*`
      : 'They can keep using the browser they are logged in on.';
  return ctx.reply(`✅ *${subscription.email}* is active until *${until}* (+${days} days).\n\n${howToLogIn}`);
} });

define({ ...OWNER, mainOnly: true, secret: true, name: 'hidden', aliases: ['admin'], description: 'Lists the secret business commands.', async run(ctx) {
  const { secretCommands } = await import('./registry.js');
  const lines = secretCommands()
    .filter((c) => c.name !== 'hidden')
    .map((c) => `│ ◈ *${ctx.usedPrefix}${c.name}*${c.usage ? ` ${c.usage}` : ''}\n│    ${c.description}`);
  return ctx.reply(['╭─❒ 「 🕶️ *SECRET COMMANDS* 」', '│ Only you can see these. Each one asks for the password.', '│', ...lines, '╰──────────────❒'].join('\n'));
} });
