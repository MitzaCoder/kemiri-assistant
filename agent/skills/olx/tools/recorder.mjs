#!/usr/bin/env node
/**
 * OLX session recorder — watches everything the user does on olx.ro so we can
 * reverse-engineer the site's behavior and turn it into a reusable skill.
 *
 * Captures into a JSONL log:
 *   - network requests (method, URL, type, status) via CDP Network domain
 *   - request/response payloads for olx API calls, captured IN-PAGE by
 *     wrapping window.fetch and XMLHttpRequest (more reliable than
 *     Network.getResponseBody, which hangs when a second debugger attaches)
 *   - page navigations (full reloads + SPA in-page navigations)
 *   - console messages and uncaught exceptions
 *   - user interactions: clicks on links/buttons, scroll events
 *
 * Usage:
 *   node recorder.mjs --out /tmp/olx-session-<ts>.jsonl
 *   # ... user browses OLX ...
 *   # press Ctrl+C (SIGINT) to stop and print a summary
 *
 * Flags:
 *   --port <port>      Chrome debugging port (default 9222)
 *   --tab-url <pat>    tab URL pattern (default "olx.ro")
 *   --out <path>       log file path (default /tmp/olx-session-<ts>.jsonl)
 *   --max-body <n>     max chars per captured payload (default 100000)
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { connect } from './lib/cdp.mjs';
import { OLX_HOME } from './lib/olx.mjs';

function parseArgs(argv) {
  const opts = { port: 9222, tabUrl: 'olx.ro', maxBody: 100000, noOpen: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') opts.port = Number(argv[++i]);
    else if (a === '--tab-url') opts.tabUrl = argv[++i];
    else if (a === '--no-open') opts.noOpen = true;
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--max-body') opts.maxBody = Number(argv[++i]);
    else if (a === '--help') {
      console.log(
        'Usage: node recorder.mjs [--port 9222] [--tab-url olx.ro] [--out FILE] [--max-body N] [--no-open]'
      );
      process.exit(0);
    }
  }
  return opts;
}

const opts = parseArgs(process.argv);
const outFile = opts.out || `/tmp/olx-session-${Date.now()}.jsonl`;
mkdirSync(dirname(resolve(outFile)), { recursive: true });

// ---------------------------------------------------------------- state
const reqMap = new Map(); // requestId -> {url, method, type}
let totalEvents = 0;
let startedAt = Date.now();

function log(kind, data) {
  const line = JSON.stringify({ ts: Date.now() - startedAt, kind, ...data });
  appendFileSync(outFile, line + '\n');
  totalEvents++;
}

/** Should we capture the body of this URL? (skip ads/tracking noise) */
function wantBody(url) {
  return /olx\.ro|olx\.org|olxcdn|graphql|ads\.olx/.test(url) && !/pagead|googlesyndication|doubleclick|sentry|braze|nr-data|btloader|jsdelivr|imasdk|adtrafficquality|facebook/.test(url);
}

// ---------------------------------------------------------------- connect
let cdp;
try {
  cdp = await connect({ port: opts.port, tabUrl: opts.tabUrl, openUrl: OLX_HOME, noOpen: opts.noOpen });
} catch (err) {
  console.error('❌ Failed to connect to Chrome tab:', err.message);
  process.exit(1);
}
console.log(`🎥 Recording OLX session → ${outFile}`);
console.log(`   Tab: "${cdp.target.title}" (${cdp.target.url})`);
console.log('   Perform your browsing flow now. Ctrl+C when done.\n');

// ---------------------------------------------------------------- domains
await cdp.send('Network.enable');
await cdp.send('Page.enable');
await cdp.send('Runtime.enable');

// ---------------------------------------------------------------- network (URLs + status only)
cdp.on('Network.requestWillBeSent', (p) => {
  const type = p.type || 'other';
  const url = p.request.url;
  const isOlx = url.includes('olx.ro') || url.includes('olx.org') || url.includes('olxcdn');
  const skip = !isOlx && !['Document', 'XHR', 'Fetch'].includes(type);
  if (!skip) {
    reqMap.set(p.requestId, { url, method: p.request.method, type });
    log('req', {
      url,
      method: p.request.method,
      type,
      postData: p.request.postData ? String(p.request.postData).slice(0, 20000) : undefined,
    });
  }
});

cdp.on('Network.responseReceived', (p) => {
  const info = reqMap.get(p.requestId);
  if (!info) return;
  const { status, mimeType } = p.response;
  log('resp', { url: info.url, status, mime: mimeType, type: info.type });
});

// ---------------------------------------------------------------- navigation
cdp.on('Page.frameNavigated', (p) => {
  if (p.frame.parentId) return; // only top frame
  log('nav', { type: 'full', url: p.frame.url });
  injectPageProbes(); // page JS was destroyed — re-inject wrappers
});

cdp.on('Page.navigatedWithinDocument', (p) => {
  log('nav', { type: 'spa', url: p.url });
});

// ---------------------------------------------------------------- console / exceptions
cdp.on('Runtime.consoleAPICalled', (p) => {
  const text = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 500);
  log('console', { level: p.type, text });
});

cdp.on('Runtime.exceptionThrown', (p) => {
  const e = p.exceptionDetails;
  const text = (e.exception?.description || e.text || '').slice(0, 1000);
  log('exception', { text, line: e.lineNumber, col: e.columnNumber, url: e.url });
});

// ---------------------------------------------------------------- page probes (fetch/XHR wrap + interactions)
async function injectPageProbes() {
  try {
    await cdp.evaluate(`
      (function () {
        var cap = ${opts.maxBody};
        var want = function (u) { return /olx\\.ro|olx\\.org|olxcdn|graphql/.test(u) && !/pagead|googlesyndication|sentry|braze|nr-data|btloader|jsdelivr|imasdk|adtrafficquality/.test(u); };
        var sendProbe = function (obj) {
          if (typeof __probe === 'function') {
            try { __probe(JSON.stringify(obj)); } catch (e) {}
          }
        };

        // --- wrap fetch ---
        if (!window.__olxFetcherWrapped) {
          window.__olxFetcherWrapped = true;
          var origFetch = window.fetch.bind(window);
          window.fetch = function () {
            var args = arguments;
            var url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
            var method = (args[1] && args[1].method) || 'GET';
            var body = args[1] && args[1].body ? String(args[1].body).slice(0, 20000) : undefined;
            var p = origFetch.apply(this, args);
            if (want(url)) {
              sendProbe({ kind: 'apireq', url: url, method: method, body: body });
              p.then(function (resp) {
                try {
                  resp.clone().text().then(function (text) {
                    sendProbe({ kind: 'apiresp', url: url, method: method, status: resp.status, body: text.length > cap ? text.slice(0, cap) + '\\n…[TRUNCATED]' : text });
                  }).catch(function () {});
                } catch (e) {}
              }).catch(function () {});
            }
            return p;
          };
        }

        // --- wrap XMLHttpRequest ---
        if (!window.__olxXhrWrapped) {
          window.__olxXhrWrapped = true;
          var OrigXHR = window.XMLHttpRequest;
          function PatchedXHR() {
            var xhr = new OrigXHR();
            var urlStr = '';
            var method = '';
            var match = false;
            xhr.addEventListener('load', function () {
              if (match) {
                sendProbe({ kind: 'apiresp', url: urlStr, method: method, status: xhr.status, body: (xhr.responseText || '').length > cap ? (xhr.responseText || '').slice(0, cap) + '\\n…[TRUNCATED]' : (xhr.responseText || '') });
              }
            });
            var origOpen = xhr.open;
            xhr.open = function () {
              method = arguments[0];
              urlStr = String(arguments[1] || '');
              match = want(urlStr);
              return origOpen.apply(this, arguments);
            };
            var origSend = xhr.send;
            xhr.send = function (b) {
              if (match) {
                sendProbe({ kind: 'apireq', url: urlStr, method: method, body: b ? String(b).slice(0, 20000) : undefined });
              }
              return origSend.apply(this, arguments);
            };
            return xhr;
          }
          PatchedXHR.prototype = OrigXHR.prototype;
          window.XMLHttpRequest = PatchedXHR;
        }

        // --- scroll (throttled) ---
        if (!window.__olxScroller) {
          window.__olxScroller = true;
          var lastScroll = 0;
          window.addEventListener('scroll', function () {
            var now = Date.now();
            if (now - lastScroll < 250) return;
            lastScroll = now;
            sendProbe({ kind: 'scroll', y: Math.round(window.scrollY), vh: window.innerHeight, dh: document.documentElement.scrollHeight });
          }, { passive: true });
        }

        // --- clicks (capture phase) ---
        if (!window.__olxClicker) {
          window.__olxClicker = true;
          document.addEventListener('click', function (e) {
            var el = e.target && e.target.closest ? e.target.closest('a,button') : null;
            if (!el) return;
            var a = el.tagName === 'A' ? el : el.closest('a');
            sendProbe({ kind: 'click', tag: el.tagName, href: a ? a.href : undefined, text: (el.innerText || '').trim().slice(0, 80) });
          }, true);
        }
        return true;
      })()
    `);
  } catch (err) {
    console.error('⚠️ probe injection failed:', err.message);
  }
}

await cdp.addBinding('__probe');
await injectPageProbes();

// ---------------------------------------------------------------- probe events → log
cdp.onBinding('__probe', (payload) => {
  try {
    const d = JSON.parse(payload);
    if (d.kind) log(d.kind, d);
    else log('probe', { raw: String(payload).slice(0, 500) });
  } catch {
    log('probe', { raw: String(payload).slice(0, 500) });
  }
});

// Fallback scroll poll (in case injected listener is lost)
const scrollPoll = setInterval(async () => {
  try {
    const r = await cdp.evaluate(
      'JSON.stringify({y:Math.round(scrollY), vh:innerHeight, dh:document.documentElement.scrollHeight})'
    );
    if (r?.result?.value) {
      const s = JSON.parse(r.result.value);
      log('scroll', s);
    }
  } catch { /* ignore */ }
}, 2000);

// ---------------------------------------------------------------- stop
function stop() {
  clearInterval(scrollPoll);
  const dur = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`\n✅ Recording stopped. ${totalEvents} events → ${outFile}`);
  console.log(`   Session duration: ${dur}s`);
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

// Keep alive
await new Promise(() => {});
