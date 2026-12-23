import { managed, targets as listTargets, newPage, attachPipe } from './pipe.mjs';
/**
 * Shared Chrome DevTools Protocol connection library.
 * Zero dependencies — uses Node 22+ native WebSocket and fetch.
 *
 * Usage:
 *   import { connect } from './cdp.mjs';
 *   const cdp = await connect({ port: 9222, tab: 0 });
 *   await cdp.send('Page.enable');
 *   cdp.on('Page.loadEventFired', (params) => { ... });
 *   const result = await cdp.send('Runtime.evaluate', { expression: '1+1' });
 *   cdp.close();
 */

/**
 * Connect to a Chrome tab via CDP WebSocket.
 * @param {object} opts
 * @param {number} [opts.port=9222] - Chrome debugging port
 * @param {number} [opts.tab=0] - Tab index (0-based)
 * @param {string} [opts.tabUrl] - Match tab by URL pattern instead of index
 * @param {boolean} [opts.newTab] - Open a fresh about:blank tab and connect to it
 * @returns {Promise<CDPConnection>}
 */
export async function connect(opts = {}) {
  const port = opts.port ?? 9222;
  const tabIndex = opts.tab ?? 0;
  const tabUrl = opts.tabUrl ?? null;

  if (opts.newTab) {
    if (managed) return attach(await newPage());
    // Chrome 111+ only accepts PUT here.
    const resp = await fetch(`http://localhost:${port}/json/new?about:blank`, { method: 'PUT' }).catch(
      (err) => {
        throw new Error(`Could not open a new tab via localhost:${port}: ${err.message}`);
      }
    );
    if (!resp.ok) throw new Error(`Could not open a new tab: HTTP ${resp.status}`);
    return attach(await resp.json());
  }

  // 1. Fetch debuggable targets
  let targets;
  if (managed) targets = await listTargets();
  else try {
    const resp = await fetch(`http://localhost:${port}/json`);
    targets = await resp.json();
  } catch (err) {
    throw new Error(
      `Could not connect to Chrome DevTools at localhost:${port}.\n` +
        `Make sure Chrome is running with: --remote-debugging-port=${port}\n` +
        `Details: ${err.message}`
    );
  }

  const pages = targets.filter((t) => t.type === 'page');
  if (pages.length === 0) {
    throw new Error('No open page targets found in Chrome.');
  }

  // 2. Select target
  let target;
  if (tabUrl) {
    target = pages.find((p) => p.url.includes(tabUrl));
    if (!target) {
      const urls = pages.map((p) => `  - ${p.url}`).join('\n');
      throw new Error(`No tab matching "${tabUrl}" found. Open tabs:\n${urls}`);
    }
  } else {
    if (tabIndex >= pages.length) {
      // Never fall back to another tab: that would hijack one of the user's.
      throw new Error(
        `Tab index ${tabIndex} does not exist (${pages.length} open). Use --new-tab to open one.`
      );
    }
    target = pages[tabIndex];
  }
  return attach(target);
}

/** Open a CDP WebSocket session to a target from /json. */
async function attach(target) {
  const wsUrl = target.webSocketDebuggerUrl;
  if (!managed && !wsUrl) {
    throw new Error(
      `No WebSocket URL for tab "${target.title}". It may be attached to another debugger (DevTools open?).`
    );
  }

  // 3. Connect WebSocket
  const ws = managed ? await attachPipe(target) : new WebSocket(wsUrl);
  let msgId = 1;
  const pending = new Map(); // id → { resolve, reject }
  const listeners = new Map(); // eventName → Set<callback>

  ws.addEventListener('message', (event) => {
    const data = JSON.parse(event.data);

    // Response to a command
    if (data.id !== undefined && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) {
        reject(new Error(`CDP error [${data.error.code}]: ${data.error.message}`));
      } else {
        resolve(data.result);
      }
    }

    // Event
    if (data.method) {
      const cbs = listeners.get(data.method);
      if (cbs) {
        for (const cb of cbs) cb(data.params);
      }
    }
  });

  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (e) => reject(new Error(`WebSocket error: ${e.message || e}`)), {
      once: true,
    });
  });

  /** Send a CDP command and await the result. */
  function send(method, params = {}) {
    const id = msgId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Subscribe to a CDP event. Returns an unsubscribe function. */
  function on(eventName, callback) {
    if (!listeners.has(eventName)) listeners.set(eventName, new Set());
    listeners.get(eventName).add(callback);
    return () => listeners.get(eventName).delete(callback);
  }

  /** Wait for a single occurrence of an event. */
  function waitForEvent(eventName, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timeout waiting for ${eventName} after ${timeoutMs}ms`));
      }, timeoutMs);
      const off = on(eventName, (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      });
    });
  }

  /** Enable multiple CDP domains at once. */
  async function enableDomains(...domains) {
    await Promise.all(domains.map((d) => send(`${d}.enable`)));
  }

  function close() {
    ws.close();
  }

  return {
    send,
    on,
    waitForEvent,
    enableDomains,
    close,
    target, // { url, title, id, ... }
  };
}

// ── Shared CLI helpers ──────────────────────────────────────────────

/**
 * Parse common CLI flags: --port, --tab, --tab-url, --new-tab, --timeout, --duration, --json
 * Plus any extra flags defined by the caller.
 * Returns { positional: string[], flags: Record<string, string|boolean> }
 */
export function parseArgs(argv, extraFlags = {}) {
  const args = argv.slice(2);
  const flags = {};
  const positional = [];

  // Built-in flags that take a value
  const valueFlags = new Set([
    'port',
    'tab',
    'tab-url',
    'timeout',
    'duration',
    ...Object.keys(extraFlags).filter((k) => extraFlags[k] === 'value'),
  ]);
  // Built-in boolean flags
  const boolFlags = new Set([
    'json',
    'help',
    'new-tab',
    ...Object.keys(extraFlags).filter((k) => extraFlags[k] === 'bool'),
  ]);

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const name = arg.slice(2);
      if (boolFlags.has(name)) {
        flags[name] = true;
      } else if (valueFlags.has(name) && i + 1 < args.length) {
        flags[name] = args[++i];
      } else if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        // Unknown flag — treat as value flag
        flags[name] = args[++i];
      } else {
        flags[name] = true;
      }
    } else {
      positional.push(arg);
    }
  }

  return { positional, flags };
}

/** Get CDP connect options from parsed flags. */
export function connectOpts(flags) {
  return {
    port: flags.port ? parseInt(flags.port, 10) : 9222,
    tab: flags.tab !== undefined ? parseInt(flags.tab, 10) : 0,
    tabUrl: flags['tab-url'] || null,
    newTab: flags['new-tab'] === true,
  };
}

/** Truncate a string to maxLen, adding "…" if truncated. */
export function truncate(str, maxLen = 2000) {
  if (!str || str.length <= maxLen) return str;
  return str.slice(0, maxLen) + '… (truncated)';
}

/** Format a timestamp. */
export function ts(timestamp) {
  const d = timestamp ? new Date(timestamp) : new Date();
  return d.toLocaleTimeString('en-GB', { hour12: false, fractionalSecondDigits: 3 });
}
