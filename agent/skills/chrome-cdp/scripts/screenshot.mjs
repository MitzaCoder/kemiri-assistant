#!/usr/bin/env node
/**
 * Capture a screenshot of the page or a specific element.
 *
 * Usage:
 *   screenshot.mjs [--output /tmp/screenshot.png] [--selector <css>]
 *                   [--viewport] [--quality 80] [--port 9222] [--tab 0]
 */

import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { connect, parseArgs, connectOpts } from '../lib/cdp.mjs';

const { flags } = parseArgs(process.argv, {
  output: 'value',
  selector: 'value',
  viewport: 'bool',
  quality: 'value',
  format: 'value',
});

if (flags.help) {
  console.log(
    `Usage: screenshot.mjs [--output /tmp/screenshot.png] [--selector <css>] [--viewport] [--quality 80]`
  );
  process.exit(0);
}

const output = flags.output || (process.env.KEMIRI_ASSISTANT_BROWSER
  ? resolve(await mkdtemp(resolve(tmpdir(), 'screenshot-')), 'page.png')
  : '/tmp/chrome-debug-screenshot.png');
const selector = flags.selector || null;
const viewportOnly = !!flags.viewport;
const format = flags.format || (output.endsWith('.jpg') || output.endsWith('.jpeg') ? 'jpeg' : 'png');
const quality = flags.quality ? parseInt(flags.quality, 10) : (format === 'jpeg' ? 80 : undefined);

const cdp = await connect(connectOpts(flags));

try {
  await cdp.enableDomains('Page');

  const captureParams = {
    format,
    ...(quality !== undefined && { quality }),
  };

  if (selector) {
    // Element screenshot — get bounding rect
    await cdp.enableDomains('Runtime');
    const result = await cdp.send('Runtime.evaluate', {
      expression: `
        (() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) throw new Error('Element not found: ${selector}');
          const r = el.getBoundingClientRect();
          return JSON.stringify({ x: r.x, y: r.y, width: r.width, height: r.height });
        })()
      `,
      returnByValue: true,
    });

    if (result.exceptionDetails) {
      console.error(`Error: ${result.exceptionDetails.exception?.description || 'Element not found'}`);
      process.exit(1);
    }

    const clip = JSON.parse(result.result.value);
    clip.scale = 1;
    captureParams.clip = clip;
  } else if (viewportOnly) {
    // Viewport is the default behavior of captureScreenshot, no clip needed
  } else {
    // Full page — get page dimensions and set clip
    await cdp.enableDomains('Runtime');
    const result = await cdp.send('Runtime.evaluate', {
      expression: `JSON.stringify({
        width: Math.max(document.documentElement.scrollWidth, document.documentElement.clientWidth),
        height: Math.max(document.documentElement.scrollHeight, document.documentElement.clientHeight)
      })`,
      returnByValue: true,
    });
    const dims = JSON.parse(result.result.value);
    captureParams.clip = { x: 0, y: 0, width: dims.width, height: dims.height, scale: 1 };
    captureParams.captureBeyondViewport = true;
  }

  const screenshot = await cdp.send('Page.captureScreenshot', captureParams);
  const buffer = Buffer.from(screenshot.data, 'base64');
  await writeFile(output, buffer);

  console.log(`Screenshot saved to ${output} (${formatBytes(buffer.length)})`);

  // In Kemiri Assistant's web app (KEMIRI_ASSISTANT_WIDGETS=1), the screenshot shows in the chat as an image card.
  if (process.env.KEMIRI_ASSISTANT_WIDGETS === '1') {
    await cdp.enableDomains('Runtime');
    const title = await cdp
      .send('Runtime.evaluate', { expression: 'document.title', returnByValue: true })
      .then((r) => (typeof r.result?.value === 'string' ? r.result.value.trim() : ''))
      .catch(() => '');
    const card = { type: 'image', image: { file: resolve(output) }, ...(title && { caption: title.slice(0, 200) }) };
    process.stderr.write(`@@kemiri-assistant-widget ${JSON.stringify(card)}\n`);
  }
} finally {
  cdp.close();
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / 1048576).toFixed(1)}MB`;
}
