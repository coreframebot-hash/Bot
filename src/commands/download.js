import { config } from '../config.js';
import { define } from './registry.js';
import { fail, getJson } from '../lib/http.js';
import { isUrl } from '../lib/utils.js';
import { findUrl, omega } from '../lib/omegatech.js';

/** Finds the first media link in an API response, whatever shape it has. */
function findMediaUrl(data, keys) {
  const queue = [data];
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== 'object') continue;
    for (const key of keys) {
      const candidate = value[key];
      if (typeof candidate === 'string' && isUrl(candidate)) return candidate;
      if (Array.isArray(candidate) && typeof candidate[0] === 'string' && isUrl(candidate[0])) return candidate[0];
      if (candidate && typeof candidate === 'object' && typeof candidate.url === 'string') return candidate.url;
    }
    queue.push(...Object.values(value).filter((v) => v && typeof v === 'object'));
  }
  return null;
}

const sites = [
  { name: 'tiktok', aliases: ['tt'], path: 'downloader/tiktok', label: 'TikTok', match: /tiktok\.com/ },
  { name: 'ig', aliases: ['instagram', 'insta'], path: 'downloader/instagram', label: 'Instagram', match: /instagram\.com/ },
  { name: 'fb', aliases: ['facebook'], path: 'downloader/facebook', label: 'Facebook', match: /facebook\.com|fb\.watch/ },
  { name: 'yt', aliases: ['youtube', 'ytmp4'], path: 'downloader/youtube', label: 'YouTube', match: /youtube\.com|youtu\.be/ },
];

for (const site of sites) {
  define({
    name: site.name,
    aliases: site.aliases,
    category: 'download',
    usage: '<link>',
    description: `Downloads a ${site.label} video.`,
    async run(ctx) {
      const url = ctx.args[0] || ctx.quoted?.text?.match(/https?:\/\/\S+/)?.[0];
      if (!isUrl(url) || !site.match.test(url)) fail(`send a ${site.label} link, e.g. ${ctx.prefix}${site.name} https://…`);
      await ctx.react('⏳');
      const data = await getJson(`${config.apiBase}/${site.path}?url=${encodeURIComponent(url)}`);
      const video = findMediaUrl(data, ['video', 'nowm', 'hd', 'sd', 'download', 'url', 'link']);
      if (!video) fail('the download service did not return a video for that link.');
      await ctx.reply({ video: { url: video }, caption: `📥 Downloaded from ${site.label}` });
      return ctx.react('✅');
    },
  });
}

define({
  name: 'webzip',
  aliases: ['webtozip', 'sitezip'],
  category: 'download',
  usage: '<website link>',
  description: 'Downloads a website as a .zip file.',
  async run(ctx) {
    const url = ctx.args[0];
    if (!isUrl(url)) fail(`send a website link, e.g. ${ctx.prefix}webzip https://example.com`);
    await ctx.react('⏳');
    const fileName = `${new URL(url).hostname}.zip`;
    const result = await omega('webToZip', url, {}, { timeout: 180_000 });
    if (result.buffer) {
      await ctx.reply({ document: result.buffer, mimetype: 'application/zip', fileName });
    } else {
      const zip = findUrl(result.json, ['zip', 'download', 'downloadUrl', 'url', 'link', 'result']);
      if (!zip) fail('the service could not zip that website.');
      await ctx.reply({ document: { url: zip }, mimetype: 'application/zip', fileName });
    }
    return ctx.react('✅');
  },
});
