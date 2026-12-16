import crypto from 'node:crypto';
import { define } from './registry.js';
import { fail, getJson } from '../lib/http.js';
import { formatDuration, isUrl, mention, parseDuration, randomInt } from '../lib/utils.js';

const T = { category: 'tools' };

/** Safe calculator: numbers, + - * / % ^ ( ) and a few functions. No eval of arbitrary code. */
function calculate(expression) {
  const src = expression.replace(/×/g, '*').replace(/÷/g, '/').replace(/\s+/g, '').toLowerCase();
  if (!src || src.length > 200) fail('give a math expression, e.g. 12*(3+4)/2');
  let i = 0;
  const fns = { sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log10, ln: Math.log, abs: Math.abs, round: Math.round };
  const peek = () => src[i];
  const number = () => {
    const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/.exec(src.slice(i));
    if (!m) fail('that expression is not valid.');
    i += m[0].length;
    return Number(m[0]);
  };
  const primary = () => {
    if (peek() === '(') { i++; const v = expr(); if (src[i++] !== ')') fail('a bracket is missing.'); return v; }
    if (peek() === '-') { i++; return -primary(); }
    if (peek() === '+') { i++; return primary(); }
    const word = /^[a-z]+/.exec(src.slice(i))?.[0];
    if (word) {
      i += word.length;
      if (word === 'pi') return Math.PI;
      if (word === 'e') return Math.E;
      if (!fns[word]) fail(`unknown function ${word}.`);
      return fns[word](primary());
    }
    return number();
  };
  const power = () => { const base = primary(); if (peek() === '^') { i++; return base ** power(); } return base; };
  const term = () => {
    let v = power();
    while (['*', '/', '%'].includes(peek())) { const op = src[i++]; const r = power(); v = op === '*' ? v * r : op === '/' ? v / r : v % r; }
    return v;
  };
  const expr = () => {
    let v = term();
    while (['+', '-'].includes(peek())) { const op = src[i++]; const r = term(); v = op === '+' ? v + r : v - r; }
    return v;
  };
  const result = expr();
  if (i !== src.length) fail('that expression is not valid.');
  if (!Number.isFinite(result)) fail('the result is not a finite number.');
  return Math.round(result * 1e10) / 1e10;
}

define({ ...T, name: 'calc', aliases: ['math', 'calculate'], usage: '<expression>', description: 'Calculator: + - * / % ^ sqrt sin cos log pi.', run: (ctx) => ctx.reply(`🧮 ${ctx.text} = *${calculate(ctx.text)}*`) });

define({ ...T, name: 'password', aliases: ['pass', 'genpass'], usage: '[length]', description: 'Generates a strong random password.', run: (ctx) => {
  const length = Math.min(64, Math.max(8, Number(ctx.args[0]) || 16));
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_+=?';
  const pwd = Array.from(crypto.randomBytes(length), (b) => chars[b % chars.length]).join('');
  return ctx.reply(`🔐 \`${pwd}\``);
} });

define({ ...T, name: 'uuid', description: 'Generates a random UUID.', run: (ctx) => ctx.reply(`🆔 ${crypto.randomUUID()}`) });

define({ ...T, name: 'base64', aliases: ['b64'], usage: '<text>', description: 'Encodes text to Base64.', run: (ctx) => {
  const text = ctx.text || ctx.quoted?.text || fail('give the text to encode.');
  return ctx.reply(Buffer.from(text).toString('base64'));
} });

define({ ...T, name: 'unbase64', aliases: ['deb64'], usage: '<base64>', description: 'Decodes Base64 to text.', run: (ctx) => {
  const text = ctx.text || ctx.quoted?.text || fail('give the Base64 to decode.');
  return ctx.reply(Buffer.from(text, 'base64').toString('utf8'));
} });

define({ ...T, name: 'binary', usage: '<text>', description: 'Turns text into binary.', run: (ctx) => {
  const text = ctx.text || fail('give the text to convert.');
  return ctx.reply([...Buffer.from(text)].map((b) => b.toString(2).padStart(8, '0')).join(' '));
} });

define({ ...T, name: 'unbinary', usage: '<binary>', description: 'Turns binary back into text.', run: (ctx) => {
  const bits = (ctx.text || ctx.quoted?.text || '').match(/[01]{8}/g) || fail('give binary like 01101000 01101001');
  return ctx.reply(Buffer.from(bits.map((b) => parseInt(b, 2))).toString('utf8'));
} });

define({ ...T, name: 'hash', usage: '<md5|sha1|sha256> <text>', description: 'Hashes text.', run: (ctx) => {
  const [algo, ...rest] = ctx.args;
  if (!['md5', 'sha1', 'sha256', 'sha512'].includes(algo) || !rest.length) fail('use .hash sha256 your text');
  return ctx.reply(`🔑 ${algo}: \`${crypto.createHash(algo).update(rest.join(' ')).digest('hex')}\``);
} });

const MORSE = { a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.', '.': '.-.-.-', ',': '--..--', '?': '..--..', '!': '-.-.--' };
const UNMORSE = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));
define({ ...T, name: 'morse', usage: '<text or morse>', description: 'Converts text to Morse code and back.', run: (ctx) => {
  const text = ctx.text || ctx.quoted?.text || fail('give text or Morse code.');
  if (/^[.\-\s/]+$/.test(text)) return ctx.reply(text.split(' / ').map((w) => w.split(/\s+/).map((c) => UNMORSE[c] ?? '').join('')).join(' '));
  return ctx.reply(text.toLowerCase().split(' ').map((w) => [...w].map((c) => MORSE[c] ?? '').filter(Boolean).join(' ')).join(' / '));
} });

define({ ...T, name: 'roman', usage: '<number or numeral>', description: 'Converts numbers to Roman numerals and back.', run: (ctx) => {
  const input = (ctx.args[0] || '').toUpperCase();
  const table = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  if (/^\d+$/.test(input)) {
    let n = Number(input);
    if (n < 1 || n > 3999) fail('use a number from 1 to 3999.');
    let out = '';
    for (const [v, s] of table) while (n >= v) { out += s; n -= v; }
    return ctx.reply(`🏛️ ${input} = *${out}*`);
  }
  if (!/^[MDCLXVI]+$/.test(input)) fail('give a number or a Roman numeral.');
  let total = 0;
  let rest = input;
  for (const [v, s] of table) while (rest.startsWith(s)) { total += v; rest = rest.slice(s.length); }
  return ctx.reply(`🏛️ ${input} = *${total}*`);
} });

define({ ...T, name: 'time', usage: '[timezone, e.g. Africa/Lagos]', description: 'Shows the time anywhere.', run: (ctx) => {
  const zone = ctx.args[0] || 'Africa/Lagos';
  try {
    const time = new Date().toLocaleString('en-GB', { timeZone: zone, dateStyle: 'full', timeStyle: 'long' });
    return ctx.reply(`🕒 *${zone}*\n${time}`);
  } catch {
    fail('unknown time zone. Use names like Africa/Lagos, Europe/London, America/New_York.');
  }
} });

define({ ...T, name: 'date', description: 'Shows today’s date and the day of the year.', run: (ctx) => {
  const now = new Date();
  const day = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86_400_000);
  return ctx.reply(`📅 ${now.toLocaleDateString('en-GB', { dateStyle: 'full' })}\nDay ${day} of the year`);
} });

define({ ...T, name: 'remind', aliases: ['reminder', 'timer'], usage: '<10m|2h> <message>', description: 'Reminds you after a while (until the bot restarts).', run: async (ctx) => {
  const ms = parseDuration(ctx.args[0]);
  if (!ms || ms > 7 * 86_400_000) fail('use a time like 30s, 10m, 2h or 1d (up to 7 days), then your message.');
  const note = ctx.args.slice(1).join(' ') || 'Time is up!';
  setTimeout(() => {
    ctx.sock.sendMessage(ctx.chat, { text: `⏰ ${mention(ctx.sender)} reminder:\n${note}`, mentions: [ctx.sender] }).catch(() => {});
  }, ms).unref();
  return ctx.reply(`⏰ OK, I’ll remind you in ${formatDuration(ms)}.`);
} });

define({ ...T, name: 'count', aliases: ['wordcount'], usage: '<text>', description: 'Counts characters and words.', run: (ctx) => {
  const text = ctx.text || ctx.quoted?.text || fail('give or reply to some text.');
  return ctx.reply(`🔢 ${[...text].length} characters · ${text.trim().split(/\s+/).length} words · ${text.split('\n').length} lines`);
} });

define({ ...T, name: 'readmore', usage: '<shown> | <hidden>', description: 'Hides text behind “Read more”.', run: (ctx) => {
  const [shown, hidden] = ctx.text.split('|');
  if (!hidden) fail('use .readmore shown text | hidden text');
  return ctx.send(`${shown.trim()}${'‎'.repeat(4001)}${hidden.trim()}`);
} });

define({ ...T, name: 'random', aliases: ['rand'], usage: '[min] [max]', description: 'Random number (default 1 to 100).', run: (ctx) => {
  const min = Number(ctx.args[0] ?? 1);
  const max = Number(ctx.args[1] ?? 100);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) fail('use .random 1 100');
  return ctx.reply(`🎲 ${randomInt(Math.ceil(min), Math.floor(max))}`);
} });

define({ ...T, name: 'bmi', usage: '<weight kg> <height cm>', description: 'Calculates body mass index.', run: (ctx) => {
  const [kg, cm] = ctx.args.map(Number);
  if (!(kg > 0 && cm > 0)) fail('use .bmi 70 175');
  const bmi = kg / (cm / 100) ** 2;
  const label = bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Healthy' : bmi < 30 ? 'Overweight' : 'Obese';
  return ctx.reply(`⚖️ BMI *${bmi.toFixed(1)}* — ${label}`);
} });

define({ ...T, name: 'age', usage: '<YYYY-MM-DD>', description: 'Works out an age from a birth date.', run: (ctx) => {
  const birth = new Date(ctx.args[0]);
  if (Number.isNaN(birth.getTime()) || birth > new Date()) fail('use .age 2000-05-21');
  const now = new Date();
  let years = now.getFullYear() - birth.getFullYear();
  const next = new Date(now.getFullYear(), birth.getMonth(), birth.getDate());
  if (next > now) years -= 1;
  const upcoming = next > now ? next : new Date(now.getFullYear() + 1, birth.getMonth(), birth.getDate());
  return ctx.reply(`🎂 Age *${years}* · next birthday in ${Math.ceil((upcoming - now) / 86_400_000)} days`);
} });

define({ ...T, name: 'temp', usage: '<value><C|F|K>', description: 'Converts temperatures, e.g. .temp 30C', run: (ctx) => {
  const m = /^(-?\d+(?:\.\d+)?)\s*([cfk])$/i.exec(ctx.text.trim());
  if (!m) fail('use .temp 30C, .temp 86F or .temp 300K');
  const v = Number(m[1]);
  const c = { c: v, f: (v - 32) * (5 / 9), k: v - 273.15 }[m[2].toLowerCase()];
  return ctx.reply(`🌡️ ${c.toFixed(1)}°C · ${(c * 9 / 5 + 32).toFixed(1)}°F · ${(c + 273.15).toFixed(1)}K`);
} });

define({ ...T, name: 'color', aliases: ['colour'], usage: '<#hex>', description: 'Shows RGB and HSL for a color.', run: (ctx) => {
  const hex = (ctx.args[0] || '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) fail('use .color #ff8800');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [rn, gn, bn] = [r, g, b].map((x) => x / 255);
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn), l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = max === rn ? ((gn - bn) / d) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return ctx.reply(`🎨 #${hex.toUpperCase()}\nRGB(${r}, ${g}, ${b})\nHSL(${Math.round((h * 60 + 360) % 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`);
} });

define({ ...T, name: 'id', aliases: ['jid', 'chatid'], description: 'Shows this chat’s ID and yours.', run: (ctx) => ctx.reply(`💬 Chat: ${ctx.chat}\n👤 You: ${ctx.senderPn}`) });

define({ ...T, name: 'shorten', aliases: ['tinyurl', 'short'], usage: '<link>', description: 'Shortens a long link.', run: async (ctx) => {
  const url = ctx.args[0];
  if (!isUrl(url)) fail('send a link starting with http.');
  const data = await getJson(`https://is.gd/create.php?format=json&url=${encodeURIComponent(url)}`);
  if (!data?.shorturl) fail(data?.errormessage || 'could not shorten that link.');
  return ctx.reply(`🔗 ${data.shorturl}`);
} });
