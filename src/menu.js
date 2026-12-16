import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { categories, commands, commandsIn, visibleCommandCount } from './commands/registry.js';
import { botSettings } from './settings.js';
import { formatDuration } from './lib/utils.js';
import { mediaCache } from './lib/media-cache.js';

const startedAt = Date.now();
export const uptime = () => formatDuration(Date.now() - startedAt);

const BUTTON = 'cf:';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
let bannerVersion;
/**
 * The menu banner, or null when there is none. A local file is returned as { url: path } so
 * Baileys uploads it once and reuses the upload; a changed file clears that upload cache.
 */
export function menuImage() {
  const source = config.menuImage;
  if (!source || source.toLowerCase() === 'none') return null;
  if (/^https?:\/\//i.test(source)) return { url: source };
  const file = path.resolve(projectRoot, source);
  try {
    const { mtimeMs } = fs.statSync(file);
    const version = `${file}:${mtimeMs}`;
    if (bannerVersion && bannerVersion !== version) mediaCache.flushAll();
    bannerVersion = version;
    return { url: file };
  } catch {
    return null;
  }
}

function header(ctx) {
  const now = new Date();
  return [
    `╭━━━〔 *${config.botName.toUpperCase()}* 〕━━━⬣`,
    `┃ ◈ *User*     : ${ctx.pushName}`,
    `┃ ◈ *Prefix*   : ${ctx.prefix}`,
    `┃ ◈ *Mode*     : ${botSettings.mode}`,
    `┃ ◈ *Uptime*   : ${uptime()}`,
    `┃ ◈ *Commands* : ${visibleCommandCount()}`,
    `┃ ◈ *Date*     : ${now.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`,
    '╰━━━━━━━━━━━━━━━━━━━⬣',
  ].join('\n');
}

function categoryBlock(category, prefix, { withDescriptions = false } = {}) {
  const list = commandsIn(category.id).filter((c) => !c.hidden);
  if (!list.length) return '';
  const lines = list.map((c) => {
    const usage = c.usage ? ` ${c.usage}` : '';
    return withDescriptions
      ? `│ ⬡ *${prefix}${c.name}*${usage}\n│    _${c.description}_`
      : `│ ⬡ ${prefix}${c.name}`;
  });
  return [`╭─❒ 「 ${category.emoji} *${category.title.toUpperCase()}* 」`, ...lines, '╰──────────────❒'].join('\n');
}

export const findCategory = (name) => {
  const key = String(name || '').toLowerCase();
  return categories.find((c) => c.id === key || c.title.toLowerCase().startsWith(key));
};

/** Full ASCII menu for direct messages. */
export function fullMenuText(ctx) {
  const blocks = categories.map((c) => categoryBlock(c, ctx.prefix)).filter(Boolean);
  return [
    header(ctx),
    '',
    ...blocks.flatMap((b) => [b, '']),
    `> Type *${ctx.prefix}menu <category>* for details, e.g. *${ctx.prefix}menu group*`,
    `> Type *${ctx.prefix}help <command>* to learn one command.`,
  ].join('\n');
}

export function categoryText(ctx, category) {
  return [
    header(ctx),
    '',
    categoryBlock(category, ctx.prefix, { withDescriptions: true }),
    '',
    `> ${commandsIn(category.id).length} commands · *${ctx.prefix}menu* to go back`,
  ].join('\n');
}

export function commandHelp(prefix, command) {
  return [
    `╭─❒ 「 *${prefix}${command.name}* 」`,
    `│ ${command.description}`,
    `│`,
    `│ ⌨️ Usage : ${prefix}${command.name}${command.usage ? ` ${command.usage}` : ''}`,
    command.aliases?.length ? `│ 🔁 Also : ${command.aliases.map((a) => prefix + a).join(', ')}` : null,
    `│ 🗂️ Category : ${categories.find((c) => c.id === command.category)?.title}`,
    command.groupOnly ? '│ 👥 Groups only' : null,
    command.adminOnly ? '│ 🛡️ Admins only' : null,
    command.ownerOnly ? '│ 👑 Owner only' : null,
    '╰──────────────❒',
  ].filter((l) => l !== null).join('\n');
}

const menuCategories = () => categories.filter((c) => c.id !== 'owner').slice(0, 10);

/**
 * Group menu: a carousel with one swipeable card per category, each with the banner and an
 * "Open" button. Every carousel card must have a picture, so this needs a banner.
 */
export function carouselMenuMessage(ctx) {
  const image = menuImage();
  if (!image) return null;
  return {
    interactive: {
      body: `${header(ctx)}\n\n👉 Swipe the cards and tap *Open* on a category.`,
      footer: `${config.botName} · your WhatsApp, your rules`,
      carousel: {
        cards: menuCategories().map((c) => {
          const list = commandsIn(c.id);
          const shown = list.slice(0, 8).map((cmd) => `• ${ctx.prefix}${cmd.name}`).join('\n');
          const more = list.length > 8 ? `\n…and ${list.length - 8} more` : '';
          return {
            header: { image },
            body: `${c.emoji} *${c.title.toUpperCase()}*  (${list.length})\n\n${shown}${more}`,
            footer: config.botName,
            buttons: [{ type: 'quick_reply', id: `${BUTTON}menu ${c.id}`, text: `${c.emoji} Open ${c.title}` }],
          };
        }),
      },
    },
  };
}

/** One category as a carousel: its commands split over cards of 7, each with a back button. */
export function categoryCarouselMessage(ctx, category) {
  const image = menuImage();
  if (!image) return null;
  const list = commandsIn(category.id).filter((c) => !c.hidden);
  const pages = [];
  for (let i = 0; i < list.length && pages.length < 10; i += 7) pages.push(list.slice(i, i + 7));
  return {
    interactive: {
      body: `${category.emoji} *${category.title.toUpperCase()}* · ${list.length} commands\nSwipe for more 👉`,
      footer: config.botName,
      carousel: {
        cards: pages.map((page, index) => ({
          header: { image },
          body: [
            `${category.emoji} *${category.title}*  ${index + 1}/${pages.length}`,
            '',
            ...page.map((c) => `▸ *${ctx.prefix}${c.name}*${c.usage ? ` ${c.usage}` : ''}\n   _${c.description}_`),
          ].join('\n'),
          footer: config.botName,
          buttons: [{ type: 'quick_reply', id: `${BUTTON}menu`, text: '⬅️ All categories' }],
        })),
      },
    },
  };
}
