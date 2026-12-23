#!/usr/bin/env node
/**
 * Evaluate a JavaScript expression in the page context.
 *
 * Usage:
 *   evaluate.mjs <expression> [--await] [--port 9222] [--tab 0]
 */

import { connect, parseArgs, connectOpts, truncate } from '../lib/cdp.mjs';

const { positional, flags } = parseArgs(process.argv, {
  await: 'bool',
  'max-length': 'value',
});

if (flags.help || positional.length === 0) {
  console.log(`Usage: evaluate.mjs <expression> [--await] [--port 9222] [--tab 0]`);
  process.exit(0);
}

const expression = positional.join(' ');
const awaitPromise = !!flags.await;
const maxLength = parseInt(flags['max-length'] ?? '10000', 10);

const cdp = await connect(connectOpts(flags));

try {
  await cdp.enableDomains('Runtime');

  // Wrap expression to serialize complex objects
  const wrappedExpression = `
    (async () => {
      const __result = ${awaitPromise ? 'await' : ''} (${expression});
      if (__result === undefined) return 'undefined';
      if (__result === null) return 'null';
      if (typeof __result === 'object') {
        try { return JSON.stringify(__result, null, 2); } catch { return String(__result); }
      }
      return String(__result);
    })()
  `;

  const result = await cdp.send('Runtime.evaluate', {
    expression: wrappedExpression,
    awaitPromise: true,
    returnByValue: true,
    generatePreview: true,
    userGesture: true,
  });

  if (result.exceptionDetails) {
    const ex = result.exceptionDetails;
    const msg = ex.exception?.description || ex.text || 'Evaluation failed';
    console.error(`Error: ${msg}`);
    if (ex.stackTrace?.callFrames) {
      for (const f of ex.stackTrace.callFrames.slice(0, 5)) {
        console.error(
          `  at ${f.functionName || '(anonymous)'} (${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1})`
        );
      }
    }
    process.exit(1);
  }

  const value = result.result?.value ?? result.result?.description ?? '(no result)';
  console.log(truncate(String(value), maxLength));
} finally {
  cdp.close();
}
