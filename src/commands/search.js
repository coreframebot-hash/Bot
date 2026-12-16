import { define } from './registry.js';
import { fail, getJson } from '../lib/http.js';

const S = { category: 'search' };
const q = (ctx, what) => ctx.text || ctx.quoted?.text || fail(`tell me ${what}.`);
const box = (title, lines) => [`╭─❒ 「 ${title} 」`, ...lines.filter(Boolean).map((l) => `│ ${l}`), '╰──────────────❒'].join('\n');

define({ ...S, name: 'weather', aliases: ['w'], usage: '<city>', description: 'Current weather for a city.', async run(ctx) {
  const city = q(ctx, 'the city');
  const data = await getJson(`https://wttr.in/${encodeURIComponent(city)}?format=j1`);
  const now = data?.current_condition?.[0];
  if (!now) fail('no weather found for that place.');
  const area = data.nearest_area?.[0];
  return ctx.reply(box(`🌦️ *${area?.areaName?.[0]?.value || city}, ${area?.country?.[0]?.value || ''}*`, [
    `☁️ ${now.weatherDesc?.[0]?.value}`,
    `🌡️ ${now.temp_C}°C (feels ${now.FeelsLikeC}°C)`,
    `💧 Humidity ${now.humidity}%`,
    `💨 Wind ${now.windspeedKmph} km/h ${now.winddir16Point}`,
    `👁️ Visibility ${now.visibility} km`,
  ]));
} });

define({ ...S, name: 'wiki', aliases: ['wikipedia'], usage: '<topic>', description: 'Wikipedia summary.', async run(ctx) {
  const topic = q(ctx, 'the topic');
  const search = await getJson(`https://en.wikipedia.org/w/api.php?action=opensearch&limit=1&format=json&search=${encodeURIComponent(topic)}`);
  const title = search?.[1]?.[0] || fail('nothing found on Wikipedia.');
  const page = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
  return ctx.reply(`📚 *${page.title}*\n\n${page.extract}\n\n🔗 ${page.content_urls?.desktop?.page ?? ''}`);
} });

define({ ...S, name: 'define', aliases: ['dict', 'meaning'], usage: '<word>', description: 'Dictionary definition.', async run(ctx) {
  const word = q(ctx, 'the word').split(/\s+/)[0];
  const [entry] = await getJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
  const meanings = entry.meanings.slice(0, 3).map((m) => `*${m.partOfSpeech}*: ${m.definitions[0].definition}${m.definitions[0].example ? `\n   _“${m.definitions[0].example}”_` : ''}`);
  return ctx.reply(`📖 *${entry.word}* ${entry.phonetic || ''}\n\n${meanings.join('\n\n')}`);
} });

define({ ...S, name: 'github', aliases: ['gh'], usage: '<username>', description: 'GitHub profile info.', async run(ctx) {
  const user = q(ctx, 'the GitHub username').split(/\s+/)[0];
  const u = await getJson(`https://api.github.com/users/${encodeURIComponent(user)}`);
  return ctx.reply(box(`🐙 *${u.name || u.login}*`, [
    `👤 @${u.login}`, u.bio && `📝 ${u.bio}`, `📦 Repos: ${u.public_repos}`, `👥 Followers: ${u.followers} · Following: ${u.following}`,
    u.location && `📍 ${u.location}`, `📅 Joined ${new Date(u.created_at).toLocaleDateString('en-GB')}`, `🔗 ${u.html_url}`,
  ]));
} });

define({ ...S, name: 'npm', usage: '<package>', description: 'npm package info.', async run(ctx) {
  const name = q(ctx, 'the package name').split(/\s+/)[0];
  const p = await getJson(`https://registry.npmjs.org/${encodeURIComponent(name).replace('%40', '@')}/latest`);
  return ctx.reply(box(`📦 *${p.name}* v${p.version}`, [p.description, p.license && `⚖️ ${p.license}`, `🔗 https://www.npmjs.com/package/${p.name}`]));
} });

define({ ...S, name: 'crypto', aliases: ['coin'], usage: '<coin, e.g. bitcoin>', description: 'Crypto price in USD and NGN.', async run(ctx) {
  const coin = q(ctx, 'the coin').toLowerCase().split(/\s+/)[0];
  const ids = { btc: 'bitcoin', eth: 'ethereum', sol: 'solana', bnb: 'binancecoin', usdt: 'tether', doge: 'dogecoin', xrp: 'ripple', ton: 'the-open-network' };
  const id = ids[coin] || coin;
  const data = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=usd,ngn&include_24hr_change=true`);
  const p = data?.[id] || fail('unknown coin. Try bitcoin, ethereum, solana…');
  const change = p.usd_24h_change ?? 0;
  return ctx.reply(`🪙 *${id}*\n💵 $${p.usd.toLocaleString()}\n🇳🇬 ₦${p.ngn?.toLocaleString() ?? '—'}\n${change >= 0 ? '📈' : '📉'} ${change.toFixed(2)}% (24h)`);
} });

define({ ...S, name: 'currency', aliases: ['convert', 'fx'], usage: '<amount> <from> <to>', description: 'Converts money, e.g. .currency 100 USD NGN', async run(ctx) {
  const [amountText, from, to] = ctx.args;
  const amount = Number(amountText);
  if (!(amount > 0) || !/^[a-z]{3}$/i.test(from || '') || !/^[a-z]{3}$/i.test(to || '')) fail('use .currency 100 USD NGN');
  const data = await getJson(`https://open.er-api.com/v6/latest/${from.toUpperCase()}`);
  const rate = data?.rates?.[to.toUpperCase()] || fail('unknown currency code.');
  return ctx.reply(`💱 ${amount.toLocaleString()} ${from.toUpperCase()} = *${(amount * rate).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${to.toUpperCase()}*\nRate ${rate}`);
} });

define({ ...S, name: 'ip', aliases: ['iplookup'], usage: '<ip address>', description: 'Looks up where an IP address is.', async run(ctx) {
  const ip = q(ctx, 'the IP address').split(/\s+/)[0];
  if (!/^[\d.:a-f]+$/i.test(ip)) fail('that is not an IP address.');
  const d = await getJson(`https://ipwho.is/${encodeURIComponent(ip)}`);
  if (!d.success) fail(d.message || 'lookup failed.');
  return ctx.reply(box(`🌐 *${d.ip}*`, [`📍 ${d.city}, ${d.region}, ${d.country} ${d.flag?.emoji || ''}`, `🏢 ${d.connection?.isp || ''}`, `🕒 ${d.timezone?.id || ''}`]));
} });

define({ ...S, name: 'country', usage: '<name>', description: 'Facts about a country.', async run(ctx) {
  const name = q(ctx, 'the country');
  const [c] = await getJson(`https://restcountries.com/v3.1/name/${encodeURIComponent(name)}?fields=name,capital,population,region,currencies,languages,flag`);
  return ctx.reply(box(`${c.flag} *${c.name.common}*`, [
    `🏛️ Capital: ${c.capital?.join(', ')}`, `👥 Population: ${c.population.toLocaleString()}`, `🌍 Region: ${c.region}`,
    `💰 Currency: ${Object.values(c.currencies || {}).map((x) => `${x.name} (${x.symbol})`).join(', ')}`,
    `🗣️ Languages: ${Object.values(c.languages || {}).join(', ')}`,
  ]));
} });

define({ ...S, name: 'pokemon', aliases: ['pokedex'], usage: '<name>', description: 'Pokédex entry.', async run(ctx) {
  const name = q(ctx, 'the Pokémon').toLowerCase().split(/\s+/)[0];
  const p = await getJson(`https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(name)}`);
  const caption = box(`⚡ *${p.name.toUpperCase()}* #${p.id}`, [
    `🧬 Type: ${p.types.map((t) => t.type.name).join(', ')}`, `📏 ${p.height / 10} m · ⚖️ ${p.weight / 10} kg`,
    ...p.stats.map((s) => `${s.stat.name}: ${s.base_stat}`),
  ]);
  const image = p.sprites?.other?.['official-artwork']?.front_default;
  return ctx.reply(image ? { image: { url: image }, caption } : { text: caption });
} });

define({ ...S, name: 'anime', usage: '<title>', description: 'Anime info from MyAnimeList.', async run(ctx) {
  const title = q(ctx, 'the anime');
  const { data } = await getJson(`https://api.jikan.moe/v4/anime?limit=1&sfw=true&q=${encodeURIComponent(title)}`);
  const a = data?.[0] || fail('anime not found.');
  const caption = box(`🎌 *${a.title}*`, [`⭐ ${a.score ?? '—'} · 📺 ${a.episodes ?? '?'} eps · ${a.status}`, `🏷️ ${a.genres.map((g) => g.name).join(', ')}`, '', (a.synopsis || '').slice(0, 500)]);
  return ctx.reply(a.images?.jpg?.image_url ? { image: { url: a.images.jpg.image_url }, caption } : { text: caption });
} });

define({ ...S, name: 'bible', usage: '<verse, e.g. John 3:16>', description: 'Reads a Bible verse.', async run(ctx) {
  const ref = q(ctx, 'the verse');
  const d = await getJson(`https://bible-api.com/${encodeURIComponent(ref)}`);
  return ctx.reply(`📖 *${d.reference}*\n\n${d.text.trim()}\n\n_${d.translation_name}_`);
} });

define({ ...S, name: 'lyrics', usage: '<artist> - <song>', description: 'Song lyrics.', async run(ctx) {
  const [artist, title] = ctx.text.split(/\s+-\s+/);
  if (!artist || !title) fail('use .lyrics Artist - Song');
  const d = await getJson(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`);
  return ctx.reply(`🎵 *${title}* — ${artist}\n\n${(d.lyrics || '').trim().slice(0, 3500)}`);
} });
