import QRCode from 'qrcode';
import { define } from './registry.js';
import { fail } from '../lib/http.js';

let sharpModule;
async function sharp(input) {
  sharpModule ??= (await import('sharp').catch(() => null))?.default;
  if (!sharpModule) fail('image tools need the "sharp" package. Run npm install.');
  return sharpModule(input, { animated: false });
}

async function needImage(ctx, types = ['imageMessage', 'stickerMessage']) {
  const media = await ctx.downloadMedia({ types });
  if (!media) fail('send an image with the command as its caption, or reply to an image.');
  return media.buffer;
}

async function toSticker(buffer, { circle = false } = {}) {
  let image = (await sharp(buffer)).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
  if (circle) {
    const mask = Buffer.from('<svg width="512" height="512"><circle cx="256" cy="256" r="256" fill="#fff"/></svg>');
    image = (await sharp(await image.png().toBuffer())).composite([{ input: mask, blend: 'dest-in' }]);
  }
  return image.webp({ quality: 80 }).toBuffer();
}

define({
  name: 'sticker',
  aliases: ['s', 'stiker'],
  category: 'media',
  usage: '(image)',
  description: 'Turns an image into a sticker.',
  async run(ctx) {
    const media = await ctx.downloadMedia({ types: ['imageMessage', 'videoMessage'] });
    if (!media) fail('send an image with .sticker as the caption, or reply to an image.');
    if (media.type === 'videoMessage') fail('animated stickers from videos are not supported yet. Use an image.');
    return ctx.reply({ sticker: await toSticker(media.buffer) });
  },
});

define({ name: 'scircle', aliases: ['circle'], category: 'media', usage: '(image)', description: 'Makes a round sticker.', async run(ctx) {
  return ctx.reply({ sticker: await toSticker(await needImage(ctx), { circle: true }) });
} });

define({ name: 'toimg', aliases: ['toimage'], category: 'media', usage: '(reply to sticker)', description: 'Turns a sticker back into an image.', async run(ctx) {
  const media = await ctx.downloadMedia({ types: ['stickerMessage'] });
  if (!media) fail('reply to a sticker.');
  const png = await (await sharp(media.buffer)).png().toBuffer();
  return ctx.reply({ image: png, caption: '🖼️ Here is your image' });
} });

const filters = [
  ['blur', [], 'Blurs an image.', (img) => img.blur(8)],
  ['grayscale', ['bw', 'gray'], 'Makes an image black and white.', (img) => img.grayscale()],
  ['invert', ['negative'], 'Inverts the colors of an image.', (img) => img.negate({ alpha: false })],
  ['flip', [], 'Flips an image upside down.', (img) => img.flip()],
  ['mirror', ['flop'], 'Mirrors an image left to right.', (img) => img.flop()],
  ['rotate', [], 'Rotates an image 90° (or the angle you give).', (img, ctx) => img.rotate(Number(ctx.args[0]) || 90)],
  ['sharpen', ['enhance'], 'Sharpens a blurry image.', (img) => img.sharpen({ sigma: 2 })],
  ['sepia', ['vintage'], 'Gives an image an old photo look.', (img) => img.recomb([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]])],
  ['pixelate', ['pixel'], 'Pixelates an image.', async (img) => {
    const { width = 512, height = 512 } = await img.metadata();
    const small = await img.resize(Math.max(1, Math.round(width / 16)), Math.max(1, Math.round(height / 16))).toBuffer();
    return (await sharp(small)).resize(width, height, { kernel: 'nearest' });
  }],
];

for (const [name, aliases, description, apply] of filters) {
  define({ name, aliases, category: 'media', usage: '(image)', description, async run(ctx) {
    const image = await apply(await sharp(await needImage(ctx)), ctx);
    return ctx.reply({ image: await image.jpeg({ quality: 90 }).toBuffer(), caption: `✨ ${name}` });
  } });
}

define({ name: 'qr', aliases: ['qrcode'], category: 'media', usage: '<text or link>', description: 'Makes a QR code image.', async run(ctx) {
  const text = ctx.text || ctx.quoted?.text;
  if (!text) fail('give the text or link to encode.');
  const png = await QRCode.toBuffer(text, { width: 512, margin: 2 });
  return ctx.reply({ image: png, caption: '🔳 Your QR code' });
} });

define({ name: 'getpp', aliases: ['pp', 'avatar'], category: 'media', usage: '[@user]', description: 'Sends someone’s profile picture.', async run(ctx) {
  const target = ctx.targets()[0] || ctx.sender;
  const url = await ctx.sock.profilePictureUrl(target, 'image').catch(() => null);
  if (!url) fail('that profile picture is hidden or not set.');
  return ctx.reply({ image: { url }, caption: '🖼️ Profile picture' });
} });
