import { createConnection } from 'node:net';
import { randomInt } from 'node:crypto';

export const managed = process.env.KEMIRI_ASSISTANT_BROWSER;
let pipe;
let nextId = randomInt(1, 1_000_000_000);
const pending = new Map();
const sessions = new Map();

// A fresh CLI can inherit late replies from the previous command. Match
// randomised request IDs and route events only to our flattened sessions.
function transport() {
  if (managed === 'unavailable') throw Error('Run the browser skill from the chat shell.');
  if (pipe) return pipe;
  const socket = (pipe = createConnection(managed));
  let buffer = '';
  let reason =
    'Chat browser disconnected. Check Chromium, bubblewrap and user namespaces on the server.';
  socket.setEncoding('utf8');
  socket.on('error', (err) => {
    reason += ` ${err.message}`;
  });
  socket.on('close', () => {
    for (const { reject } of pending.values()) reject(Error(reason));
    pending.clear();
    pipe = undefined;
  });
  socket.on('data', (chunk) => {
    const frames = (buffer + chunk).split('\0');
    buffer = frames.pop();
    for (const frame of frames) {
      let msg;
      try {
        msg = JSON.parse(frame);
      } catch {
        continue;
      } // tail of a previous event
      if (msg.notice) console.warn(msg.notice);
      if (msg.failure) {
        reason = msg.failure;
        socket.destroy();
        return;
      }
      if (msg.method) sessions.get(msg.sessionId)?.(msg);
      const request = pending.get(msg.id);
      if (!request) continue;
      pending.delete(msg.id);
      if (msg.error) request.reject(Error(msg.error.message));
      else request.resolve(msg.result);
    }
    if (!pending.size && !sessions.size) socket.unref();
  });
  return socket;
}

export function command(method, params = {}, sessionId) {
  const socket = transport();
  socket.ref();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

export async function targets() {
  const { targetInfos } = await command('Target.getTargets');
  return targetInfos.map((t) => ({ ...t, id: t.targetId }));
}

export async function newPage(url = 'about:blank') {
  const { targetId } = await command('Target.createTarget', { url });
  return { id: targetId, url, title: '' };
}

// Match the small part of WebSocket used by both existing CDP clients.
export async function attachPipe(target) {
  const { sessionId } = await command('Target.attachToTarget', {
    targetId: target.id,
    flatten: true,
  });
  const events = new EventTarget();
  const emit = (msg) =>
    events.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(msg) }));
  sessions.set(sessionId, emit);
  pipe.ref();
  return {
    addEventListener(name, fn) {
      if (name === 'open') queueMicrotask(fn);
      else events.addEventListener(name, fn);
    },
    send(data) {
      const { id, method, params } = JSON.parse(data);
      command(method, params, sessionId).then(
        (result) => emit({ id, result }),
        (err) => emit({ id, error: { code: -1, message: err.message } })
      );
    },
    close() {
      sessions.delete(sessionId);
      if (pipe) command('Target.detachFromTarget', { sessionId }).catch(() => {});
    },
  };
}
