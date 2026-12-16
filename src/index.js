import fs from 'node:fs';
import { createRequire } from 'node:module';
import { useMultiFileAuthState } from 'baileys';
import pino from 'pino';
import chalk from 'chalk';
import { config } from './config.js';
import * as term from './terminal.js';
import { createBot } from './bot.js';
import { MAIN_SESSION } from './session-context.js';
import { commands } from './commands/registry.js';
import { markCoreframeUser } from './features/coreframe-users.js';
import { userOf } from './lib/utils.js';

for (const number of config.ownerNumbers) markCoreframeUser(number, 'owner');

const { version: appVersion } = createRequire(import.meta.url)('../package.json');
const logger = pino({ level: config.logLevel });

term.banner(config.botName, appVersion);

// Customer bots (one per paying account) are run by the session manager and linked on the website
const sessions = config.dashboard ? await import('./sessions.js') : null;
await sessions?.startSessionManager({ logger });

const dashboard = config.dashboard
  ? await import('./dashboard.js').then((m) => m.startDashboard({ sessions })).catch((error) => {
      term.log.warn(`Website is off: ${error.message}`);
      return null;
    })
  : null;

// ─── Login choice for the owner bot, kept across reconnects so we only ask once ───
let loginMethod = null;
let pairingNumber = config.pairingNumber || null;

async function decideLogin() {
  if (loginMethod) return;
  const method = config.loginMethod;
  if (method === 'qr' || method === 'pairing') loginMethod = method;
  else if (term.isInteractiveTerminal()) loginMethod = await term.chooseLoginMethod();
  else loginMethod = pairingNumber ? 'pairing' : 'qr';

  if (loginMethod === 'pairing' && !pairingNumber) {
    if (term.isInteractiveTerminal()) pairingNumber = await term.askPhoneNumber();
    else {
      term.log.warn('LOGIN_METHOD=pairing needs PAIRING_NUMBER when there is no terminal to type in. Using QR instead.');
      loginMethod = 'qr';
    }
  }
  term.log.info(loginMethod === 'pairing' ? `Requesting a pairing code for +${pairingNumber}…` : 'Waiting for a QR code…');
}

async function requestPairingCode() {
  for (let tries = 1; tries <= 3; tries++) {
    try {
      const custom = String(process.env.CUSTOM_PAIRING_CODE || '').toUpperCase();
      const code = await ownerBot.requestPairingCode(pairingNumber, /^[A-Z0-9]{8}$/.test(custom) ? custom : undefined);
      term.showPairingCode(code, pairingNumber);
      return;
    } catch (error) {
      term.log.warn(`Pairing code request failed (${error.message}). Retry ${tries}/3…`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  term.log.error('Could not get a pairing code. Check the number, or restart and choose QR.');
}

// ─── The owner bot: linked in this terminal, login kept in .auth/ ───
const ownerBot = createBot({
  session: MAIN_SESSION,
  logger,
  say: (level, text) => term.log[level](text),
  async loadAuth() {
    const auth = await useMultiFileAuthState(config.authDirectory);
    if (!auth.state.creds.registered) await decideLogin();
    return auth;
  },
  async clearAuth() {
    fs.rmSync(config.authDirectory, { recursive: true, force: true });
  },
  hooks: {
    async onQr(qr, { first }) {
      if (loginMethod === 'qr') await term.showQr(qr);
      if (loginMethod === 'pairing' && first) await requestPairingCode();
    },
    onOpen(me) {
      markCoreframeUser(userOf(me?.id), 'owner');
      console.log();
      console.log(term.box([
        chalk.bold.hex('#b7f36b')(`✔ ${config.botName} is online`),
        '',
        `Account  : ${me?.name || ''} +${me?.id?.split(':')[0].split('@')[0] ?? ''}`,
        `Prefix   : ${config.prefix}`,
        `Commands : ${commands.size}`,
        `Owner    : ${config.ownerNumbers.map((n) => `+${n}`).join(', ')}`,
      ]));
      console.log(chalk.gray(`  Send ${config.prefix}menu to the bot to begin. Press Ctrl+C to stop.\n`));
    },
    onState(state, detail) {
      if (state === 'closed' && detail?.statusCode === 515) term.log.info('Linked! Restarting the connection…');
    },
    onLoggedOut() {
      term.log.error('This device was logged out of WhatsApp. Clearing the old session so you can link again.');
      loginMethod = null;
      pairingNumber = config.pairingNumber || null;
      return true;
    },
    onFatal(reason, message) {
      term.log.error(`${message} The owner bot stopped.`);
      if (!sessions) process.exit(1);
    },
    keepLinking: () => true,
  },
});

ownerBot.start();

process.on('unhandledRejection', (error) => logger.error({ err: error }, 'Unhandled rejection'));
process.on('uncaughtException', (error) => logger.error({ err: error }, 'Uncaught exception'));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    term.log.info('Shutting down…');
    ownerBot.stop();
    sessions?.stopAll();
    setTimeout(() => process.exit(0), 500);
  });
}
