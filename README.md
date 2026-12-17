# Coreframe WhatsApp Bot

**Your WhatsApp, your rules.**

Coreframe is a command-first WhatsApp bot built with Node.js and [Baileys](https://github.com/WhiskeySockets/Baileys) 7.2.2. It has 188 commands in 11 categories, one bot per paying customer (each on their own number), WhatsApp buttons in groups, a clean text menu in private chats, anti-spam, anti-delete and a polished login with a pairing code or a QR code.

## Requirements

- Node.js 20 or newer
- A WhatsApp account to link as a companion device

## Get started

```bash
npm install
cp .env.example .env     # optional: set your owner number, prefix and more
npm start
```

When the bot starts without a saved session, it asks how to link:

```
╭─────────────────────────────────────────────────────────────╮
│  How do you want to link this bot?                          │
│                                                             │
│  1  Pairing code  — type an 8-character code on your phone  │
│  2  QR code       — scan with your phone camera             │
╰─────────────────────────────────────────────────────────────╯
```

- **Pairing code:** type your number with the country code (for example `2349031646071`). The bot prints a code in a box. On your phone, open **WhatsApp › Settings › Linked devices › Link a device › Link with phone number instead** and type it. If the code runs out, a new one is printed automatically.
- **QR code:** scan the QR printed in the terminal.

This terminal login is for **your own owner bot**. Customers link their own numbers on the website (see below).

On a host with no keyboard input (a panel, pm2, Docker), set `LOGIN_METHOD=pairing` and `PAIRING_NUMBER=...` in `.env`, then read the code from the logs.

The session is saved in `.auth/`, so the bot does not ask again after a restart. Keep that folder private. If WhatsApp logs the device out, the bot clears `.auth/` and offers a fresh login by itself.

### Reconnects

| What happened | What the bot does |
| --- | --- |
| Network drop or WhatsApp hiccup | Reconnects with backoff: 1 s, 2 s, 4 s … up to 30 s |
| Just linked (restart required) | Reconnects at once |
| Login code expired | Gets a fresh QR or pairing code |
| Logged out from the phone | Clears `.auth/` and starts a new login |
| Another copy opened the same session | Stops, and tells you to close the other copy |

## Website and paid access

The website (`http://127.0.0.1:3000` by default) is now behind a paywall:

1. Visitors see the Coreframe Technologies™ page with **Pay with Flutterwave** (₦2,000 for 30 days). The button opens your Flutterwave payment link.
2. After paying, Flutterwave sends them back to `/payment/callback`. The server then asks Flutterwave's API whether that transaction really succeeded, for at least ₦2,000 in NGN, before it opens the dashboard. A "success" page in the browser is never trusted on its own.
3. The Flutterwave webhook (`/api/flutterwave/webhook`) records payments too, in case someone closes the page before the redirect. It checks Flutterwave's signature or secret hash, then re-checks the transaction with the API.
4. Access belongs to the **email they paid with**, not their phone or browser. On a new device they use **Already paid?** with that email and the transaction ID from their receipt. Paying again before expiry adds 30 days on top. The same transaction never counts twice.
5. **Already have a referral code?** asks for an email and the code. The right code (`REFERRAL_CODE`, default `201222`) creates a new account on that email for `REFERRAL_ACCESS_DAYS` and shows an **account key** (`CF-XXXX-XXXX-XXXX`) once, which they use with **Already paid?** on other devices. A code can't open an email that already has an account, so nobody can use the code to get into a paying customer's account. Three wrong codes lock that browser; ten wrong codes from one network pause it for a day.

### Hosting the website and bots together

Run the app as one persistent Node.js service with Node 20 or newer and the start command `npm start`. This starts the website, restores eligible customer bots, and starts the owner WhatsApp bot in the same process. If the dashboard cannot bind its host or port, startup now fails visibly instead of leaving the bot running with the website unavailable.

Set these hosting environment values:

- `DASHBOARD=true` (the default) and `BOT_HOST=0.0.0.0` so the hosting provider can reach the website.
- Let the provider supply `PORT`; the app uses it automatically. `BOT_PORT` is only used when `PORT` is not set.
- `TRUST_PROXY=true` when HTTPS is terminated by the hosting provider's reverse proxy, and set `PUBLIC_URL=https://your-domain` for renewal links.
- Use a persistent writable volume for `BOT_AUTH_DIR`, `BOT_DATA_DIR`, and `SESSIONS_DIR`. These hold the owner's WhatsApp login, customer logins, subscriptions, and session encryption key. Back up `SESSION_SECRET` and keep it unchanged across restarts/deploys.
- Configure `FLW_SECRET_KEY`, `FLW_SECRET_HASH`, and the Flutterwave redirect/webhook URLs for payments. Set up `SMTP_*` if email login verification is enabled.

The customer connection page is served after a payment is verified or a referral code is accepted (and any required email login is completed). The customer then chooses **QR code** or **Pairing code** on that page; the QR/code is delivered through the website's live connection. The owner bot's own first-login QR or pairing code appears in the host logs, and can be configured with `LOGIN_METHOD` and `PAIRING_NUMBER`.

## Customer bots (one bot per customer)

Every paying account gets **its own bot on its own WhatsApp number**:

1. After paying, the customer opens **My WhatsApp bot** on the website and picks **Pairing code** (type their number, then enter the code under Linked devices › Link with phone number) or **QR code**. Coreframe never asks for their WhatsApp password or SMS code.
2. Their bot starts at once and answers commands like your owner bot. They are the owner of their own bot (`.mode`, `.ban`, `.antideletedm` and so on); you have no owner rights on it, and owner-only business commands (`.payments`, `.resettries`, `.customers`) only work on your bot.
3. Each bot keeps its own settings, bans, games and anti-delete memory in `data/sessions/<id>/`, so customers never see each other's data.
4. Login files are kept in `sessions/<id>/`, **encrypted** with `SESSION_SECRET` (AES-256-GCM). Set `SESSION_SECRET` in `.env` to a long random value and back it up: without it, every customer has to link again. If it is not set, one is generated in `data/.session-secret`.
5. When a subscription ends, the bot sends the customer a "paused, renew at …" message in their own chat and stops. The login is kept, so renewing switches it back on by itself, on every device.
6. The customer can **Unlink** (logs the bot out of WhatsApp and deletes the login) and **Sign out other devices** (logs every other browser out of their account). Removing the bot from Linked devices on the phone also unlinks it.
7. A number can only be linked to one account. `MAX_SESSIONS` (default 25) limits how many customer bots run at once; each bot uses roughly 50–100 MB of memory, so raise it only on a bigger server.
8. The dashboard has **Connection**, **Guide & security**, and **Admin** categories. The owner can unlock Admin with `ADMIN_PIN` to see customer bots and temporarily disconnect or reconnect a linked bot without deleting its WhatsApp login. Reconnect is available only while that account's subscription is active.

`.customers` on your owner bot lists every customer bot with its number, state and days left.

### Email login codes

Set the `SMTP_*` lines in `.env` (a Gmail account with an app password works) and the site logs people in with a **6-digit code sent to their email**:

- **Log in with email** on the paywall sends a code (10 minutes, one use, 5 wrong tries cancel it, at most 5 codes an hour, 45 s between codes). Emails without an account get the same answer and no email, so the page can't be used to find customers.
- Paying into an email that **already has an account** does not log the payer in; the code goes to that email. So does "Paid but can't get in?" with a transaction ID.
- The **referral code** sends a code to the email before the account is opened, so nobody can claim someone else's email.

Without `SMTP_HOST` the site still works the old way (transaction ID or account key), but then anyone who pays ₦2,000 with a customer's email can get into that account, so set up email before going live.

### When the Flutterwave account isn't yours

If the payment link belongs to a parent's Flutterwave account, only that account holder can give the server its secret key (`FLW_SECRET_KEY`), set the webhook hash and set the redirect URL. They should type the key into the server's `.env` themselves; it should never be sent in a chat or message. Until then, activate customers by hand:

```
.grant customer@gmail.com 30
```

on your owner bot, after you've seen their ₦2,000 arrive. Like every secret command, it asks for the admin password first. It adds 30 days (or the number you type) to that email's account and tells you how they log in: by email code, or with the account key it shows you when email isn't set up.

**Setup in Flutterwave** (needs your Flutterwave account, which a parent or guardian may need to help verify):

- Settings › API keys: copy the **secret key** into `FLW_SECRET_KEY` in `.env`. Never share it or put it on GitHub.
- Settings › Webhooks: set the URL to `https://YOUR-SITE/api/flutterwave/webhook`, choose a secret hash, and put the same value in `FLW_SECRET_HASH`.
- Edit your payment link and set its **redirect URL** to `https://YOUR-SITE/payment/callback`.

Until `FLW_SECRET_KEY` is set, payments can't be confirmed and the site says so; the referral code still works. To put the site online, run it on a host with HTTPS, set `BOT_HOST=0.0.0.0`, and set `TRUST_PROXY=true` when it sits behind a proxy.

Owner WhatsApp commands: `.payments` shows active and expired subscriptions, total received and the latest payments; `.resettries` unlocks browsers that used up their referral tries. Records are kept in `data/access.json`.

## Secret owner commands

`.grant`, `.payments`, `.customers` and `.resettries` are secret: they are not in any menu or in `.help`, and they do nothing for anyone except you on your owner bot (customer bots don't have them at all). Send `.hidden` to list them. Change `ADMIN_PIN` from its default before using the website Admin controls; website admin sessions expire after eight hours.

Every secret command, `.hidden` included, asks for the admin password (`ADMIN_PIN` in `.env`, default `2483`) before it runs. Reply with the password within 60 seconds; the bot deletes your password message from the chat. Three wrong passwords lock the secret commands for 15 minutes. Change the default password in `.env`.

## Security

**Website**
- Payments, logins, referral codes and every bot action are checked on the server. Nothing in the browser can grant access.
- Strict security headers on every page: a Content Security Policy with a fresh nonce per page (injected scripts can't run), no framing, no MIME sniffing, no referrer, HSTS over HTTPS.
- Form posts and the live bot connection are only accepted from the site's own pages, so another site can't act with a visitor's login.
- Rate limits: 240 requests a minute per address for the site, 20 a minute for logins and codes, plus the referral code's try limits.
- Errors and unknown pages return plain "Not found" / "Something went wrong" with no stack traces or server details.
- **Developer tools guard** (`public/guard.js`): F12, Ctrl+Shift+I/J/C, Ctrl+U and right-click are blocked, the console prints nothing, and if developer tools are opened anyway the page hides itself, drops its live connection and shows "Close developer tools to continue". It reloads once they are closed. This only slows people down. Anyone can still read what their own browser downloads, which is why nothing secret is ever sent to the browser.

**Bot: Coreframe users are protected from each other**
- Before `.kick`, `.demote`, `.warn`, `.ban` and `.block` run, the bot checks that it is connected to WhatsApp and checks every target: a typed number must be in the group (or on WhatsApp, in private chats).
- Anyone whose number runs Coreframe (your owner bot, your owner number and every linked customer bot) can't be kicked, demoted, warned, banned or blocked by another customer's bot, and anti-link won't remove their messages. The bot replies "🛡️ @user uses Coreframe, so Coreframe won't remove them." Only you, on your owner bot, can override this.

## Menus and buttons

- **In groups**, `.menu` sends a **carousel**: one swipeable card per category, each with the banner and an *Open* button. Tapping *Open* sends that category as its own carousel, with its commands spread over cards and an *All categories* button on each. If WhatsApp rejects the carousel (error 405 in the log), the bot notices within seconds and sends the text menu instead, so the menu never silently disappears.
- **In private chats**, `.menu` sends a boxed text menu of every command. `.menu group`, `.menu tools` and so on show one category with descriptions. `.help <command>` explains one command.
- **Owner:** `.menustyle` shows whether WhatsApp rejected the carousel in this group; `.menustyle text` switches groups to the text menu, `.menustyle carousel` switches back.

Buttons use Baileys 7's own interactive message support (`interactive.nativeFlow`), which adds the `<biz>` node WhatsApp requires. Set `GROUP_BUTTONS=false` to use the text menu everywhere.

## Commands

| Category | Count | Examples |
| --- | --- | --- |
| 🏠 Main | 12 | menu, help, ping, alive, stats, owner, setprefix, cooldowns |
| 👥 Group | 37 | kick, add, promote, demote, tagall, hidetag, close/open, lock/unlock, link, revoke, setname, setdesc, setgpp, disappear, delete, pin, poll, requests, approve, reject, warn, antilink, antidelete, welcome, goodbye, botmute |
| 👑 Owner | 16 | ban, unban, banlist, floodstats, mode, block, join, leave, listgroups, broadcast, setbio, setbotname, setbotpp, restart |
| 📥 Download | 9 | play (music), video, tiktok, ig, fb, yt, webzip, waptrick, wapdl |
| 🎨 Media | 14 | sticker, scircle, toimg, blur, grayscale, invert, sepia, pixelate, qr, getpp |
| 🧰 Tools | 23 | proxy (fetch any media link), calc, password, base64, binary, hash, morse, roman, time, remind, bmi, age, temp, color, shorten |
| 🤖 AI & Movies | 5 | ai (ask anything), chatbot on/off, imagine (image from a prompt), movie (search with stream links), animedl |
| 🔎 Search | 15 | whois (profile info from a tag, reply or number), checknumber, weather, wiki, define, github, npm, crypto, currency, ip, country, pokemon, anime, bible, lyrics |
| ✍️ Text | 24 | bold, italic, mono, script, bubble, smallcaps, fancy, upsidedown, mock, clap, strike |
| 🎉 Fun | 21 | 8ball, coinflip, dice, rps, ship, truth, dare, joke, fact, quote, riddle, wyr, cat, dog, meme |
| 🎮 Games | 6 | guess, mathquiz, scramble, trivia, ttt (tic-tac-toe), stopgame |

Send `.menu` for the full list.

## Protection

- **Flood limit:** 10 commands per 8 seconds per person per chat, then a 15-second pause. The bot warns once and then stays quiet, so a spammer cannot make the bot spam.
- **Global limit:** 30 commands per 8 seconds across the whole bot.
- **Cooldowns:** heavy commands such as downloads and stickers have a short per-person cooldown. `.cooldowns` shows yours.
- **Auto-ban:** 5 flood strikes and the person is banned. Bans are saved in `data/bans.json`. The owner can `.ban`, `.unban` and `.banlist`.
- **Owner bypass:** owner numbers (`OWNER_NUMBERS`) and the linked account itself skip every limit.
- **Private mode:** `.mode private` makes the bot answer only the owner.

## Anti-delete

When someone deletes a message in a group with anti-delete on, the bot re-posts it with who sent it, who deleted it and when. Text is shown inline; images, videos, voice notes, stickers and documents are forwarded back. Edited messages show the before and after text. View-once messages are never restored.

Deleted private messages are sent only to the bot's own chat ("Message yourself"), never back to the other person. Turn that off with `.antideletedm off`.

Messages are kept in memory only (up to 3,000 messages, for 3 hours) and never written to disk.

## Configuration

All settings live in `.env`; see `.env.example`. Your owner bot's per-group settings (anti-link, anti-delete, welcome text, warnings) and per-user prefixes are saved in `data/`; each customer bot has its own copy in `data/sessions/<id>/`. Accounts are in `data/customers.json` and payments in `data/access.json`. Back up `data/`, `sessions/` and your `SESSION_SECRET` together.

## Project structure

```text
src/
├── index.js              # Startup and the owner bot's terminal login
├── bot.js                # One WhatsApp connection with reconnects (owner and customer bots)
├── sessions.js           # Customer bots: link, pause, resume, unlink
├── session-context.js    # Which bot is handling the current message
├── config.js             # Settings from .env
├── terminal.js           # Banner, boxes, prompts, pairing code display
├── dashboard.js          # Website: paywall, payments, customers' bot page
├── message-handler.js    # Parses commands and button taps, checks permissions
├── menu.js               # Text menus and group button menus
├── protection.js         # Flood limits, cooldowns, bans
├── settings.js           # Group and bot settings saved in data/
├── store.js              # Small JSON file store (shared, or one copy per bot)
├── features/
│   ├── access.js         # Subscriptions, Flutterwave checks, referral code
│   ├── anti-delete.js    # Restores deleted and edited messages
│   └── group-events.js   # Welcome and goodbye messages
├── commands/             # One file per category; add commands with define()
└── lib/                  # Helpers (HTTP, text, JIDs)
```

### Adding a command

```js
// src/commands/fun.js
define({
  name: 'hello',
  category: 'fun',
  usage: '[name]',
  description: 'Says hello.',
  run: (ctx) => ctx.reply(`👋 Hello ${ctx.text || ctx.pushName}!`),
});
```

It shows up in the menus and in `.help` automatically. Options: `aliases`, `groupOnly`, `adminOnly`, `botAdmin`, `ownerOnly`, `mainOnly` (only on your owner bot, hidden from customer bots).

## Online services (Omegatech)

AI, image generation, movies, play, anime downloads, Waptrick, webzip, the welcome card and extra `.whois` details use the Omegatech API at `MEDIA_API_BASE` (`https://api.omegatech.app/api`). All endpoint paths and query names are in one place, `src/lib/omegatech.js`, so if Omegatech renames something it is a one-line fix there. If a media link can't be fetched by WhatsApp directly, the bot retries it through Omegatech's media proxy, and finally sends the link as text.

- **Chatbot:** `.chatbot on` in a private chat makes the bot answer every normal message. In a group (admins only), it answers when someone tags the bot or replies to it.
- **Welcome cards:** new members get a card made by the welcome-card API. It uses their profile photo (or an initials avatar if it's hidden) and the group photo as background, so the API always receives real images. Set `WELCOME_BACKGROUND` to an image link to use your own background. Admins can preview it with `.testwelcome` and `.testgoodbye`. If the card fails, the bot sends the profile photo or plain text instead.
- **Image cards:** `.ping`, `.alive`, `.about`, `.uptime` and `.stats` show their message on the banner image, with plain text as the fallback.

## Notes

- Animated stickers from videos and sticker pack names are not supported yet (they need ffmpeg and WebP metadata tools).
- Baileys is an unofficial WhatsApp Web client and is not affiliated with WhatsApp. Bulk messaging can get a number banned, so `.broadcast` sends slowly. Use the bot responsibly and follow WhatsApp’s terms.
