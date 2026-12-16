import { currentSession } from '../session-context.js';
export const categories = [
  { id: 'main', title: 'Main', emoji: '🏠' },
  { id: 'group', title: 'Group', emoji: '👥' },
  { id: 'owner', title: 'Owner', emoji: '👑' },
  { id: 'download', title: 'Download', emoji: '📥' },
  { id: 'media', title: 'Media & Stickers', emoji: '🎨' },
  { id: 'tools', title: 'Tools', emoji: '🧰' },
  { id: 'ai', title: 'AI & Movies', emoji: '🤖' },
  { id: 'search', title: 'Search & Info', emoji: '🔎' },
  { id: 'text', title: 'Text & Fonts', emoji: '✍️' },
  { id: 'fun', title: 'Fun', emoji: '🎉' },
  { id: 'games', title: 'Games', emoji: '🎮' },
];

export const commands = new Map(); // name -> command
const aliases = new Map(); // alias -> name
const textHooks = []; // functions run on every message (games, anti-link, ...)

/**
 * Registers a command.
 * @param {object} command
 * @param {string} command.name
 * @param {string} command.category one of categories[].id
 * @param {string} command.description
 * @param {string} [command.usage] arguments, shown after the command name
 * @param {string[]} [command.aliases]
 * @param {boolean} [command.groupOnly]
 * @param {boolean} [command.adminOnly] sender must be a group admin (or owner)
 * @param {boolean} [command.botAdmin] the bot must be a group admin
 * @param {boolean} [command.ownerOnly]
 * @param {(ctx: object) => Promise<unknown>} command.run
 */
export function define(command) {
  if (commands.has(command.name)) throw new Error(`Duplicate command: ${command.name}`);
  if (!categories.some((c) => c.id === command.category)) throw new Error(`Unknown category for ${command.name}`);
  commands.set(command.name, command);
  for (const alias of command.aliases ?? []) {
    if (aliases.has(alias) || commands.has(alias)) throw new Error(`Duplicate alias: ${alias}`);
    aliases.set(alias, command.name);
  }
}

export const findCommand = (name) => commands.get(name) ?? commands.get(aliases.get(name));

/** Commands of a category that the current bot can use (owner-bot-only ones are hidden from customer bots). */
export const commandsIn = (category) =>
  [...commands.values()].filter((c) => c.category === category && !c.secret && (!c.mainOnly || currentSession().isMain));

/** Secret owner commands (shown only by .hidden after the password). */
export const secretCommands = () => [...commands.values()].filter((c) => c.secret);

/** How many commands people can see in menus. */
export const visibleCommandCount = () => [...commands.values()].filter((c) => !c.secret).length;

/** Registers a function that sees every message; return true to stop further handling. */
export const onMessage = (hook) => textHooks.push(hook);
export const messageHooks = () => textHooks;
