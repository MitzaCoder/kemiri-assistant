#!/usr/bin/env node
/**
 * Navigate a Chrome tab to a URL and optionally wait for a network request.
 *
 * Usage:
 *   navigate.mjs <url> [--wait-for <url-pattern>] [--new-tab] [--port 9222] [--tab 0] [--timeout 30000]
 */

import { connect, parseArgs, connectOpts } from '../lib/cdp.mjs';

const { positional, flags } = parseArgs(process.argv, {
  'wait-for': 'value',
});

if (flags.help || positional.length === 0) {
  console.log(
    `Usage: navigate.mjs <url> [--wait-for <url-pattern>] [--new-tab] [--port 9222] [--tab 0] [--timeout 30000]`
  );
  process.exit(0);
}

let targetUrl = positional[0];
// Bare hosts get https://; keep explicit schemes (about:, file:, data:, chrome:).
if (!/^[a-z][a-z0-9+.-]*:/i.test(targetUrl) || /^[^:/]+:\d+(\/|$)/.test(targetUrl)) {
  targetUrl = 'https://' + targetUrl;
}

const timeout = parseInt(flags.timeout ?? '30000', 10);
const waitForPattern = flags['wait-for'] || null;

const cdp = await connect(connectOpts(flags));

try {
  await cdp.enableDomains('Page', 'Network');

  console.log(`Navigating tab "${cdp.target.title}" to: ${targetUrl}`);

  // If --wait-for is set, listen for matching network response
  let waitForPromise = null;
  if (waitForPattern) {
    waitForPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timeout waiting for network request matching "${waitForPattern}"`));
      }, timeout);

      cdp.on('Network.responseReceived', (params) => {
        if (urlMatches(params.response.url, waitForPattern)) {
          clearTimeout(timer);
          resolve(params);
        }
      });
    });
  }

  let status;
  cdp.on('Network.responseReceived', event => {
    if (event.type === 'Document') status = event.response.status;
  });
  const loaded = cdp.waitForEvent('Page.loadEventFired', timeout).then(() => true, () => false);
  const navResult = await cdp.send('Page.navigate', { url: targetUrl });
  if (navResult.errorText) {
    console.error(`Navigation error: ${navResult.errorText}`);
    process.exit(1);
  }

  // Wait for page load
  if (!(await loaded)) {
    console.warn('Warning: Page load event timed out, but navigation was initiated.');
  }

  // Wait for specific network request if requested
  if (waitForPromise) {
    try {
      const resp = await waitForPromise;
      console.log(`✓ Matched request: ${resp.response.status} ${resp.response.url}`);
    } catch (err) {
      console.warn(`Warning: ${err.message}`);
    }
  }

  // Get final page info
  const doc = await cdp.send('Runtime.evaluate', {
    expression: 'JSON.stringify({ url: document.URL, title: document.title })',
    returnByValue: true,
  });
  const info = JSON.parse(doc.result.value);
  if ([401, 403, 429].includes(status) || /access denied|blocked|captcha|just a moment|security check/i.test(info.title) || /\/login\b/.test(info.url)) {
    console.warn('Site blocked access or requires sign-in. Stop here. Ask for the page text instead.');
  }
  console.log(`Done.`);
  console.log(`  URL:   ${info.url}`);
  console.log(`  Title: ${info.title}`);
} finally {
  cdp.close();
}

function urlMatches(url, pattern) {
  // Simple glob: * matches anything, ** matches anything including /
  const regex = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*');
  return new RegExp(regex).test(url);
}
