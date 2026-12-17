import 'dotenv/config';

const bool = (value, fallback) => {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
};

const digits = (value) => String(value || '').replace(/\D/g, '');

const ownerNumbers = String(process.env.OWNER_NUMBERS || process.env.OWNER_NUMBER || '2349031646071')
  .split(',')
  .map(digits)
  .filter(Boolean);

export const config = {
  botName: process.env.BOT_NAME || 'Coreframe',
  prefix: process.env.BOT_PREFIX || '.',
  ownerNumbers,
  authDirectory: process.env.BOT_AUTH_DIR || '.auth',
  dataDirectory: process.env.BOT_DATA_DIR || 'data',
  logLevel: process.env.BOT_LOG_LEVEL || 'warn',

  /** qr | pairing | ask (ask in the terminal when one is attached, otherwise QR) */
  loginMethod: (process.env.LOGIN_METHOD || 'ask').toLowerCase(),
  pairingNumber: digits(process.env.PAIRING_NUMBER),

  respondInGroups: bool(process.env.BOT_RESPOND_IN_GROUPS, true),
  groupButtons: bool(process.env.GROUP_BUTTONS, true),
  welcomeMessages: bool(process.env.WELCOME_MESSAGES, true),
  antiDelete: bool(process.env.ANTI_DELETE, true),

  dashboard: bool(process.env.DASHBOARD, true),
  dashboardHost: process.env.BOT_HOST || '127.0.0.1',
  dashboardPort: Number(process.env.PORT || process.env.BOT_PORT || 3000),

  /** Picture shown above the menu: a file path or an https link. Set to "none" to turn it off. */
  menuImage: process.env.MENU_IMAGE || 'assets/banner.jpg',

  apiBase: process.env.MEDIA_API_BASE || 'https://api.omegatech.app/api',
};
