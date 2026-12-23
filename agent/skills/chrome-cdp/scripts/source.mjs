#!/usr/bin/env node
/**
 * Discover and inspect loaded JavaScript sources.
 *
 * Usage:
 *   source.mjs list [<filter>]                  # List loaded scripts matching filter
 *   source.mjs get --url <url-pattern>          # Get source content
 *   source.mjs search <query> [--max-results 10] # Search across loaded sources
 */

import { connect, parseArgs, connectOpts, truncate } from '../lib/cdp.mjs';

const { positional, flags } = parseArgs(process.argv, {
  url: 'value',
  'max-results': 'value',
  'max-source': 'value',
  'show-content-hash': 'bool',
});

if (flags.help || positional.length === 0) {
  console.log(
    `Usage:\n` +
      `  source.mjs list [<filter>]                  # List loaded scripts\n` +
      `  source.mjs get --url <url-pattern>          # Get source content\n` +
      `  source.mjs search <query> [--max-results 10] # Search across sources`
  );
  process.exit(0);
}

const [command, ...rest] = positional;
const cdp = await connect(connectOpts(flags));

try {
  // Enable Debugger to get scriptParsed events
  const scripts = [];
  cdp.on('Debugger.scriptParsed', (params) => {
    // Filter out extensions and internal scripts
    if (params.url && !params.url.startsWith('chrome-extension://') && !params.url.startsWith('devtools://')) {
      scripts.push({
        scriptId: params.scriptId,
        url: params.url,
        sourceMapURL: params.sourceMapURL || null,
        startLine: params.startLine,
        endLine: params.endLine,
        hasSourceURL: !!params.hasSourceURL,
        length: params.length,
      });
    }
  });

  await cdp.enableDomains('Debugger');

  // Give a small delay for scriptParsed events to arrive
  await new Promise((r) => setTimeout(r, 500));

  switch (command) {
    case 'list': {
      const filter = rest[0] || '';
      const filtered = filter
        ? scripts.filter((s) => s.url.toLowerCase().includes(filter.toLowerCase()))
        : scripts;

      if (filtered.length === 0) {
        console.log(filter ? `No scripts matching "${filter}"` : 'No scripts loaded');
        break;
      }

      console.log(`Found ${filtered.length} script(s)${filter ? ` matching "${filter}"` : ''}:\n`);
      for (const s of filtered.slice(0, 100)) {
        const lines = s.endLine ? ` (${s.endLine - s.startLine + 1} lines)` : '';
        const sm = s.sourceMapURL ? ` [has sourcemap]` : '';
        console.log(`  [${s.scriptId}] ${s.url}${lines}${sm}`);
      }
      if (filtered.length > 100) {
        console.log(`  ... and ${filtered.length - 100} more`);
      }
      break;
    }

    case 'get': {
      const urlPattern = flags.url || rest[0];
      if (!urlPattern) {
        console.error('Error: --url <pattern> is required');
        process.exit(1);
      }

      const matching = scripts.filter((s) =>
        s.url.toLowerCase().includes(urlPattern.toLowerCase())
      );

      if (matching.length === 0) {
        console.error(`No scripts matching "${urlPattern}"`);
        process.exit(1);
      }

      if (matching.length > 1) {
        console.log(`Multiple scripts match "${urlPattern}":`);
        for (const s of matching.slice(0, 10)) {
          console.log(`  [${s.scriptId}] ${s.url}`);
        }
        console.log(`\nUsing first match: ${matching[0].url}\n`);
      }

      const source = await cdp.send('Debugger.getScriptSource', {
        scriptId: matching[0].scriptId,
      });

      const maxSource = parseInt(flags['max-source'] ?? '20000', 10);
      console.log(`// Source: ${matching[0].url}\n`);
      console.log(truncate(source.scriptSource, maxSource));
      break;
    }

    case 'search': {
      const query = rest.join(' ');
      if (!query) {
        console.error('Error: search query is required');
        process.exit(1);
      }

      const maxResults = parseInt(flags['max-results'] ?? '10', 10);
      let resultCount = 0;

      console.log(`Searching ${scripts.length} scripts for "${query}"...\n`);

      // Use Debugger.searchInContent for each script
      for (const s of scripts) {
        if (resultCount >= maxResults) break;

        try {
          const result = await cdp.send('Debugger.searchInContent', {
            scriptId: s.scriptId,
            query,
            isRegex: false,
            caseSensitive: false,
          });

          if (result.result && result.result.length > 0) {
            console.log(`${s.url}:`);
            for (const match of result.result) {
              if (resultCount >= maxResults) break;
              console.log(`  Line ${match.lineNumber + 1}: ${truncate(match.lineContent.trim(), 200)}`);
              resultCount++;
            }
            console.log('');
          }
        } catch {
          // Some scripts may not support search
        }
      }

      if (resultCount === 0) {
        console.log(`No results found for "${query}"`);
      } else {
        console.log(`--- Found ${resultCount} result(s) ---`);
      }
      break;
    }

    default:
      console.error(`Unknown command: ${command}`);
      console.error(`Available: list, get, search`);
      process.exit(1);
  }
} finally {
  cdp.close();
}
