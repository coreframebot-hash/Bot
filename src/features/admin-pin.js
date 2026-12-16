import crypto from 'node:crypto';

/**
 * Password step for the secret business commands (.grant, .payments, .customers …).
 *
 * The owner types the command, the bot asks for the admin password, and the command only runs
 * when the next message is the right password. The password message is deleted from the chat.
 * Three wrong passwords lock these commands for 15 minutes. Set ADMIN_PIN in .env to change it.
 */
const PIN = String(process.env.ADMIN_PIN || '2483');
const WAIT = 60 * 1000;
const MAX_WRONG = 3;
const LOCK = 15 * 60 * 1000;

const pending = new Map(); // `${chat}|${user}` -> { run, name, expires }
let wrong = 0;
let lockedUntil = 0;

const keyOf = (ctx) => `${ctx.chat}|${ctx.senderKey}`;
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
const minutesLeft = () => Math.ceil((lockedUntil - Date.now()) / 60000);

/** Holds a secret command until the password arrives. */
export async function askPin(ctx, name, run) {
  if (Date.now() < lockedUntil) return ctx.reply(`🔒 Locked after wrong passwords. Try again in ${minutesLeft()} min.`);
  pending.set(keyOf(ctx), { run, name, expires: Date.now() + WAIT });
  return ctx.reply(`🔐 Send the admin password to run *${ctx.usedPrefix || '.'}${name}*. (60 seconds)`);
}

/** Message hook: returns true when the message was a password reply. */
export async function onPinReply(ctx) {
  const key = keyOf(ctx);
  const entry = pending.get(key);
  if (!entry) return false;
  if (Date.now() > entry.expires) {
    pending.delete(key);
    return false;
  }
  const typed = String(ctx.body || '').trim();
  if (!/^\d{3,12}$/.test(typed)) return false;

  pending.delete(key);
  // Don't leave the password sitting in the chat
  await ctx.sock.sendMessage(ctx.chat, { delete: ctx.msg.key }).catch(() => {});

  if (Date.now() < lockedUntil) {
    await ctx.reply(`🔒 Locked after wrong passwords. Try again in ${minutesLeft()} min.`);
    return true;
  }
  if (!same(typed, PIN)) {
    wrong += 1;
    if (wrong >= MAX_WRONG) {
      wrong = 0;
      lockedUntil = Date.now() + LOCK;
      await ctx.reply('🔒 Wrong password 3 times. Secret commands are locked for 15 minutes.');
    } else {
      await ctx.reply(`❌ Wrong password. ${MAX_WRONG - wrong} ${MAX_WRONG - wrong === 1 ? 'try' : 'tries'} left.`);
    }
    return true;
  }
  wrong = 0;
  await entry.run();
  return true;
}
