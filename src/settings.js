import { config } from './config.js';
import { jsonStore, sessionObject, sessionStore } from './store.js';

const groupDefaults = {
  antilink: false,
  antidelete: config.antiDelete,
  welcome: config.welcomeMessages,
  goodbye: false,
  welcomeText: 'Welcome {user} to *{group}* 👋\nYou are member #{count}. Read the description and enjoy!',
  goodbyeText: 'Goodbye {user} 👋 We will miss you.',
  chatbot: false,
  muted: false, // bot ignores non-admin commands when true
  warns: {},
};

// Each bot (the owner's and every customer's) has its own copy of these files
const groups = sessionStore('groups.json', {});
const bot = sessionStore('settings.json', { mode: 'public', antideleteDM: true, prefixes: {} }, (copy, sessionId) => {
  // Move per-user prefixes from the old data/prefix.json into the owner bot's settings
  if (sessionId === 'main' && !Object.keys(copy.data.prefixes || {}).length) {
    const legacy = jsonStore('prefix.json', {}).data;
    if (Object.keys(legacy).length) {
      copy.data.prefixes = { ...legacy };
      copy.save();
    }
  }
  copy.data.prefixes ??= {};
});

export function groupSettings(jid) {
  const current = groups.data[jid] ?? {};
  const merged = { ...groupDefaults, ...current, warns: current.warns ?? {} };
  groups.data[jid] = merged;
  return merged;
}

export function updateGroup(jid, patch) {
  Object.assign(groupSettings(jid), patch);
  groups.save();
}

export const saveGroups = () => groups.save();

/** The current bot's settings. Reads and writes go to the bot handling the current message. */
export const botSettings = sessionObject(bot);
export const saveBotSettings = () => bot.save();

export const prefixFor = (user) => bot.data.prefixes[user] || config.prefix;

export function forgetSessionSettings(sessionId) {
  groups.forget(sessionId);
  bot.forget(sessionId);
}
