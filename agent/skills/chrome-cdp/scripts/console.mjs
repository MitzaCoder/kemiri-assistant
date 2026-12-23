#!/usr/bin/env node
/**
 * Capture and filter Chrome console messages.
 *
 * Usage:
 *   console.mjs [--level error,warning] [--filter <regex>] [--exclude <regex>]
 *               [--duration 30000] [--port 9222] [--tab 0]
 */

import { connect, parseArgs, connectOpts, truncate, ts } from '../lib/cdp.mjs';

const { flags } = parseArgs(process.argv, {
  level: 'value',
  filter: 'value',
  exclude: 'value',
  duration: 'value',
  'max-entries': 'value',
});

if (flags.help) {
  console.log(
    `Usage: console.mjs [--level error,warning] [--filter <regex>] [--exclude <regex>] [--duration 30000]`
  );
  process.exit(0);
}

const duration = parseInt(flags.duration ?? '30000', 10);
const maxEntries = parseInt(flags['max-entries'] ?? '200', 10);
const levels = flags.level ? new Set(flags.level.split(',')) : null;
const filterRe = flags.filter ? new RegExp(flags.filter, 'i') : null;
const excludeRe = flags.exclude ? new RegExp(flags.exclude, 'i') : null;

// Map CDP console types to our level names
const TYPE_MAP = {
  log: 'LOG',
  debug: 'DEBUG',
  info: 'INFO',
  warning: 'WARNING',
  warn: 'WARNING',
  error: 'ERROR',
  assert: 'ERROR',
  trace: 'TRACE',
};

const cdp = await connect(connectOpts(flags));
const entries = [];
let count = 0;

try {
  await cdp.enableDomains('Runtime', 'Log');

  // Runtime.consoleAPICalled — captures console.log/warn/error/etc.
  cdp.on('Runtime.consoleAPICalled', (params) => {
    const level = TYPE_MAP[params.type] || params.type.toUpperCase();
    const args = params.args || [];
    const message = args
      .map((a) => {
        if (a.type === 'string') return a.value;
        if (a.type === 'undefined') return 'undefined';
        if (a.value !== undefined) return JSON.stringify(a.value);
        if (a.description) return a.description;
        if (a.unserializableValue) return a.unserializableValue;
        return `[${a.type}]`;
      })
      .join(' ');

    const stackTrace = params.stackTrace?.callFrames
      ?.slice(0, 5)
      .map((f) => `    at ${f.functionName || '(anonymous)'} (${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1})`)
      .join('\n');

    emitEntry(level, message, stackTrace, params.timestamp);
  });

  // Log.entryAdded — captures browser-level logs (network errors, CSP, etc.)
  cdp.on('Log.entryAdded', (params) => {
    const entry = params.entry;
    const level = (entry.level || 'info').toUpperCase();
    const source = entry.source ? `[${entry.source}]` : '';
    const message = `${source} ${entry.text}`.trim();

    const stackTrace = entry.stackTrace?.callFrames
      ?.slice(0, 5)
      .map((f) => `    at ${f.functionName || '(anonymous)'} (${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1})`)
      .join('\n');

    emitEntry(level, message, stackTrace, entry.timestamp);
  });

  // Runtime.exceptionThrown — captures uncaught exceptions
  cdp.on('Runtime.exceptionThrown', (params) => {
    const ex = params.exceptionDetails;
    const message =
      ex.exception?.description || ex.text || 'Unknown exception';
    const stackTrace = ex.stackTrace?.callFrames
      ?.slice(0, 8)
      .map((f) => `    at ${f.functionName || '(anonymous)'} (${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1})`)
      .join('\n');

    emitEntry('EXCEPTION', message, stackTrace, params.timestamp);
  });

  console.log(
    `Capturing console messages for ${duration / 1000}s` +
      (levels ? ` (levels: ${[...levels].join(', ')})` : '') +
      (filterRe ? ` (filter: ${filterRe})` : '') +
      (excludeRe ? ` (exclude: ${excludeRe})` : '') +
      `...\n`
  );

  // Wait for duration
  await new Promise((resolve) => setTimeout(resolve, duration));

  if (entries.length === 0) {
    console.log('\n(No matching console messages captured)');
  } else {
    console.log(`\n--- Captured ${entries.length} message(s) ---`);
  }
} finally {
  cdp.close();
}

function emitEntry(level, message, stackTrace, timestamp) {
  // Level filter
  if (levels && !levels.has(level.toLowerCase())) return;

  // Content filter
  if (filterRe && !filterRe.test(message)) return;

  // Exclusion filter
  if (excludeRe && excludeRe.test(message)) return;

  // Max entries guard
  if (count >= maxEntries) {
    if (count === maxEntries) {
      console.log(`\n... (max ${maxEntries} entries reached, use --max-entries to increase)`);
    }
    count++;
    return;
  }

  count++;
  const time = ts(timestamp);
  const truncMsg = truncate(message, 3000);
  let line = `[${level}] ${time} | ${truncMsg}`;
  if (stackTrace) line += '\n' + stackTrace;

  entries.push(line);
  console.log(line);
}
