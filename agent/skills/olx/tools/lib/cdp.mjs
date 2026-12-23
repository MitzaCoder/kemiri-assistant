import { managed, command, targets as listTargets, newPage, attachPipe } from '../../../chrome-cdp/lib/pipe.mjs';
/**
 * Minimal CDP client for the OLX skill.
 * Zero dependencies — Node 22+ native WebSocket + fetch.
 *
 * API: connect(opts) -> { send, on, onBinding, addBinding, evaluate,
 *                         waitForEvent, close, target }
 */

/** How long to wait for a tab opened by this client to reach its origin. */
const OPEN_TIMEOUT_MS = 20000;

/**
 * Connect to a Chrome tab via CDP WebSocket.
 * @param {object} opts
 * @param {number} [opts.port=9222] - Chrome debugging port
 * @param {number} [opts.tab=0] - Tab index (0-based)
 * @param {string} [opts.tabUrl] - Match tab by URL pattern instead of index
 * @param {string} [opts.openUrl] - Load this in a new tab when none matches tabUrl,
 *   instead of failing. Only used when openUrl is itself a match for tabUrl, so a
 *   custom --tab-url never gets answered with the wrong site.
 * @param {boolean} [opts.noOpen] - Never open a tab: fail when none matches
 * @returns {Promise<CDPConnection>} The connection, with `openedTab: true` when the
 *   tab is ours (callers that leave Chrome as they found it should `closeTab()`).
 */
export async function connect(opts = {}) {
  const port = opts.port ?? 9222;
  const tabIndex = opts.tab ?? 0;
  const tabUrl = opts.tabUrl ?? null;
  const openUrl = opts.noOpen ? null : (opts.openUrl ?? null);

  let target;
  let openedTab = false;

  if (openUrl && (!tabUrl || openUrl.includes(tabUrl))) {
    // Opening is cheap and it is the only way to be sure of the tab's origin,
    // so look for a match first and open only when there is none.
    const match = await findTab(port, tabUrl, { required: false });
    if (match) {
      target = match;
    } else {
      target = await openTab(port, openUrl, opts.timeout ?? OPEN_TIMEOUT_MS, tabUrl);
      openedTab = true;
    }
  } else {
    target = await pickTab(port, tabUrl, tabIndex, { openUrl });
  }

  const conn = await attach(target);
  if (openedTab) {
    conn.openedTab = true;
    conn.closeTab = () => closeTab(port, target.id);
  }
  return conn;
}

/** One of the open page targets, chosen by URL pattern or index. */
async function pickTab(port, tabUrl, tabIndex, { openUrl } = {}) {
  const match = await findTab(port, tabUrl, { required: true, openUrl });
  if (match) return match;
  const pages = await pageTargets(port);
  // Never fall back to another tab: that would hijack one of the user's.
  if (tabIndex >= pages.length) {
    throw new Error(`Tab index ${tabIndex} does not exist (${pages.length} open).`);
  }
  return pages[tabIndex];
}

async function findTab(port, tabUrl, { required, openUrl } = {}) {
  if (!tabUrl) return null;
  const pages = await pageTargets(port);
  const match = pages.find((p) => p.url.includes(tabUrl));
  if (match || !required) return match ?? null;
  if (pages.length === 0) {
    throw new Error(
      `No open page targets in Chrome, so none matching "${tabUrl}".` +
        `\nOpen one first (chrome-cdp: navigate.mjs <url> --new-tab).`
    );
  }
  const urls = pages.map((p) => `  - ${p.url}`).join('\n');
  // openUrl set but not usable here: say why we did not just open something.
  const notOpened =
    openUrl && !openUrl.includes(tabUrl)
      ? `\nNot opening ${openUrl} either: it does not match "${tabUrl}".`
      : '';
  throw new Error(
    `No tab matching "${tabUrl}" found. Open tabs:\n${urls}${notOpened}\n` +
      `Open such a tab first (chrome-cdp: navigate.mjs <url> --new-tab).`
  );
}

async function pageTargets(port) {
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
  return targets.filter((t) => t.type === 'page' && !t.url.includes('devtools://'));
}

/**
 * Open `url` in a new tab and wait until it settles on `expectUrl`.
 * Closes the tab again if it never gets there, so a dead domain cannot be left
 * behind as the only page target for whatever runs next.
 */
async function openTab(port, url, timeoutMs, expectUrl) {
  let target;
  if (managed) target = await newPage(url);
  else {
    let resp;
    try {
      // Chrome 111+ accepts PUT here.
      resp = await fetch(`http://localhost:${port}/json/new?${encodeURIComponent(url)}`, {
        method: 'PUT',
      });
    } catch (err) {
      throw new Error(`Could not open a tab at ${url} on localhost:${port}: ${err.message}`);
    }
    if (!resp.ok) throw new Error(`Could not open a tab at ${url}: HTTP ${resp.status}`);
    target = await resp.json();
  }

  try {
    await waitForOrigin(target, expectUrl ?? url, timeoutMs);
  } catch (err) {
    await closeTab(port, target.id).catch(() => {});
    throw new Error(`${err.message} (opened tab closed again)`);
  }
  return target;
}

/** Poll the new tab until its document is on `expect` and no longer loading. */
async function waitForOrigin(target, expect, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let conn = null;
  let last = 'no page yet';
  try {
    while (Date.now() < deadline) {
      try {
        if (!conn) conn = await attach(target);
        const res = await conn.evaluate(
          'JSON.stringify({ url: document.URL, state: document.readyState })',
          { returnByValue: true }
        );
        if (res?.result?.value) {
          const page = JSON.parse(res.result.value);
          last = `${page.state} ${page.url}`;
          if (page.url.includes(expect) && page.state !== 'loading') return;
        }
      } catch (err) {
        // The page can drop the session while committing a navigation: reconnect.
        last = err.message;
        conn?.close();
        conn = null;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Tab at ${expect} did not finish loading within ${timeoutMs}ms (last: ${last}).`);
  } finally {
    conn?.close();
  }
}

async function closeTab(port, targetId) {
  if (managed) return command("Target.closeTarget", { targetId });
  await fetch(`http://localhost:${port}/json/close/${targetId}`);
}

/** Open a CDP WebSocket session to a target taken from /json. */
async function attach(target) {
  const wsUrl = target.webSocketDebuggerUrl;
  if (!managed && !wsUrl) {
    throw new Error(
      `No WebSocket URL for tab "${target.title}". It may be attached to another debugger (DevTools open?).`
    );
  }

  const ws = managed ? await attachPipe(target) : new WebSocket(wsUrl);
  let msgId = 1;
  const pending = new Map();
  const listeners = new Map();
  const bindingCallbacks = new Map();

  ws.addEventListener('message', (event) => {
    const data = JSON.parse(event.data);
    if (data.id !== undefined && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(`CDP error [${data.error.code}]: ${data.error.message}`));
      else resolve(data.result);
    }
    if (data.method) {
      const cbs = listeners.get(data.method);
      if (cbs) for (const cb of cbs) cb(data.params);
      if (data.method === 'Runtime.bindingCalled') {
        const cbsForBinding = bindingCallbacks.get(data.params.name);
        if (cbsForBinding) for (const cb of cbsForBinding) cb(data.params.payload);
      }
    }
  });

  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (e) => reject(new Error(`WebSocket error: ${e.message || e}`)), { once: true });
  });

  function send(method, params = {}) {
    const id = msgId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  function on(eventName, callback) {
    if (!listeners.has(eventName)) listeners.set(eventName, new Set());
    listeners.get(eventName).add(callback);
    return () => listeners.get(eventName).delete(callback);
  }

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

  function onBinding(bindingName, callback) {
    if (!bindingCallbacks.has(bindingName)) bindingCallbacks.set(bindingName, new Set());
    bindingCallbacks.get(bindingName).add(callback);
    return () => bindingCallbacks.get(bindingName).delete(callback);
  }

  async function addBinding(name) {
    await send('Runtime.enable');
    await send('Runtime.addBinding', { name });
  }

  function evaluate(expression, opts = {}) {
    return send('Runtime.evaluate', {
      expression,
      returnByValue: opts.returnByValue ?? true,
      awaitPromise: opts.awaitPromise ?? false,
    });
  }

  function close() {
    // Drop pending requests so a closed tab cannot leave callers hanging.
    for (const { reject } of pending.values()) reject(new Error('CDP connection closed'));
    pending.clear();
    ws.close();
  }

  return { send, on, waitForEvent, onBinding, addBinding, evaluate, close, target };
}
