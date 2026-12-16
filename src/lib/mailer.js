import nodemailer from 'nodemailer';

/**
 * Sends Coreframe's emails (login codes) through any SMTP account set in .env.
 * Gmail works: SMTP_HOST=smtp.gmail.com, SMTP_PORT=465, SMTP_USER=you@gmail.com and an
 * "app password" (Google account › Security › App passwords) as SMTP_PASS.
 */
const host = process.env.SMTP_HOST || '';
export const outbox = []; // only filled when SMTP_HOST=json (tests)

let transport = null;
if (host === 'json') transport = nodemailer.createTransport({ jsonTransport: true });
else if (host) {
  const port = Number(process.env.SMTP_PORT || 587);
  transport = nodemailer.createTransport({
    host,
    port,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}

export const mailEnabled = () => Boolean(transport);

export async function sendMail({ to, subject, text, html }) {
  if (!transport) throw new Error('Email is not set up (SMTP_HOST is empty).');
  const from = process.env.MAIL_FROM || process.env.SMTP_USER || 'Coreframe <no-reply@localhost>';
  const info = await transport.sendMail({ from, to, subject, text, html });
  if (host === 'json') outbox.push(JSON.parse(info.message));
  return info;
}
