import { define, onMessage } from './registry.js';
import { fail } from '../lib/http.js';
import { findItem, findList, findText, findUrl, formatItem, linksOf, omega, proxied } from '../lib/omegatech.js';
import { botSettings, groupSettings, saveBotSettings, updateGroup } from '../settings.js';
import { sameUser } from '../lib/utils.js';

const AI = { category: 'ai' };
const box = (title, body) => [`╭─❒ 「 ${title} 」`, body, '╰──────────────❒'].join('\n');

/**
 * Sends a media link. If WhatsApp can't fetch it directly, retries through the Omegatech media
 * proxy, and finally sends the link as text so the user still gets it.
 */
export async function sendMediaUrl(ctx, kind, url, extra = {}) {
  for (const source of [url, proxied(url)]) {
    try {
      return await ctx.reply({ [kind]: { url: source }, ...extra });
    } catch (error) {
      ctx.logger.warn({ err: error }, `Sending ${kind} failed for ${source}`);
    }
  }
  return ctx.reply(`${extra.caption ? `${extra.caption}\n\n` : ''}🔗 ${url}`);
}

async function askAi(question, userKey) {
  const { json } = await omega('chatbot', question, { user: userKey, id: userKey });
  return findText(json) || fail('the AI gave an empty answer. Try asking differently.');
}

define({ ...AI, name: 'ai', aliases: ['ask', 'gpt', 'chat'], usage: '<question>', description: 'Ask the AI anything.', async run(ctx) {
  const question = ctx.text || ctx.quoted?.text || fail('ask a question, e.g. .ai explain black holes simply');
  await ctx.react('🤖');
  const answer = await askAi(ctx.quoted?.text && ctx.text ? `${ctx.text}\n\n"${ctx.quoted.text}"` : question, ctx.senderKey);
  return ctx.reply(answer.slice(0, 6000));
} });

define({ ...AI, name: 'chatbot', usage: 'on|off', description: 'Auto-replies with AI. In groups it answers when tagged or replied to.', async run(ctx) {
  const value = (ctx.args[0] || '').toLowerCase();
  const current = ctx.isGroup ? groupSettings(ctx.chat).chatbot : Boolean(botSettings.chatbotChats?.[ctx.chat]);
  if (!['on', 'off'].includes(value)) return ctx.reply(`🤖 Chatbot is *${current ? 'ON' : 'OFF'}* here. Use ${ctx.prefix}chatbot on|off`);
  if (ctx.isGroup) {
    if (!ctx.isOwner && !(await ctx.isAdmin())) fail('only group admins can change this.');
    updateGroup(ctx.chat, { chatbot: value === 'on' });
  } else {
    botSettings.chatbotChats ??= {};
    botSettings.chatbotChats[ctx.chat] = value === 'on';
    saveBotSettings();
  }
  return ctx.reply(value === 'on'
    ? `🤖 Chatbot *ON*. ${ctx.isGroup ? 'Tag me or reply to my message to chat.' : 'Just message me normally.'}`
    : '🤖 Chatbot *OFF*.');
} });

// Chatbot replies to normal messages (commands are handled elsewhere)
onMessage(async (ctx) => {
  if (ctx.fromMe || !ctx.body || ctx.body.startsWith(ctx.prefix)) return false;
  const me = ctx.sock.user;
  if (ctx.isGroup) {
    if (!groupSettings(ctx.chat).chatbot) return false;
    const tagged = ctx.mentions.some((j) => sameUser(j, me.id) || sameUser(j, me.lid));
    const repliedToBot = ctx.quoted?.key.fromMe;
    if (!tagged && !repliedToBot) return false;
  } else if (!botSettings.chatbotChats?.[ctx.chat]) {
    return false;
  }
  try {
    await ctx.sock.sendPresenceUpdate('composing', ctx.chat);
    const answer = await askAi(ctx.body.replace(/@\d+/g, '').trim(), ctx.senderKey);
    await ctx.reply(answer.slice(0, 6000));
  } catch (error) {
    ctx.logger.warn({ err: error }, 'Chatbot reply failed');
  }
  return true;
});

define({ ...AI, name: 'imagine', aliases: ['img', 'flux', 'draw', 'genimage'], usage: '<prompt>', description: 'Creates an image from your description.', async run(ctx) {
  const prompt = ctx.text || fail('describe the image, e.g. .imagine a lion wearing sunglasses, digital art');
  await ctx.react('🎨');
  const result = await omega('image', prompt, {}, { timeout: 120_000 });
  const caption = `🎨 *${prompt.slice(0, 200)}*`;
  if (result.buffer && result.mimetype.startsWith('image/')) return ctx.reply({ image: result.buffer, caption });
  const url = findUrl(result.json, ['image', 'url', 'result', 'output', 'images', 'data']);
  if (!url) fail('no image came back. Try another prompt.');
  return sendMediaUrl(ctx, 'image', url, { caption });
} });

define({ ...AI, name: 'movie', aliases: ['movies', 'series', 'film'], usage: '<title>', description: 'Finds movies and series with stream links.', async run(ctx) {
  const title = ctx.text || fail('give a movie or series title.');
  await ctx.react('🎬');
  const { json } = await omega('movie', title);
  const list = findList(json).slice(0, 8);
  const single = list.length ? null : findItem(json);
  if (!list.length && !single) fail('no movies found for that title.');
  const items = list.length ? list : [single];
  const text = box(`🎬 *${title.toUpperCase()}*`, items.map(formatItem).join('\n│\n'));
  const extraLinks = single ? linksOf(single).map((l) => `▸ ${l.label}: ${l.url}`).join('\n') : '';
  const poster = findUrl(items[0], ['poster', 'image', 'thumbnail', 'cover', 'img']);
  const caption = `${text}${extraLinks ? `\n\n${extraLinks}` : ''}`;
  return poster ? sendMediaUrl(ctx, 'image', poster, { caption }) : ctx.reply(caption);
} });

define({ ...AI, name: 'animedl', aliases: ['animestream', 'watchanime'], usage: '<anime title>', description: 'Anime search with download and stream links.', async run(ctx) {
  const title = ctx.text || fail('give an anime title.');
  await ctx.react('🎌');
  const { json } = await omega('animeDl', title);
  const list = findList(json).slice(0, 8);
  const single = findItem(json);
  if (!list.length && !single) fail('no anime found for that title.');
  const items = list.length ? list : [single];
  const lines = items.map((item, i) => {
    const links = linksOf(item).filter((l) => !/image|poster|thumb|cover/i.test(l.label)).slice(0, 4);
    return `${formatItem(item, i)}${links.length ? `\n${links.map((l) => `│    ▸ ${l.label}: ${l.url}`).join('\n')}` : ''}`;
  });
  const cover = findUrl(items[0], ['image', 'poster', 'thumbnail', 'cover', 'img']);
  const caption = box(`🎌 *${title.toUpperCase()}*`, lines.join('\n│\n'));
  return cover ? sendMediaUrl(ctx, 'image', cover, { caption }) : ctx.reply(caption);
} });

// Music and video through /download/play
async function play(ctx, kind) {
  const query = ctx.text || fail(`give a song or video name, e.g. ${ctx.prefix}${ctx.command} calm down rema`);
  await ctx.react('🎧');
  const { json, buffer, mimetype } = await omega('play', query, { type: kind === 'audio' ? 'audio' : 'video' }, { timeout: 120_000 });
  if (buffer) {
    return ctx.reply(kind === 'audio' ? { audio: buffer, mimetype: mimetype || 'audio/mpeg' } : { video: buffer, caption: `🎬 ${query}` });
  }
  const item = findItem(json) || json;
  const title = item?.title || item?.name || query;
  const info = [
    `🎵 *${title}*`,
    item?.author?.name || item?.channel || item?.artist ? `👤 ${item.author?.name || item.channel || item.artist}` : null,
    item?.duration || item?.timestamp ? `⏱️ ${item.duration || item.timestamp}` : null,
    item?.views ? `👁️ ${Number(item.views).toLocaleString()} views` : null,
    item?.url && !/googlevideo|\.mp[34]/.test(item.url) ? `🔗 ${item.url}` : null,
  ].filter(Boolean).join('\n');
  const keys = kind === 'audio' ? ['audio', 'mp3', 'audioUrl', 'download', 'dl', 'link', 'url'] : ['video', 'mp4', 'videoUrl', 'download', 'dl', 'link', 'url'];
  const media = findUrl(json, keys);
  if (!media) fail('no download link came back for that.');
  const thumb = findUrl(json, ['thumbnail', 'thumb', 'image', 'cover']);
  if (kind === 'audio') {
    if (thumb) await sendMediaUrl(ctx, 'image', thumb, { caption: `${info}\n\n⬇️ Sending audio…` });
    else await ctx.reply(`${info}\n\n⬇️ Sending audio…`);
    return sendMediaUrl(ctx, 'audio', media, { mimetype: 'audio/mpeg' });
  }
  return sendMediaUrl(ctx, 'video', media, { caption: info });
}

define({ category: 'download', name: 'play', aliases: ['song', 'music', 'ytmp3'], usage: '<song name>', description: 'Plays a song from YouTube as audio.', run: (ctx) => play(ctx, 'audio') });
define({ category: 'download', name: 'video', aliases: ['ytv', 'playvideo'], usage: '<video name>', description: 'Sends a YouTube video by name.', run: (ctx) => play(ctx, 'video') });

define({ category: 'download', name: 'waptrick', aliases: ['wap'], usage: '<search>', description: 'Searches Waptrick for music, videos and games.', async run(ctx) {
  const query = ctx.text || fail('give something to search for.');
  await ctx.react('🔎');
  const { json } = await omega('waptrick', query);
  const list = findList(json).slice(0, 10);
  if (!list.length) fail('nothing found on Waptrick.');
  const text = box(`📲 *WAPTRICK: ${query.toUpperCase()}*`, list.map(formatItem).join('\n│\n'));
  return ctx.reply(`${text}\n\n> Send *${ctx.prefix}wapdl <link>* to download one.`);
} });

define({ category: 'download', name: 'wapdl', usage: '<waptrick link or search>', description: 'Downloads a Waptrick file.', async run(ctx) {
  const input = ctx.text || fail('give a Waptrick link or a search.');
  await ctx.react('⏳');
  let url = /^https?:\/\//.test(input) ? input : null;
  if (!url || /waptrick\.\w+\/(?!.*\.(mp3|mp4|apk|zip|jar))/i.test(url)) {
    const { json } = await omega('waptrick', input);
    url = findUrl(json, ['download', 'downloadUrl', 'dl', 'file', 'mp3', 'mp4', 'url', 'link']) || url;
  }
  if (!url) fail('no download link found.');
  const name = decodeURIComponent(url.split('/').pop().split('?')[0] || 'file');
  if (/\.mp3$/i.test(name)) return sendMediaUrl(ctx, 'audio', url, { mimetype: 'audio/mpeg' });
  if (/\.mp4$/i.test(name)) return sendMediaUrl(ctx, 'video', url, { caption: `📥 ${name}` });
  return sendMediaUrl(ctx, 'document', url, { fileName: name, mimetype: 'application/octet-stream' });
} });

define({ category: 'tools', name: 'proxy', aliases: ['fetchmedia', 'getmedia'], usage: '<media link>', description: 'Fetches a picture, video, audio or file link through the media proxy and sends it.', async run(ctx) {
  const url = ctx.args[0];
  if (!/^https?:\/\//.test(url || '')) fail('send a link starting with http.');
  await ctx.react('⏳');
  const result = await omega('mediaProxy', url, {}, { timeout: 120_000 });
  if (!result.buffer) {
    const direct = findUrl(result.json, ['url', 'media', 'result', 'download']);
    if (!direct) fail('the proxy could not fetch that link.');
    return sendMediaUrl(ctx, 'document', direct, { fileName: 'file', mimetype: 'application/octet-stream' });
  }
  const { buffer, mimetype } = result;
  if (buffer.length > 95 * 1024 * 1024) fail('that file is too big for WhatsApp.');
  if (mimetype.startsWith('image/')) return ctx.reply({ image: buffer });
  if (mimetype.startsWith('video/')) return ctx.reply({ video: buffer });
  if (mimetype.startsWith('audio/')) return ctx.reply({ audio: buffer, mimetype });
  return ctx.reply({ document: buffer, mimetype: mimetype || 'application/octet-stream', fileName: decodeURIComponent(url.split('/').pop().split('?')[0]) || 'file' });
} });
