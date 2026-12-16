import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { currentSession } from './session-context.js';

fs.mkdirSync(config.dataDirectory, { recursive: true });

/** Folder that holds a session's data files. The owner bot keeps the original data/ folder. */
export const sessionDataDirectory = (sessionId) =>
  sessionId === 'main' ? config.dataDirectory : path.join(config.dataDirectory, 'sessions', sessionId);

function load(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return structuredClone(fallback);
  }
}

function writer(file, getData) {
  let timer;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(getData(), null, 2));
      fs.renameSync(tmp, file);
    }, 200);
  };
}

/**
 * A JSON file shared by the whole app (payments, accounts), kept in memory and written back after
 * changes. Writes go to a temp file first so a crash cannot leave half a file behind.
 */
export function jsonStore(name, fallback = {}) {
  const file = path.join(config.dataDirectory, name);
  const store = { data: load(file, fallback) };
  store.save = writer(file, () => store.data);
  return store;
}

/**
 * Like jsonStore, but each bot session gets its own copy in its own folder. `data` and `save()`
 * always act on the session that is handling the current message.
 */
export function sessionStore(name, fallback = {}, migrate) {
  const copies = new Map(); // session id -> { data, save }
  const copyFor = (sessionId) => {
    let copy = copies.get(sessionId);
    if (!copy) {
      const file = path.join(sessionDataDirectory(sessionId), name);
      copy = { data: load(file, fallback) };
      copy.save = writer(file, () => copy.data);
      migrate?.(copy, sessionId);
      copies.set(sessionId, copy);
    }
    return copy;
  };
  return {
    get data() {
      return copyFor(currentSession().id).data;
    },
    save() {
      copyFor(currentSession().id).save();
    },
    forget(sessionId) {
      copies.delete(sessionId);
    },
  };
}

/**
 * An object whose properties are read from and written to the current session's copy, so code
 * can keep writing `botSettings.mode = 'private'`.
 */
export function sessionObject(store) {
  return new Proxy({}, {
    get: (_, key) => store.data[key],
    set: (_, key, value) => {
      store.data[key] = value;
      return true;
    },
    has: (_, key) => key in store.data,
    deleteProperty: (_, key) => delete store.data[key],
    ownKeys: () => Reflect.ownKeys(store.data),
    getOwnPropertyDescriptor: (_, key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(store.data, key);
      if (descriptor) descriptor.configurable = true;
      return descriptor;
    },
  });
}
