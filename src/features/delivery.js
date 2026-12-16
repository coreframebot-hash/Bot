import { WAMessageStatus } from 'baileys';

/**
 * WhatsApp can accept a message from sendMessage and reject it a moment later in the server ack
 * (for example error 405 for buttons it won't relay). That rejection only shows up as a
 * messages.update with status ERROR, so we watch the ids we care about here.
 */
const watchers = new Map(); // message id -> { onFail, onOk, timer }

export function watchDelivery(id, { onFail, onOk, timeoutMs = 45_000 }) {
  if (!id) return;
  const timer = setTimeout(() => watchers.delete(id), timeoutMs);
  timer.unref?.();
  watchers.set(id, { onFail, onOk, timer });
}

export function onMessagesUpdate(updates) {
  for (const { key, update } of updates) {
    const watcher = key?.id && watchers.get(key.id);
    if (!watcher || update?.status === undefined) continue;
    if (update.status === WAMessageStatus.ERROR) {
      watchers.delete(key.id);
      clearTimeout(watcher.timer);
      Promise.resolve(watcher.onFail?.(update.messageStubParameters?.[0])).catch(() => {});
    } else if (update.status >= WAMessageStatus.SERVER_ACK) {
      watchers.delete(key.id);
      clearTimeout(watcher.timer);
      Promise.resolve(watcher.onOk?.()).catch(() => {});
    }
  }
}
