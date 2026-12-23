#!/usr/bin/env node
/**
 * Capture and inspect network requests.
 *
 * Usage:
 *   network.mjs [--url <pattern>] [--method POST] [--failures] [--bodies]
 *               [--duration 15000] [--max-body 2000] [--port 9222] [--tab 0]
 *
 *   # Get response body for a specific request (by ID from previous capture)
 *   network.mjs --request-id <id> [--port 9222] [--tab 0]
 */

import { connect, parseArgs, connectOpts, truncate, ts } from '../lib/cdp.mjs';

const { flags } = parseArgs(process.argv, {
  url: 'value',
  method: 'value',
  failures: 'bool',
  bodies: 'bool',
  duration: 'value',
  'max-body': 'value',
  'max-entries': 'value',
  'request-id': 'value',
  'exclude-types': 'value',
});

if (flags.help) {
  console.log(
    `Usage: network.mjs [--url <pattern>] [--method POST] [--failures] [--bodies] [--duration 15000]\n` +
      `       network.mjs --request-id <id>   # Get body of a specific request`
  );
  process.exit(0);
}

const duration = parseInt(flags.duration ?? '15000', 10);
const maxBody = parseInt(flags['max-body'] ?? '2000', 10);
const maxEntries = parseInt(flags['max-entries'] ?? '100', 10);
const urlPattern = flags.url || null;
const methodFilter = flags.method?.toUpperCase() || null;
const failuresOnly = !!flags.failures;
const showBodies = !!flags.bodies;
const requestIdLookup = flags['request-id'] || null;
const excludeTypes = flags['exclude-types']
  ? new Set(flags['exclude-types'].split(',').map((s) => s.trim().toLowerCase()))
  : new Set(['image', 'font', 'stylesheet', 'media']); // sensible defaults

const cdp = await connect(connectOpts(flags));

try {
  await cdp.enableDomains('Network');

  // Single request body lookup mode
  if (requestIdLookup) {
    try {
      const body = await cdp.send('Network.getResponseBody', {
        requestId: requestIdLookup,
      });
      const content = body.base64Encoded
        ? Buffer.from(body.body, 'base64').toString('utf-8')
        : body.body;
      console.log(truncate(content, 50000));
    } catch (err) {
      console.error(`Failed to get response body: ${err.message}`);
      console.error(`(The request may have been evicted from the network cache. Re-capture with --bodies.)`);
    }
    cdp.close();
    process.exit(0);
  }

  // Streaming capture mode
  const requests = new Map(); // requestId → { url, method, postData, startTime, resourceType }
  let count = 0;

  cdp.on('Network.requestWillBeSent', (params) => {
    const req = params.request;
    requests.set(params.requestId, {
      url: req.url,
      method: req.method,
      postData: req.postData || null,
      headers: req.headers,
      startTime: params.timestamp,
      resourceType: (params.type || '').toLowerCase(),
    });
  });

  cdp.on('Network.responseReceived', async (params) => {
    const reqInfo = requests.get(params.requestId);
    if (!reqInfo) return;

    const resp = params.response;
    reqInfo.status = resp.status;
    reqInfo.statusText = resp.statusText;
    reqInfo.responseHeaders = resp.headers;
    reqInfo.timing = resp.timing;
    reqInfo.mimeType = resp.mimeType;
  });

  cdp.on('Network.loadingFinished', async (params) => {
    const reqInfo = requests.get(params.requestId);
    if (!reqInfo) return;

    const elapsed = reqInfo.timing
      ? Math.round(reqInfo.timing.receiveHeadersEnd)
      : reqInfo.startTime
        ? Math.round((params.timestamp - reqInfo.startTime) * 1000)
        : null;

    reqInfo.size = params.encodedDataLength;
    emitRequest(params.requestId, reqInfo, elapsed);
  });

  cdp.on('Network.loadingFailed', (params) => {
    const reqInfo = requests.get(params.requestId);
    if (!reqInfo) return;

    reqInfo.status = 0;
    reqInfo.error = params.errorText || params.blockedReason || 'Failed';
    reqInfo.canceled = params.canceled;

    const elapsed = reqInfo.startTime
      ? Math.round((params.timestamp - reqInfo.startTime) * 1000)
      : null;

    emitRequest(params.requestId, reqInfo, elapsed);
  });

  console.log(
    `Capturing network requests for ${duration / 1000}s` +
      (urlPattern ? ` (url: ${urlPattern})` : '') +
      (methodFilter ? ` (method: ${methodFilter})` : '') +
      (failuresOnly ? ' (failures only)' : '') +
      `...\n`
  );

  await new Promise((resolve) => setTimeout(resolve, duration));

  if (count === 0) {
    console.log('\n(No matching network requests captured)');
  } else {
    console.log(`\n--- Captured ${count} request(s) ---`);
  }

  async function emitRequest(requestId, req, elapsedMs) {
    // Type filter
    if (excludeTypes.has(req.resourceType)) return;

    // URL filter
    if (urlPattern && !urlMatches(req.url, urlPattern)) return;

    // Method filter
    if (methodFilter && req.method !== methodFilter) return;

    // Failures filter
    const isFailure = req.error || (req.status && req.status >= 400);
    if (failuresOnly && !isFailure) return;

    if (count >= maxEntries) {
      if (count === maxEntries) {
        console.log(`\n... (max ${maxEntries} entries reached, use --max-entries to increase)`);
      }
      count++;
      return;
    }
    count++;

    // Format URL — show path only for readability
    let displayUrl;
    try {
      const u = new URL(req.url);
      displayUrl = u.pathname + u.search;
    } catch {
      displayUrl = req.url;
    }

    const sizeStr = req.size ? formatBytes(req.size) : '?';
    const timeStr = elapsedMs !== null ? `${elapsedMs}ms` : '?';

    let line;
    if (req.error) {
      const cancelStr = req.canceled ? ' (canceled)' : '';
      line = `[REQ ${requestId}] ${req.method} ${displayUrl} → FAILED: ${req.error}${cancelStr} (${timeStr})`;
    } else {
      line = `[REQ ${requestId}] ${req.method} ${displayUrl} → ${req.status} (${timeStr}, ${sizeStr})`;
    }
    console.log(line);

    // Show request body if POST/PUT/PATCH
    if (req.postData && (showBodies || isFailure)) {
      console.log(`  Request Body:  ${truncate(formatBody(req.postData), maxBody)}`);
    }

    // Show response body
    if (showBodies && req.status && !req.error) {
      try {
        const body = await cdp.send('Network.getResponseBody', { requestId });
        const content = body.base64Encoded
          ? Buffer.from(body.body, 'base64').toString('utf-8')
          : body.body;
        console.log(`  Response Body: ${truncate(formatBody(content), maxBody)}`);
      } catch {
        // Body might not be available (streaming, evicted, etc.)
      }
    }
  }
} finally {
  cdp.close();
}

function urlMatches(url, pattern) {
  const regex = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*');
  return new RegExp(regex).test(url);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / 1048576).toFixed(1)}MB`;
}

function formatBody(str) {
  if (!str) return '';
  // Try to pretty-print JSON on a single line
  try {
    const obj = JSON.parse(str);
    return JSON.stringify(obj);
  } catch {
    return str;
  }
}
