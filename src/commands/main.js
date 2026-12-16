import os from 'node:os';
import { config } from '../config.js';
import { currentSession } from '../session-context.js';
import { define, commands, findCommand, visibleCommandCount } from './registry.js';
import { botSettings, saveBotSettings } from '../settings.js';
import { carouselMenuMessage, categoryCarouselMessage, categoryText, commandHelp, findCategory, fullMenuText, menuImage, uptime } from '../menu.js';
import { watchDelivery } from '../features/delivery.js';
import * as antiDelete from '../features/anti-delete.js';
import { fail } from '../lib/http.js';

function markFailed(chat) {
  botSettings.carouselRejected ??= {};
  botSettings.carouselRejected[chat] = new Date().toISOString();
  saveBotSettings();
}

/** Banner picture with the menu as its caption, or plain text. */
async function sendTextMenu(ctx, text) {
  const image = menuImage();
  if (image) {
    try {
      return await ctx.reply({ image, caption: text });
    } catch (error) {
      ctx.logger.warn({ err: error }, 'Menu banner failed; sending text');
    }
  }
  return ctx.reply(text);
}

/**
 * Groups get the carousel. WhatsApp can accept a message and reject it a moment later in the
 * server ack (error 405), so the send is watched: if WhatsApp rejects it, the text menu goes
 * out instead and the group is noted (see .menustyle), so the menu never silently disappears.
 */
async function sendMenu(ctx, carousel, text) {
  const wantsCarousel = ctx.isGroup && config.groupButtons && botSettings.menuStyle !== 'text';
  if (!wantsCarousel || !carousel) return sendTextMenu(ctx, text);
  let sent;
  try {
    sent = await ctx.reply(carousel);
  } catch (error) {
    ctx.logger.warn({ err: error }, 'Carousel could not be sent; sending the text menu');
    markFailed(ctx.chat);
    return sendTextMenu(ctx, text);
  }
  watchDelivery(sent?.key?.id, {
    onFail: (code) => {
      ctx.logger.warn({ code }, 'WhatsApp rejected the carousel; sending the text menu');
      markFailed(ctx.chat);
      return sendTextMenu(ctx, text);
    },
    onOk: () => {
      if (botSettings.carouselRejected?.[ctx.chat]) {
        delete botSettings.carouselRejected[ctx.chat];
        saveBotSettings();
      }
    },
  });
  return sent;
}

define({
  name: 'menu',
  aliases: ['list', 'commands', 'cmds'],
  category: 'main',
  usage: '[category]',
  description: 'Shows every command. Buttons in groups, a text menu in chats.',
  async run(ctx) {
    if (ctx.args[0]) {
      const category = findCategory(ctx.args[0]);
      if (!category) return ctx.reply(`No category called "${ctx.args[0]}". Try *${ctx.prefix}menu*.`);
      return sendMenu(ctx, categoryCarouselMessage(ctx, category), categoryText(ctx, category));
    }
    return sendMenu(ctx, carouselMenuMessage(ctx), fullMenuText(ctx));
  },
});

define({
  name: 'help',
  aliases: ['h'],
  category: 'main',
  usage: '[command]',
  description: 'Explains one command, or shows the menu.',
  async run(ctx) {
    if (!ctx.args[0]) return ctx.reply(fullMenuText(ctx));
    const command = findCommand(ctx.args[0].replace(ctx.prefix, '').toLowerCase());
    if (!command || command.secret) return ctx.reply(`I don't know *${ctx.args[0]}*. Send *${ctx.prefix}menu* to see everything.`);
    return ctx.reply(commandHelp(ctx.prefix, command));
  },
});

define({
  name: 'ping',
  aliases: ['p', 'speed'],
  category: 'main',
  description: 'Checks that the bot is online and how fast it answers.',
  async run(ctx) {
    const started = Date.now();
    await ctx.react('🏓');
    const ms = Date.now() - started;
    const quality = ms < 300 ? '🟢 Excellent' : ms < 800 ? '🟡 Good' : '🔴 Slow';
    return ctx.card([
      '╭─❒ 「 🏓 *PONG!* 」',
      `│ ⚡ Speed : ${ms} ms`,
      `│ 📶 Status : ${quality}`,
      `│ ⏱️ Uptime : ${uptime()}`,
      '╰──────────────❒',
    ].join('\n'));
  },
});

define({
  name: 'alive',
  aliases: ['bot'],
  category: 'main',
  description: 'Shows that the bot is alive, with uptime.',
  run: (ctx) => ctx.card([
    `╭━━〔 *${config.botName.toUpperCase()} IS ALIVE* 〕━━⬣`,
    `┃ 👋 Hello *${ctx.pushName}*!`,
    `┃ ⏱️ Uptime : ${uptime()}`,
    `┃ 🧩 Commands : ${visibleCommandCount()}`,
    `┃ 🔐 Mode : ${botSettings.mode}`,
    `┃ 🔣 Prefix : ${ctx.prefix}`,
    '╰━━━━━━━━━━━━━━━━⬣',
    '',
    `> Send *${ctx.prefix}menu* to see everything I can do.`,
  ].join('\n')),
});

define({
  name: 'about',
  category: 'main',
  description: 'Describes the bot.',
  run: (ctx) =>
    ctx.card(
      [
        `╭━━〔 *${config.botName.toUpperCase()}* 〕━━⬣`,
        '┃ Your WhatsApp, your rules.',
        '┃',
        `┃ A command-first WhatsApp bot with ${visibleCommandCount()} commands:`,
        '┃ group tools, AI, downloads, games,',
        '┃ anti-spam and anti-delete.',
        '┃ Built with Node.js and Baileys.',
        '╰━━━━━━━━━━━━━━━━⬣',
      ].join('\n'),
    ),
});

define({
  name: 'uptime',
  aliases: ['runtime'],
  category: 'main',
  description: 'How long the bot has been running.',
  run: (ctx) => ctx.card(`⏱️ *${config.botName}* has been running for *${uptime()}*`),
});

define({
  name: 'owner',
  aliases: ['creator'],
  category: 'main',
  description: 'Sends the owner’s contact card.',
  async run(ctx) {
    const number = currentSession().ownerNumbers[0] || config.ownerNumbers[0];
    const vcard = `BEGIN:VCARD\nVERSION:3.0\nFN:${config.botName} Owner\nTEL;type=CELL;waid=${number}:+${number}\nEND:VCARD`;
    return ctx.reply({ contacts: { displayName: `${config.botName} Owner`, contacts: [{ vcard }] } });
  },
});

define({
  name: 'stats',
  aliases: ['botinfo', 'status'],
  category: 'main',
  description: 'Shows bot and server statistics.',
  async run(ctx) {
    const mem = process.memoryUsage();
    return ctx.card(
      [
        '╭─❒ 「 📊 *STATS* 」',
        `│ ⏱️ Uptime : ${uptime()}`,
        `│ 🧩 Commands : ${visibleCommandCount()}`,
        `│ 🔐 Mode : ${botSettings.mode}`,
        `│ 🗑️ Anti-delete memory : ${antiDelete.stats().remembered} msgs`,
        `│ 💾 RAM : ${(mem.rss / 1024 / 1024).toFixed(1)} MB`,
        `│ 🖥️ Host : ${os.platform()} · ${os.cpus().length} CPU`,
        `│ 🟢 Node : ${process.version}`,
        '╰──────────────❒',
      ].join('\n'),
    );
  },
});

define({
  name: 'setprefix',
  category: 'main',
  usage: '<prefix>',
  description: 'Sets your own command prefix (1 to 3 symbols).',
  async run(ctx) {
    const next = ctx.args[0];
    if (!next || next.length > 3 || /\s/.test(next)) return ctx.reply(`Usage: ${ctx.prefix}setprefix <1 to 3 characters>, e.g. ${ctx.prefix}setprefix !`);
    botSettings.prefixes[ctx.senderKey] = next;
    saveBotSettings();
    return ctx.reply(`✅ Your prefix is now *${next}*. The default *${config.prefix}* still works too.`);
  },
});

define({
  name: 'myprefix',
  category: 'main',
  description: 'Shows your current prefix.',
  run: (ctx) => ctx.reply(`🔣 Your prefix is *${ctx.prefix}*`),
});

define({
  name: 'resetprefix',
  category: 'main',
  description: 'Goes back to the default prefix.',
  async run(ctx) {
    delete botSettings.prefixes[ctx.senderKey];
    saveBotSettings();
    return ctx.reply(`✅ Prefix reset to *${config.prefix}*`);
  },
});

define({
  name: 'menustyle',
  category: 'owner',
  ownerOnly: true,
  usage: 'carousel|text',
  description: 'Group menu style: carousel (default) or plain text.',
  async run(ctx) {
    const choice = (ctx.args[0] || '').toLowerCase();
    const rejected = botSettings.carouselRejected?.[ctx.chat];
    if (!choice) {
      return ctx.reply(`🎛️ Group menu style: *${botSettings.menuStyle === 'text' ? 'text' : 'carousel'}*\n${rejected ? `⚠️ WhatsApp rejected the carousel in this group (last time ${new Date(rejected).toLocaleString('en-GB')}), so the text menu was sent instead.` : '✅ The carousel has not been rejected here.'}\n\nUse ${ctx.prefix}menustyle carousel|text`);
    }
    if (!['carousel', 'text'].includes(choice)) fail('choose carousel or text.');
    botSettings.menuStyle = choice;
    saveBotSettings();
    return ctx.reply(`✅ Group menu style: *${choice}*`);
  },
});
