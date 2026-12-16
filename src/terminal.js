import readline from 'node:readline';
import chalk from 'chalk';
import QRCode from 'qrcode';

const accent = chalk.hex('#b7f36b');
const muted = chalk.hex('#8a968e');

const visibleLength = (text) => text.replace(/\x1b\[[0-9;]*m/g, '').length;

/** Draws a rounded box around lines of text. */
export function box(lines, { color = accent, padding = 2 } = {}) {
  const width = Math.max(...lines.map(visibleLength)) + padding * 2;
  const pad = ' '.repeat(padding);
  const top = color(`╭${'─'.repeat(width)}╮`);
  const bottom = color(`╰${'─'.repeat(width)}╯`);
  const body = lines.map((line) => {
    const fill = ' '.repeat(width - padding * 2 - visibleLength(line));
    return `${color('│')}${pad}${line}${fill}${pad}${color('│')}`;
  });
  return [top, ...body, bottom].join('\n');
}

export function banner(botName, version) {
  const logo = [
    '  ___  ___  ___  ___  ___  ___  ___  __  __  ___ ',
    ' / __|/ _ \\| _ \\| __|| __|| _ \\/ _ \\|  \\/  || __|',
    '| (__| (_) |   /| _| | _| |   / /_\\ \\ |\\/| || _| ',
    ' \\___|\\___/|_|_\\|___||_|  |_|_\\_/ \\_\\_|  |_||___|',
  ];
  console.log();
  for (const line of logo) console.log(accent.bold(line));
  console.log(muted(`  ${botName} WhatsApp bot · v${version} · your WhatsApp, your rules`));
  console.log();
}

export const log = {
  info: (text) => console.log(`${chalk.cyan('›')} ${text}`),
  ok: (text) => console.log(`${accent('✔')} ${text}`),
  warn: (text) => console.log(`${chalk.yellow('!')} ${chalk.yellow(text)}`),
  error: (text) => console.log(`${chalk.red('✖')} ${chalk.red(text)}`),
};

export const isInteractiveTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

export function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

export async function chooseLoginMethod() {
  console.log(box([
    chalk.bold('How do you want to link this bot?'),
    '',
    `${accent.bold('1')}  Pairing code  ${muted('— type an 8-character code on your phone')}`,
    `${accent.bold('2')}  QR code       ${muted('— scan with your phone camera')}`,
  ]));
  for (;;) {
    const answer = (await ask(`${accent('›')} Choose ${accent('1')} or ${accent('2')} ${muted('[1]')}: `)) || '1';
    if (['1', 'p', 'pair', 'pairing'].includes(answer.toLowerCase())) return 'pairing';
    if (['2', 'q', 'qr'].includes(answer.toLowerCase())) return 'qr';
    log.warn('Please type 1 or 2.');
  }
}

export async function askPhoneNumber() {
  console.log(muted('  Use the full international number, digits only. Example: 2349031646071'));
  for (;;) {
    const number = (await ask(`${accent('›')} WhatsApp number: `)).replace(/\D/g, '');
    if (/^\d{8,15}$/.test(number) && !number.startsWith('0')) return number;
    log.warn('That does not look right. Start with the country code and leave out the leading 0 or +.');
  }
}

export function showPairingCode(code, phoneNumber) {
  const pretty = code.match(/.{1,4}/g)?.join('-') ?? code;
  const big = chalk.bgHex('#b7f36b').hex('#101512').bold(`  ${pretty.split('').join(' ')}  `);
  console.log();
  console.log(box([
    chalk.bold('Your pairing code'),
    '',
    big,
    '',
    muted(`For +${phoneNumber}`),
    '',
    `${accent('1.')} Open WhatsApp on that phone`,
    `${accent('2.')} Settings › Linked devices › Link a device`,
    `${accent('3.')} Tap ${chalk.bold('Link with phone number instead')}`,
    `${accent('4.')} Type the code above`,
    '',
    muted('The code expires in about a minute. A new one is'),
    muted('printed automatically if it runs out.'),
  ]));
  console.log();
}

export async function showQr(qr) {
  const art = await QRCode.toString(qr, { type: 'terminal', small: true });
  console.log();
  console.log(accent.bold('  Scan this QR code: WhatsApp › Settings › Linked devices › Link a device'));
  console.log(art);
}
