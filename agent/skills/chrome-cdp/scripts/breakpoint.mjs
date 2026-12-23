#!/usr/bin/env node
/**
 * Manage breakpoints in Chrome DevTools.
 *
 * Usage:
 *   breakpoint.mjs set --file <name> --line <n> [--condition <expr>]
 *   breakpoint.mjs set --url <pattern> --line <n> [--column <n>] [--condition <expr>]
 *   breakpoint.mjs list
 *   breakpoint.mjs remove --id <breakpointId>
 *   breakpoint.mjs clear
 */

import { connect, parseArgs, connectOpts } from '../lib/cdp.mjs';

const { positional, flags } = parseArgs(process.argv, {
  file: 'value',
  url: 'value',
  line: 'value',
  column: 'value',
  condition: 'value',
  id: 'value',
});

if (flags.help || positional.length === 0) {
  console.log(
    `Usage:\n` +
      `  breakpoint.mjs set --file <name> --line <n> [--condition <expr>]\n` +
      `  breakpoint.mjs set --url <pattern> --line <n> [--condition <expr>]\n` +
      `  breakpoint.mjs list\n` +
      `  breakpoint.mjs remove --id <breakpointId>\n` +
      `  breakpoint.mjs clear`
  );
  process.exit(0);
}

const [command] = positional;
const cdp = await connect(connectOpts(flags));

try {
  // Collect loaded scripts for source-map resolution
  const scripts = [];
  cdp.on('Debugger.scriptParsed', (params) => {
    if (params.url && !params.url.startsWith('chrome-extension://')) {
      scripts.push({
        scriptId: params.scriptId,
        url: params.url,
        sourceMapURL: params.sourceMapURL || null,
      });
    }
  });

  await cdp.enableDomains('Debugger');
  // Wait for scriptParsed events
  await new Promise((r) => setTimeout(r, 500));

  switch (command) {
    case 'set': {
      const lineNumber = parseInt(flags.line, 10);
      if (isNaN(lineNumber)) {
        console.error('Error: --line is required and must be a number');
        process.exit(1);
      }
      // CDP lines are 0-based, user provides 1-based
      const cdpLine = lineNumber - 1;
      const cdpColumn = flags.column ? parseInt(flags.column, 10) - 1 : 0;
      const condition = flags.condition || '';

      if (flags.file) {
        // Resolve file name to URL pattern
        // For source-mapped files (TypeScript), we search by filename in the URL
        const fileName = flags.file;

        // Try setBreakpointByUrl with URL regex matching the filename
        // This handles both direct files and source-mapped files
        const urlRegex = `${escapeRegex(fileName)}`;

        try {
          const result = await cdp.send('Debugger.setBreakpointByUrl', {
            lineNumber: cdpLine,
            urlRegex,
            columnNumber: cdpColumn,
            condition,
          });

          console.log(`✓ Breakpoint set: ${result.breakpointId}`);
          if (result.locations && result.locations.length > 0) {
            for (const loc of result.locations) {
              const script = scripts.find((s) => s.scriptId === loc.scriptId);
              const url = script?.url || `script:${loc.scriptId}`;
              console.log(`  Resolved to: ${url}:${loc.lineNumber + 1}:${(loc.columnNumber || 0) + 1}`);
            }
          } else {
            console.log(`  (No resolved locations yet — will bind when matching script loads)`);
          }

          // Show source context around the breakpoint
          if (result.locations?.[0]) {
            await showSourceContext(result.locations[0].scriptId, result.locations[0].lineNumber);
          }
        } catch (err) {
          console.error(`Failed to set breakpoint: ${err.message}`);
          // Help the user find the right file
          const matching = scripts.filter((s) =>
            s.url.toLowerCase().includes(fileName.toLowerCase())
          );
          if (matching.length > 0) {
            console.log(`\nScripts matching "${fileName}":`);
            for (const s of matching.slice(0, 10)) {
              console.log(`  ${s.url}`);
            }
          }
          process.exit(1);
        }
      } else if (flags.url) {
        const urlRegex = flags.url.includes('*')
          ? flags.url
              .replace(/[.+^${}()|[\]\\]/g, '\\$&')
              .replace(/\*\*/g, '.*')
              .replace(/\*/g, '[^/]*')
          : escapeRegex(flags.url);

        const result = await cdp.send('Debugger.setBreakpointByUrl', {
          lineNumber: cdpLine,
          urlRegex,
          columnNumber: cdpColumn,
          condition,
        });

        console.log(`✓ Breakpoint set: ${result.breakpointId}`);
        if (result.locations?.length > 0) {
          for (const loc of result.locations) {
            const script = scripts.find((s) => s.scriptId === loc.scriptId);
            const url = script?.url || `script:${loc.scriptId}`;
            console.log(`  Resolved to: ${url}:${loc.lineNumber + 1}:${(loc.columnNumber || 0) + 1}`);
          }
        }
      } else {
        console.error('Error: --file or --url is required for set command');
        process.exit(1);
      }
      break;
    }

    case 'list': {
      // There's no CDP method to list breakpoints directly.
      // We need to track them ourselves, but since scripts are stateless,
      // we can use a workaround: pause on next statement to query state,
      // or just tell the user what's active.
      // Actually, we can use Debugger.setBreakpointsActive to check if
      // debugging is enabled, but listing requires external state.
      console.log(
        'Note: Breakpoints are managed per-session. Use the breakpoint IDs from "set" commands.\n' +
          'To verify a breakpoint is active, trigger the code path and check if the debugger pauses.'
      );
      console.log(`\nLoaded scripts (${scripts.length}):`);
      for (const s of scripts.filter((s) => !s.url.includes('node_modules')).slice(0, 30)) {
        console.log(`  ${s.url}${s.sourceMapURL ? ' [sourcemap]' : ''}`);
      }
      break;
    }

    case 'remove': {
      const id = flags.id;
      if (!id) {
        console.error('Error: --id <breakpointId> is required');
        process.exit(1);
      }
      await cdp.send('Debugger.removeBreakpoint', { breakpointId: id });
      console.log(`✓ Breakpoint ${id} removed`);
      break;
    }

    case 'clear': {
      // Disable and re-enable debugger to clear all breakpoints
      await cdp.send('Debugger.disable');
      await cdp.send('Debugger.enable');
      console.log('✓ All breakpoints cleared');
      break;
    }

    default:
      console.error(`Unknown command: ${command}`);
      console.error('Available: set, list, remove, clear');
      process.exit(1);
  }
} finally {
  cdp.close();
}

async function showSourceContext(scriptId, lineNumber, contextLines = 3) {
  try {
    const source = await cdp.send('Debugger.getScriptSource', { scriptId });
    const lines = source.scriptSource.split('\n');
    const start = Math.max(0, lineNumber - contextLines);
    const end = Math.min(lines.length - 1, lineNumber + contextLines);

    console.log(`\n  Source context:`);
    for (let i = start; i <= end; i++) {
      const marker = i === lineNumber ? '→' : ' ';
      const lineNum = String(i + 1).padStart(6);
      const content = lines[i]?.slice(0, 120) || '';
      console.log(`  ${marker}${lineNum} | ${content}`);
    }
  } catch {
    // Source not available
  }
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
