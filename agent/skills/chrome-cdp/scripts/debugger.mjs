#!/usr/bin/env node
/**
 * Debug paused execution — inspect state, step, resume.
 *
 * Usage:
 *   debugger.mjs wait [--timeout 30000]          # Wait for debugger to pause
 *   debugger.mjs state                            # Get full paused state (stack + variables)
 *   debugger.mjs frame [--index 0]                # Inspect a specific call frame
 *   debugger.mjs eval <expression>                # Evaluate in current paused scope
 *   debugger.mjs step-over                        # Step over
 *   debugger.mjs step-into                        # Step into
 *   debugger.mjs step-out                         # Step out
 *   debugger.mjs resume                           # Resume execution
 *   debugger.mjs pause                            # Pause execution now
 */

import { connect, parseArgs, connectOpts, truncate, ts } from '../lib/cdp.mjs';

const { positional, flags } = parseArgs(process.argv, {
  timeout: 'value',
  index: 'value',
  depth: 'value',
  'max-props': 'value',
  'max-string': 'value',
});

if (flags.help || positional.length === 0) {
  console.log(
    `Usage:\n` +
      `  debugger.mjs wait [--timeout 30000]   # Wait for pause\n` +
      `  debugger.mjs state                    # Stack + variables\n` +
      `  debugger.mjs frame [--index 0]        # Inspect call frame\n` +
      `  debugger.mjs eval <expression>        # Evaluate in paused scope\n` +
      `  debugger.mjs step-over|step-into|step-out|resume|pause`
  );
  process.exit(0);
}

const [command, ...rest] = positional;
const timeout = parseInt(flags.timeout ?? '30000', 10);
const frameIndex = parseInt(flags.index ?? '0', 10);
const maxProps = parseInt(flags['max-props'] ?? '20', 10);
const maxString = parseInt(flags['max-string'] ?? '500', 10);

const cdp = await connect(connectOpts(flags));

try {
  // Track pause state
  let pausedState = null;

  cdp.on('Debugger.paused', (params) => {
    pausedState = params;
  });

  cdp.on('Debugger.resumed', () => {
    pausedState = null;
  });

  await cdp.enableDomains('Debugger');

  // Enable async stack traces
  await cdp.send('Debugger.setAsyncCallStackDepth', { maxDepth: 8 });

  switch (command) {
    case 'wait': {
      console.log(`Waiting for debugger to pause (timeout: ${timeout / 1000}s)...`);

      if (pausedState) {
        console.log(`Already paused!`);
        await printPausedState(pausedState);
        break;
      }

      try {
        const params = await cdp.waitForEvent('Debugger.paused', timeout);
        pausedState = params;
        await printPausedState(params);
      } catch {
        console.log('Timeout — debugger did not pause. Is a breakpoint set?');
        process.exit(1);
      }
      break;
    }

    case 'state': {
      // Check if already paused by trying to get current state
      // We send a short wait since we may have just connected
      if (!pausedState) {
        try {
          pausedState = await cdp.waitForEvent('Debugger.paused', 1000);
        } catch {
          console.log('Debugger is not paused. Use "wait" to wait for a breakpoint, or "pause" to break now.');
          process.exit(1);
        }
      }
      await printPausedState(pausedState);
      break;
    }

    case 'frame': {
      if (!pausedState) {
        try {
          pausedState = await cdp.waitForEvent('Debugger.paused', 1000);
        } catch {
          console.log('Debugger is not paused.');
          process.exit(1);
        }
      }
      await printFrame(pausedState, frameIndex);
      break;
    }

    case 'eval': {
      const expression = rest.join(' ');
      if (!expression) {
        console.error('Error: expression is required');
        process.exit(1);
      }

      if (!pausedState) {
        try {
          pausedState = await cdp.waitForEvent('Debugger.paused', 1000);
        } catch {
          console.log('Debugger is not paused.');
          process.exit(1);
        }
      }

      const callFrameId = pausedState.callFrames[frameIndex]?.callFrameId;
      if (!callFrameId) {
        console.error(`Frame #${frameIndex} not found. Stack has ${pausedState.callFrames.length} frames.`);
        process.exit(1);
      }

      const result = await cdp.send('Debugger.evaluateOnCallFrame', {
        callFrameId,
        expression,
        returnByValue: false,
        generatePreview: true,
        throwOnSideEffect: false,
      });

      if (result.exceptionDetails) {
        console.error(
          `Error: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`
        );
      } else {
        console.log(formatRemoteObject(result.result, maxString));
      }
      break;
    }

    case 'step-over': {
      await cdp.send('Debugger.stepOver');
      console.log('Stepped over.');
      try {
        const params = await cdp.waitForEvent('Debugger.paused', 5000);
        await printPausedLocation(params);
      } catch { /* may resume without pausing again */ }
      break;
    }

    case 'step-into': {
      await cdp.send('Debugger.stepInto');
      console.log('Stepped into.');
      try {
        const params = await cdp.waitForEvent('Debugger.paused', 5000);
        await printPausedLocation(params);
      } catch { }
      break;
    }

    case 'step-out': {
      await cdp.send('Debugger.stepOut');
      console.log('Stepped out.');
      try {
        const params = await cdp.waitForEvent('Debugger.paused', 5000);
        await printPausedLocation(params);
      } catch { }
      break;
    }

    case 'resume': {
      await cdp.send('Debugger.resume');
      console.log('✓ Execution resumed.');
      break;
    }

    case 'pause': {
      await cdp.send('Debugger.pause');
      console.log('Pause requested...');
      try {
        const params = await cdp.waitForEvent('Debugger.paused', 5000);
        await printPausedState(params);
      } catch {
        console.log('Did not pause within 5s. (No JavaScript executing?)');
      }
      break;
    }

    default:
      console.error(`Unknown command: ${command}`);
      console.error('Available: wait, state, frame, eval, step-over, step-into, step-out, resume, pause');
      process.exit(1);
  }
} finally {
  cdp.close();
}

// ── Output Helpers ──────────────────────────────────────────────────

async function printPausedState(params) {
  await printPausedLocation(params);

  // Call stack
  console.log(`\nCall Stack:`);
  for (let i = 0; i < Math.min(params.callFrames.length, 15); i++) {
    const f = params.callFrames[i];
    const loc = `${shortenUrl(f.url)}:${f.location.lineNumber + 1}:${(f.location.columnNumber || 0) + 1}`;
    const name = f.functionName || '(anonymous)';
    const marker = i === 0 ? '→ ' : '  ';
    console.log(`${marker}#${i}  ${name}  (${loc})`);
  }
  if (params.callFrames.length > 15) {
    console.log(`  ... and ${params.callFrames.length - 15} more frames`);
  }

  // Async stack trace
  if (params.asyncStackTrace) {
    printAsyncStack(params.asyncStackTrace);
  }

  // Variables for top frame
  console.log('');
  await printFrame(params, 0);
}

async function printPausedLocation(params) {
  const frame = params.callFrames[0];
  if (!frame) return;

  const reason = params.reason || 'unknown';
  const loc = `${shortenUrl(frame.url)}:${frame.location.lineNumber + 1}`;
  console.log(`\n⏸  PAUSED at ${loc} (reason: ${reason})`);

  // Source context
  await showSourceContext(frame);
}

async function showSourceContext(frame, contextLines = 4) {
  try {
    const source = await cdp.send('Debugger.getScriptSource', {
      scriptId: frame.location.scriptId,
    });
    const lines = source.scriptSource.split('\n');
    const lineNum = frame.location.lineNumber;
    const start = Math.max(0, lineNum - contextLines);
    const end = Math.min(lines.length - 1, lineNum + contextLines);

    console.log('');
    for (let i = start; i <= end; i++) {
      const marker = i === lineNum ? '→' : ' ';
      const num = String(i + 1).padStart(6);
      const content = lines[i]?.slice(0, 150) || '';
      console.log(`${marker}${num} | ${content}`);
    }
  } catch {
    // Source not available
  }
}

async function printFrame(params, index) {
  const frame = params.callFrames[index];
  if (!frame) {
    console.error(`Frame #${index} not found.`);
    return;
  }

  const name = frame.functionName || '(anonymous)';
  const loc = `${shortenUrl(frame.url)}:${frame.location.lineNumber + 1}`;
  console.log(`Frame #${index}: ${name} at ${loc}`);

  // Scope variables
  for (const scope of frame.scopeChain) {
    // Skip global scope — too noisy
    if (scope.type === 'global') continue;

    const scopeName = scope.type === 'local' ? 'Local Variables' :
      scope.type === 'closure' ? `Closure (${scope.name || 'anonymous'})` :
        scope.type === 'catch' ? 'Catch Block' :
          scope.type === 'block' ? 'Block Scope' :
            `${scope.type} Scope`;

    console.log(`\n  ${scopeName}:`);

    try {
      const props = await cdp.send('Runtime.getProperties', {
        objectId: scope.object.objectId,
        ownProperties: true,
        generatePreview: true,
      });

      const visible = props.result
        .filter((p) => !p.name.startsWith('__'))
        .slice(0, maxProps);

      for (const prop of visible) {
        const value = prop.value
          ? formatRemoteObject(prop.value, maxString)
          : prop.get
            ? '[getter]'
            : '(no value)';
        console.log(`    ${prop.name} = ${value}`);
      }

      if (props.result.length > maxProps) {
        console.log(`    ... (${props.result.length - maxProps} more, use --max-props to see all)`);
      }
    } catch (err) {
      console.log(`    (could not read scope: ${err.message})`);
    }
  }

  // "this" value
  if (frame.this && frame.this.type !== 'undefined') {
    console.log(`\n  this = ${formatRemoteObject(frame.this, maxString)}`);
  }
}

function printAsyncStack(trace, indent = 2) {
  if (!trace) return;
  const pad = ' '.repeat(indent);
  console.log(`${pad}--- async ---  ${trace.description || ''}`);
  for (const f of (trace.callFrames || []).slice(0, 5)) {
    const name = f.functionName || '(anonymous)';
    const loc = `${shortenUrl(f.url)}:${f.lineNumber + 1}`;
    console.log(`${pad}  ${name}  (${loc})`);
  }
  if (trace.parent) printAsyncStack(trace.parent, indent);
}

function formatRemoteObject(obj, maxLen = 500) {
  if (!obj) return '(null)';

  switch (obj.type) {
    case 'undefined':
      return 'undefined';
    case 'boolean':
    case 'number':
      return String(obj.value);
    case 'string':
      return truncate(JSON.stringify(obj.value), maxLen);
    case 'symbol':
      return obj.description || 'Symbol()';
    case 'bigint':
      return `${obj.unserializableValue || obj.description}`;
    case 'function':
      return `[Function: ${obj.description?.split('\n')[0]?.slice(0, 80) || 'anonymous'}]`;
    case 'object': {
      if (obj.subtype === 'null') return 'null';
      if (obj.subtype === 'array') {
        if (obj.preview) return formatPreview(obj.preview, maxLen);
        return obj.description || '[]';
      }
      if (obj.subtype === 'regexp') return obj.description || '/regex/';
      if (obj.subtype === 'date') return obj.description || 'Date';
      if (obj.subtype === 'error') return obj.description || 'Error';
      if (obj.subtype === 'promise') return 'Promise { ... }';
      if (obj.subtype === 'map') return obj.description || 'Map';
      if (obj.subtype === 'set') return obj.description || 'Set';

      // Generic object with preview
      if (obj.preview) return formatPreview(obj.preview, maxLen);
      return obj.description || obj.className || '{ ... }';
    }
    default:
      return obj.description || String(obj.value) || `[${obj.type}]`;
  }
}

function formatPreview(preview, maxLen = 500) {
  if (!preview.properties) return preview.description || '{}';

  const isArray = preview.subtype === 'array';
  const parts = preview.properties.map((p) => {
    const val =
      p.type === 'string' ? JSON.stringify(p.value) :
        p.type === 'object' ? (p.subtype === 'null' ? 'null' : '{...}') :
          p.value ?? p.type;

    return isArray ? String(val) : `${p.name}: ${val}`;
  });

  const overflow = preview.overflow ? ', ...' : '';
  const open = isArray ? '[' : '{ ';
  const close = isArray ? ']' : ' }';
  return truncate(`${open}${parts.join(', ')}${overflow}${close}`, maxLen);
}

function shortenUrl(url) {
  if (!url) return '(unknown)';
  // Show just the filename for common patterns
  try {
    const u = new URL(url);
    const path = u.pathname;
    // For webpack/vite sources, show the meaningful part
    const webpackMatch = path.match(/\/([^/]+\.(ts|js|tsx|jsx|mjs))$/);
    if (webpackMatch) return webpackMatch[1];
    // Shorten long paths
    if (path.length > 60) {
      const parts = path.split('/');
      return '…/' + parts.slice(-3).join('/');
    }
    return path;
  } catch {
    return url.length > 60 ? '…' + url.slice(-57) : url;
  }
}
