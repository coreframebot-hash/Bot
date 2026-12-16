import { isLidUser } from 'baileys';
import { define } from './registry.js';
import { fail } from '../lib/http.js';
import { mention, userOf } from '../lib/utils.js';
import { omega } from '../lib/omegatech.js';

const COUNTRY_CODES = {
  234: '🇳🇬 Nigeria', 233: '🇬🇭 Ghana', 27: '🇿🇦 South Africa', 254: '🇰🇪 Kenya', 256: '🇺🇬 Uganda', 255: '🇹🇿 Tanzania',
  237: '🇨🇲 Cameroon', 225: '🇨🇮 Côte d’Ivoire', 221: '🇸🇳 Senegal', 229: '🇧🇯 Benin', 228: '🇹🇬 Togo', 20: '🇪🇬 Egypt',
  212: '🇲🇦 Morocco', 251: '🇪🇹 Ethiopia', 260: '🇿🇲 Zambia', 263: '🇿🇼 Zimbabwe', 1: '🇺🇸 USA / 🇨🇦 Canada', 44: '🇬🇧 United Kingdom',
  49: '🇩🇪 Germany', 33: '🇫🇷 France', 34: '🇪🇸 Spain', 39: '🇮🇹 Italy', 31: '🇳🇱 Netherlands', 91: '🇮🇳 India', 92: '🇵🇰 Pakistan',
  880: '🇧🇩 Bangladesh', 62: '🇮🇩 Indonesia', 60: '🇲🇾 Malaysia', 63: '🇵🇭 Philippines', 86: '🇨🇳 China', 81: '🇯🇵 Japan',
  55: '🇧🇷 Brazil', 52: '🇲🇽 Mexico', 971: '🇦🇪 UAE', 966: '🇸🇦 Saudi Arabia', 90: '🇹🇷 Turkey', 7: '🇷🇺 Russia',
};

const countryOf = (number) => {
  for (const length of [3, 2, 1]) {
    const name = COUNTRY_CODES[number.slice(0, length)];
    if (name) return `${name} (+${number.slice(0, length)})`;
  }
  return 'Unknown';
};

/** Turns a LID into a phone-number JID when WhatsApp lets us. */
export async function resolvePhoneJid(ctx, jid) {
  if (!isLidUser(jid)) return jid;
  const participant = ctx.isGroup ? await ctx.findParticipant(jid) : null;
  if (participant?.phoneNumber) return participant.phoneNumber;
  const pn = await ctx.sock.signalRepository?.lidMapping?.getPNForLID(jid).catch(() => null);
  return pn || null;
}

const SKIP = /^(status|success|statusCode|creator|author|source|code|message|number|phone|jid|id)$/i;
const LABEL = (key) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Adds the useful plain fields from the whatsapp-profile API answer (whatever names it uses). */
function apiFields(data) {
  if (!data || typeof data !== 'object') return [];
  const root = data.result ?? data.data ?? data;
  if (!root || typeof root !== 'object') return [];
  const lines = [];
  for (const [key, value] of Object.entries(root)) {
    if (SKIP.test(key) || value === null || value === '' || typeof value === 'object') continue;
    if (/^(about|bio|status|picture|profile|avatar|pp|image|name)/i.test(key)) continue; // already shown above
    lines.push(`│ ➕ ${LABEL(key)} : ${typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value).slice(0, 120)}`);
    if (lines.length >= 8) break;
  }
  return lines;
}

define({
  name: 'whois',
  aliases: ['userinfo', 'profile', 'getinfo'],
  category: 'search',
  usage: '@user | number | (reply)',
  description: 'Shows someone’s WhatsApp profile: name, about, picture, business info.',
  async run(ctx) {
    const target = ctx.targets()[0] || ctx.sender;
    const pnJid = await resolvePhoneJid(ctx, target);
    const lookupJid = pnJid || target;
    const number = pnJid ? userOf(pnJid) : null;

    if (number) {
      const [result] = (await ctx.sock.onWhatsApp(number).catch(() => [])) || [];
      if (result && !result.exists) fail(`+${number} is not on WhatsApp.`);
    }

    await ctx.react('🔎');
    const [statusResult, picture, business, participant, extra] = await Promise.all([
      ctx.sock.fetchStatus(lookupJid).catch(() => null),
      ctx.sock.profilePictureUrl(lookupJid, 'image').catch(() => null),
      ctx.sock.getBusinessProfile(lookupJid).catch(() => null),
      ctx.isGroup ? ctx.findParticipant(target, lookupJid) : null,
      number ? omega('whatsappProfile', number, {}, { timeout: 20_000 }).then((r) => r.json).catch(() => null) : null,
    ]);
    const extraLines = apiFields(extra);
    const apiRoot = extra && typeof extra === 'object' ? (extra.result ?? extra.data ?? extra) : null;
    const apiText = (...keys) => keys.map((k) => apiRoot?.[k]).find((v) => typeof v === 'string' && v.trim());

    const status = statusResult?.[0]?.status;
    const about = status?.status || apiText('about', 'bio', 'status');
    const aboutDate = status?.setAt && status.setAt.getTime() > 0 ? status.setAt.toLocaleDateString('en-GB') : null;
    const isSelf = target === ctx.sender;
    const name = isSelf ? ctx.pushName : (participant?.notify || participant?.name || apiText('name', 'pushname', 'pushName', 'verifiedName') || null);

    const lines = [
      `╭─❒ 「 👤 *WHATSAPP PROFILE* 」`,
      `│ 🏷️ Name : ${name || 'Hidden'}`,
      `│ 📞 Number : ${number ? `+${number}` : 'Hidden (privacy)'}`,
      number ? `│ 🌍 Country : ${countryOf(number)}` : null,
      `│ 💬 About : ${about ? about : about === '' ? 'Hidden (privacy)' : 'Not set'}`,
      aboutDate ? `│ 📅 About set : ${aboutDate}` : null,
      `│ 🖼️ Picture : ${picture ? 'Yes' : 'Hidden or none'}`,
      `│ 💼 Account : ${business ? 'WhatsApp Business' : 'Personal'}`,
      business?.category ? `│ 🗂️ Category : ${business.category}` : null,
      business?.description ? `│ 📝 Business : ${business.description.slice(0, 200)}` : null,
      business?.email ? `│ ✉️ Email : ${business.email}` : null,
      business?.website?.length ? `│ 🔗 Website : ${business.website.join(', ')}` : null,
      business?.address ? `│ 📍 Address : ${business.address}` : null,
      ctx.isGroup ? `│ 🛡️ Group role : ${participant?.admin === 'superadmin' ? 'Owner' : participant?.admin ? 'Admin' : participant ? 'Member' : 'Not in this group'}` : null,
      ...extraLines,
      `│ 🔖 ID : ${mention(target)}`,
      '╰──────────────❒',
    ].filter(Boolean).join('\n');

    const apiPicture = apiText('picture', 'profilePicture', 'pp', 'avatar', 'image', 'profile');
    const shownPicture = picture || (/^https?:\/\//.test(apiPicture || '') ? apiPicture : null);
    if (shownPicture) return ctx.reply({ image: { url: shownPicture }, caption: lines, mentions: [target] }).catch(() => ctx.reply(lines, { mentions: [target] }));
    if (picture) return ctx.reply({ image: { url: picture }, caption: lines, mentions: [target] });
    return ctx.reply(lines, { mentions: [target] });
  },
});

define({
  name: 'checknumber',
  aliases: ['onwa', 'exists'],
  category: 'search',
  usage: '<number>',
  description: 'Checks whether a number has WhatsApp.',
  async run(ctx) {
    const number = ctx.text.replace(/\D/g, '');
    if (!/^\d{8,15}$/.test(number)) fail('type a full number with country code, e.g. 2348012345678');
    const [result] = (await ctx.sock.onWhatsApp(number)) || [];
    return ctx.reply(result?.exists ? `✅ +${number} is on WhatsApp.\n💬 wa.me/${number}` : `❌ +${number} is not on WhatsApp.`);
  },
});

