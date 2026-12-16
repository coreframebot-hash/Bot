import { define } from './registry.js';
import { fail } from '../lib/http.js';

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';

/** Builds a font from the Unicode code points of its 'A', 'a' and '0'. */
function mathFont(upperStart, lowerStart, digitStart, exceptions = {}) {
  const map = {};
  [...UPPER].forEach((c, i) => (map[c] = String.fromCodePoint(upperStart + i)));
  [...LOWER].forEach((c, i) => (map[c] = String.fromCodePoint(lowerStart + i)));
  if (digitStart) [...DIGITS].forEach((c, i) => (map[c] = String.fromCodePoint(digitStart + i)));
  return { ...map, ...exceptions };
}

const fromLists = (upper, lower, digits = '') => {
  const map = {};
  [...upper].forEach((c, i) => (map[UPPER[i]] = c));
  [...lower].forEach((c, i) => (map[LOWER[i]] = c));
  [...digits].forEach((c, i) => (map[DIGITS[i]] = c));
  return map;
};

const fonts = {
  bold: ['Bold serif letters', mathFont(0x1d400, 0x1d41a, 0x1d7ce)],
  italic: ['Italic letters', mathFont(0x1d434, 0x1d44e, 0, { h: 'ℎ' })],
  bolditalic: ['Bold italic letters', mathFont(0x1d468, 0x1d482)],
  mono: ['Monospace letters', mathFont(0x1d670, 0x1d68a, 0x1d7f6)],
  script: ['Handwriting style', mathFont(0x1d4d0, 0x1d4ea)],
  fraktur: ['Gothic letters', mathFont(0x1d56c, 0x1d586)],
  double: ['Double-struck letters', mathFont(0x1d538, 0x1d552, 0x1d7d8, { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' })],
  sans: ['Bold sans letters', mathFont(0x1d5d4, 0x1d5ee, 0x1d7ec)],
  bubble: ['Letters in circles', fromLists('ⒶⒷⒸⒹⒺⒻⒼⒽⒾⒿⓀⓁⓂⓃⓄⓅⓆⓇⓈⓉⓊⓋⓌⓍⓎⓏ', 'ⓐⓑⓒⓓⓔⓕⓖⓗⓘⓙⓚⓛⓜⓝⓞⓟⓠⓡⓢⓣⓤⓥⓦⓧⓨⓩ', '⓪①②③④⑤⑥⑦⑧⑨')],
  square: ['Letters in squares', fromLists('🄰🄱🄲🄳🄴🄵🄶🄷🄸🄹🄺🄻🄼🄽🄾🄿🅀🅁🅂🅃🅄🅅🅆🅇🅈🅉', '🄰🄱🄲🄳🄴🄵🄶🄷🄸🄹🄺🄻🄼🄽🄾🄿🅀🅁🅂🅃🅄🅅🅆🅇🅈🅉')],
  smallcaps: ['sᴍᴀʟʟ ᴄᴀᴘs', fromLists(UPPER, 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ')],
  fullwidth: ['Ｗｉｄｅ ｖａｐｏｒ ｔｅｘｔ', fromLists('ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺ', 'ａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ', '０１２３４５６７８９')],
};

const applyFont = (map, text) => [...text].map((c) => map[c] ?? c).join('');
const input = (ctx) => ctx.text || ctx.quoted?.text || fail('give or reply to some text.');

for (const [name, [description, map]] of Object.entries(fonts)) {
  define({ name, category: 'text', usage: '<text>', description, run: (ctx) => ctx.reply(applyFont(map, input(ctx))) });
}

define({ name: 'fancy', aliases: ['fonts'], category: 'text', usage: '<text>', description: 'Shows your text in every font.', run: (ctx) => {
  const text = input(ctx).slice(0, 100);
  return ctx.reply(Object.entries(fonts).map(([name, [, map]], i) => `${i + 1}. _${name}_\n${applyFont(map, text)}`).join('\n\n'));
} });

const FLIP = Object.fromEntries([...'abcdefghijklmnopqrstuvwxyz'].map((c, i) => [c, 'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz'[i]]));
Object.assign(FLIP, { '?': '¿', '!': '¡', '.': '˙', ',': "'", "'": ',', '(': ')', ')': '(' });

const simple = [
  ['upsidedown', ['flipt'], 'Turns text upside down.', (t) => [...t.toLowerCase()].reverse().map((c) => FLIP[c] ?? c).join('')],
  ['reverse', [], 'Writes text backwards.', (t) => [...t].reverse().join('')],
  ['upper', ['uppercase'], 'MAKES TEXT UPPERCASE.', (t) => t.toUpperCase()],
  ['lower', ['lowercase'], 'makes text lowercase.', (t) => t.toLowerCase()],
  ['title', ['capitalize'], 'Capitalizes Every Word.', (t) => t.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase())],
  ['mock', ['spongebob'], 'mAkEs TeXt LiKe ThIs.', (t) => [...t].map((c, i) => (i % 2 ? c.toUpperCase() : c.toLowerCase())).join('')],
  ['clap', [], 'Puts 👏 between 👏 words.', (t) => t.trim().split(/\s+/).join(' 👏 ')],
  ['strike', ['strikethrough'], 'S̶t̶r̶i̶k̶e̶s̶ text through.', (t) => [...t].map((c) => `${c}̶`).join('')],
  ['underline', [], 'U̲n̲d̲e̲r̲l̲i̲n̲e̲s̲ text.', (t) => [...t].map((c) => `${c}̲`).join('')],
  ['spoiler', [], 'Hides text inside a ||spoiler|| block.', (t) => `🙈 Spoiler:\n${'‎'.repeat(4001)}${t}`],
  ['emojify', [], 'Spells text with 🅰️ emoji letters.', (t) => [...t.toLowerCase()].map((c) => (/[a-z]/.test(c) ? String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 97) + '​' : c === ' ' ? '   ' : c)).join('')],
];

for (const [name, aliases, description, fn] of simple) {
  define({ name, aliases, category: 'text', usage: '<text>', description, run: (ctx) => ctx.reply(fn(input(ctx))) });
}
