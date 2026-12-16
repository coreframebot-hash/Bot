/**
 * Upload cache for Baileys (`mediaCache`). Media sent as { url } is uploaded once and reused,
 * so a carousel with ten banner cards uploads the banner only once.
 */
const TTL = 60 * 60 * 1000;
const entries = new Map(); // key -> { value, at }

export const mediaCache = {
  get(key) {
    const hit = entries.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > TTL) {
      entries.delete(key);
      return undefined;
    }
    return hit.value;
  },
  set(key, value) {
    entries.set(key, { value, at: Date.now() });
    if (entries.size > 200) entries.delete(entries.keys().next().value);
    return true;
  },
  del(key) {
    return entries.delete(key);
  },
  flushAll() {
    entries.clear();
  },
};
