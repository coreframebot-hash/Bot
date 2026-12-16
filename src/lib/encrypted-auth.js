import crypto from 'node:crypto';
import fs from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { BufferJSON, initAuthCreds, proto } from 'baileys';

/**
 * WhatsApp login files for customer bots, encrypted on disk with AES-256-GCM.
 *
 * Works like Baileys' useMultiFileAuthState (one file per key, atomic writes through a temp file),
 * but every file is encrypted with a key derived from SESSION_SECRET. Someone who copies the
 * sessions/ folder without the secret cannot take over a customer's WhatsApp.
 */

const MAGIC = 'CFE1';
let cachedKey;

/** The encryption key. Uses SESSION_SECRET, or a random secret saved once in data/.session-secret. */
export function sessionKey(dataDirectory) {
  if (cachedKey) return cachedKey;
  let secret = process.env.SESSION_SECRET;
  if (!secret) {
    const file = path.join(dataDirectory, '.session-secret');
    try {
      secret = fs.readFileSync(file, 'utf8').trim();
    } catch {
      secret = crypto.randomBytes(32).toString('base64url');
      fs.mkdirSync(dataDirectory, { recursive: true });
      fs.writeFileSync(file, secret, { mode: 0o600 });
      console.warn(`  ! SESSION_SECRET is not set. A random one was saved in ${file}. Back it up: without it, customer logins cannot be read.`);
    }
  }
  cachedKey = crypto.scryptSync(secret, 'coreframe-session-files', 32);
  return cachedKey;
}

function encrypt(key, text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from(MAGIC), iv, cipher.getAuthTag(), body]);
}

function decrypt(key, raw) {
  if (raw.subarray(0, 4).toString() !== MAGIC) throw new Error('not an encrypted session file');
  const iv = raw.subarray(4, 16);
  const tag = raw.subarray(16, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]).toString('utf8');
}

const fixFileName = (file) => file.replace(/\//g, '__').replace(/\\/g, '__').replace(/:/g, '-');

// One write at a time per file
const locks = new Map();
async function withLock(file, fn) {
  const previous = locks.get(file) ?? Promise.resolve();
  let release;
  const current = new Promise((resolve) => (release = resolve));
  const chain = previous.then(() => current);
  locks.set(file, chain);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(file) === chain) locks.delete(file);
  }
}

export async function useEncryptedAuthState(folder, key) {
  await mkdir(folder, { recursive: true, mode: 0o700 });

  const fileFor = (name) => path.join(folder, `${fixFileName(name)}.enc`);

  const read = (name) =>
    withLock(fileFor(name), async () => {
      let raw;
      try {
        raw = await readFile(fileFor(name));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      return JSON.parse(decrypt(key, raw), BufferJSON.reviver);
    });

  const write = (name, value) =>
    withLock(fileFor(name), async () => {
      const file = fileFor(name);
      await writeFile(`${file}.tmp`, encrypt(key, JSON.stringify(value, BufferJSON.replacer)), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
    });

  const remove = (name) =>
    withLock(fileFor(name), () => unlink(fileFor(name)).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    }));

  const creds = (await read('creds')) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        async get(type, ids) {
          const data = {};
          await Promise.all(ids.map(async (id) => {
            let value = await read(`${type}-${id}`);
            if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
            if (value !== null && value !== undefined) data[id] = value;
          }));
          return data;
        },
        async set(data) {
          for (const type in data) {
            for (const id in data[type]) {
              const value = data[type][id];
              if (value) await write(`${type}-${id}`, value);
              else await remove(`${type}-${id}`);
            }
          }
        },
        async clear() {
          const entries = await readdir(folder).catch(() => []);
          await Promise.all(entries.filter((f) => !f.startsWith('creds.')).map((f) => unlink(path.join(folder, f)).catch(() => {})));
        },
      },
    },
    saveCreds: () => write('creds', creds),
  };
}

/** True when a folder holds a finished WhatsApp link (without starting a connection). */
export async function isLinked(folder, key) {
  try {
    const raw = await readFile(path.join(folder, 'creds.enc'));
    return Boolean(JSON.parse(decrypt(key, raw), BufferJSON.reviver).registered);
  } catch {
    return false;
  }
}

export const deleteAuthFolder = (folder) => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
