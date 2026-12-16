import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.js';

/**
 * Which bot is handling the current message.
 *
 * The owner bot (linked in the terminal) is the "main" session. Every paying customer gets their
 * own session with its own id. Everything that runs while a customer's message is handled sees
 * that customer's session here, so settings, bans, games and anti-delete memory never mix.
 */
const storage = new AsyncLocalStorage();

export const MAIN_SESSION = Object.freeze({ id: 'main', isMain: true, ownerNumbers: config.ownerNumbers });

export const currentSession = () => storage.getStore() ?? MAIN_SESSION;

export const runInSession = (session, fn) => storage.run(session, fn);

/** A key that is unique to the current session, for in-memory maps shared by all bots. */
export const sessionKey = (key) => `${currentSession().id}|${key}`;

/** Removes every in-memory entry of a session from a map keyed with sessionKey(). */
export function forgetSession(map, sessionId) {
  const prefix = `${sessionId}|`;
  for (const key of map.keys()) if (key.startsWith(prefix)) map.delete(key);
}
