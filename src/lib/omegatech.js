import { config } from '../config.js';
import { http, fail } from './http.js';
import { isUrl } from './utils.js';

/**
 * Omegatech endpoints used by the bot. Paths and the query names each one accepts live here,
 * so a change on their side is a one-line fix. Every query name in `keys` gets the same value,
 * because the API ignores names it does not use.
 */
export const endpoints = {
  chatbot: { path: 'ai/Chatbot', keys: ['q', 'text', 'query', 'prompt', 'message'] },
  image: { path: 'ai/flux-pro2', keys: ['prompt', 'text', 'q'] },
  movie: { path: 'movie/MovieTV', keys: ['q', 'query', 'search', 'title'] },
  play: { path: 'download/play', keys: ['q', 'query', 'search', 'text'] },
  animeDl: { path: 'ai/AnimeDL', keys: ['q', 'query', 'search', 'anime'] },
  mediaProxy: { path: 'tools/Media-proxy', keys: ['url'] },
  waptrick: { path: 'Search/Waptrick', keys: ['q', 'query', 'search'] },
  webToZip: { path: 'tools/webtozip', keys: ['url'] },
  whatsappProfile: { path: 'tools/whatsapp-profile', keys: ['number', 'phone', 'q', 'jid'] },
  welcomeCard: { path: 'tools/weclome-card' },
};

export const endpointUrl = (name, value, extra = {}) => {
  const { path, keys = [] } = endpoints[name];
  const params = new URLSearchParams();
  for (const key of keys) params.set(key, value);
  for (const [key, v] of Object.entries(extra)) if (v !== undefined && v !== null) params.set(key, v);
  return `${config.apiBase}/${path}?${params}`;
};

/**
 * Calls an endpoint. Returns { json } for JSON answers or { buffer, mimetype } when the API
 * answers with a file (image, audio, zip...).
 */
export async function omega(name, value, extra = {}, { timeout = 60_000 } = {}) {
  let response;
  try {
    response = await http.get(endpointUrl(name, value, extra), { responseType: 'arraybuffer', timeout, validateStatus: () => true });
  } catch {
    fail('the online service did not answer. Try again in a moment.');
  }
  const type = String(response.headers['content-type'] || '');
  const body = Buffer.from(response.data);
  if (!type.includes('json') && !type.startsWith('text/')) {
    if (response.status >= 400) fail(`the service answered with error ${response.status}.`);
    return { buffer: body, mimetype: type.split(';')[0] };
  }
  let json;
  try {
    json = JSON.parse(body.toString('utf8'));
  } catch {
    json = { result: body.toString('utf8') };
  }
  if (response.status >= 400 || json?.success === false || json?.status === false) {
    const reason = json?.message || json?.error || `error ${response.status}`;
    fail(`the service could not do that (${String(reason).slice(0, 120)}).`);
  }
  return { json };
}

const TEXT_KEYS = ['result', 'response', 'answer', 'reply', 'message', 'text', 'content', 'output', 'data'];

/** Finds the main text in an AI answer, whatever its shape. */
export function findText(data) {
  if (typeof data === 'string') return data;
  const queue = [data];
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== 'object') continue;
    for (const key of TEXT_KEYS) {
      const v = value[key];
      if (typeof v === 'string' && v.trim() && !isUrl(v)) return v.trim();
    }
    for (const key of TEXT_KEYS) if (value[key] && typeof value[key] === 'object') queue.push(value[key]);
    if (value.choices?.[0]?.message?.content) return value.choices[0].message.content;
  }
  return null;
}

/** Finds the first link under one of `keys`, searching nested objects and arrays. */
export function findUrl(data, keys = ['url', 'download', 'link', 'src']) {
  const queue = [data];
  const seen = new Set();
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value);
    for (const key of keys) {
      const v = value[key];
      if (typeof v === 'string' && isUrl(v)) return v;
      if (Array.isArray(v) && typeof v[0] === 'string' && isUrl(v[0])) return v[0];
      if (v && typeof v === 'object' && typeof v.url === 'string' && isUrl(v.url)) return v.url;
    }
    queue.push(...Object.values(value).filter((v) => v && typeof v === 'object'));
  }
  return null;
}

/** Finds the first array of objects (a result list). */
export function findList(data) {
  const queue = [data];
  while (queue.length) {
    const value = queue.shift();
    if (Array.isArray(value) && value.length && typeof value[0] === 'object') return value;
    if (value && typeof value === 'object') queue.push(...Object.values(value));
  }
  return [];
}

/** Finds the first object that looks like a single result (has a title or name). */
export function findItem(data) {
  const queue = [data];
  while (queue.length) {
    const value = queue.shift();
    if (value && typeof value === 'object' && !Array.isArray(value) && (value.title || value.name)) return value;
    if (value && typeof value === 'object') queue.push(...Object.values(value));
  }
  return null;
}

const pickField = (item, keys) => keys.map((k) => item?.[k]).find((v) => v !== undefined && v !== null && v !== '');

/** Formats one search result as menu lines. */
export function formatItem(item, index) {
  const title = pickField(item, ['title', 'name', 'judul']) || 'Untitled';
  const year = pickField(item, ['year', 'release', 'releaseDate', 'date', 'released']);
  const type = pickField(item, ['type', 'category', 'genre', 'quality']);
  const size = pickField(item, ['size', 'filesize', 'duration']);
  const rating = pickField(item, ['rating', 'score', 'imdb', 'imdbRating']);
  const link = pickField(item, ['stream', 'streamUrl', 'watch', 'url', 'link', 'download', 'downloadUrl', 'href']);
  const meta = [year, type, size, rating && `⭐ ${rating}`].filter((v) => typeof v === 'string' || typeof v === 'number');
  return [
    `│ *${index + 1}. ${String(title).slice(0, 90)}*`,
    meta.length ? `│    ${meta.join(' · ')}` : null,
    typeof link === 'string' ? `│    🔗 ${link}` : null,
  ].filter(Boolean).join('\n');
}

/** Every string field of an object that holds a link, for "watch / download" lines. */
export function linksOf(item) {
  return Object.entries(item || {})
    .filter(([, v]) => typeof v === 'string' && isUrl(v))
    .map(([k, v]) => ({ label: k, url: v }));
}

/** Wraps a media link in Omegatech's media proxy, for hosts that block WhatsApp. */
export const proxied = (url) => endpointUrl('mediaProxy', url);
