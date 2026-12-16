import { currentSession } from '../session-context.js';
import { UserError, fail } from '../lib/http.js';
import { mention, userOf } from '../lib/utils.js';

/**
 * Numbers that run Coreframe (your owner bot, your own number and every linked customer bot).
 *
 * Coreframe users are protected from each other: one customer's bot can't kick, demote, warn,
 * ban or block another Coreframe user. Only your owner bot, used by you, can.
 */
const linked = new Map(); // number -> 'owner' | 'customer'

export const markCoreframeUser = (number, kind = 'customer') => number && linked.set(String(number), kind);
export const unmarkCoreframeUser = (number) => linked.delete(String(number));
export const isCoreframeUser = (number) => linked.has(String(number));

/** Fails with a clear message when the bot is not fully connected to WhatsApp. */
export function requireConnection(ctx) {
  const ws = ctx.sock.ws;
  if (!ctx.sock.user?.id || (ws && ws.isOpen === false)) fail('the bot is not fully connected to WhatsApp right now. Try again in a few seconds.');
}

/** The phone number behind a JID (phone or LID), or '' when it can't be found. */
export async function numberOf(ctx, jid) {
  if (!jid) return '';
  if (!String(jid).endsWith('@lid')) return userOf(jid);
  const participant = ctx.isGroup ? await ctx.findParticipant(jid).catch(() => null) : null;
  if (participant?.phoneNumber) return userOf(participant.phoneNumber);
  const pn = await ctx.sock.signalRepository?.lidMapping?.getPNForLID?.(jid).catch(() => null);
  return pn ? userOf(pn) : '';
}

/**
 * Checks the connection and every target before a risky command runs:
 *  - the bot must be connected;
 *  - in groups, a typed number must belong to a member; elsewhere it must be on WhatsApp;
 *  - Coreframe users are skipped unless you use your own owner bot.
 * Returns the targets that may be acted on and a note about the ones skipped.
 */
export async function checkTargets(ctx, targets, verb) {
  requireConnection(ctx);
  const ownerOverride = currentSession().isMain && ctx.isOwner;
  const allowed = [];
  const protectedOnes = [];
  const missing = [];
  for (const jid of targets) {
    const number = await numberOf(ctx, jid);
    if (ctx.isGroup) {
      if (!(await ctx.findParticipant(jid))) {
        missing.push(jid);
        continue;
      }
    } else if (number && !String(jid).endsWith('@lid')) {
      const [result] = (await ctx.sock.onWhatsApp(number).catch(() => null)) ?? [];
      if (result && !result.exists) {
        missing.push(jid);
        continue;
      }
    }
    if (number && isCoreframeUser(number) && !ownerOverride) protectedOnes.push(jid);
    else allowed.push(jid);
  }
  const notes = [];
  if (protectedOnes.length) notes.push(`🛡️ ${protectedOnes.map(mention).join(', ')} ${protectedOnes.length === 1 ? 'uses' : 'use'} Coreframe, so Coreframe won't ${verb} them.`);
  if (missing.length) notes.push(`❓ ${missing.map(mention).join(', ')} ${ctx.isGroup ? "isn't in this group" : "isn't on WhatsApp"}.`);
  const note = notes.join('\n');
  if (!allowed.length) {
    if (!note) fail(`nobody to ${verb}.`);
    const error = new UserError(note);
    error.plain = true; // a clear answer, not a typing mistake: no usage hint
    throw error;
  }
  return { allowed, note, mentions: [...protectedOnes, ...missing] };
}
