#!/usr/bin/env node
/**
 * Interact with DOM elements — query, click, type, check visibility.
 *
 * Usage:
 *   dom.mjs query <selector>                     # Get text content
 *   dom.mjs click <selector>                     # Click an element
 *   dom.mjs type <selector> <text>               # Type into an input
 *   dom.mjs attrs <selector>                     # Get element attributes
 *   dom.mjs visible <selector>                   # Check if element is visible
 *   dom.mjs wait-for <selector> [--timeout 5000] # Wait for element to appear
 *   dom.mjs select <selector> <value>            # Select an option in a dropdown
 *   dom.mjs count <selector>                     # Count matching elements
 *   dom.mjs html <selector>                      # Get innerHTML
 */

import { connect, parseArgs, connectOpts, truncate } from '../lib/cdp.mjs';

const { positional, flags } = parseArgs(process.argv, {
  timeout: 'value',
  'outer-html': 'bool',
});

if (flags.help || positional.length === 0) {
  console.log(
    `Usage: dom.mjs <command> <selector> [args...]\n` +
      `Commands: query, click, type, attrs, visible, wait-for, select, count, html`
  );
  process.exit(0);
}

const [command, selector, ...rest] = positional;
const timeout = parseInt(flags.timeout ?? '5000', 10);

if (!selector) {
  console.error('Error: selector is required');
  process.exit(1);
}

const cdp = await connect(connectOpts(flags));

try {
  await cdp.enableDomains('Runtime', 'DOM');

  switch (command) {
    case 'query': {
      const result = await evalOnSelector(
        selector,
        `el.textContent.trim()`
      );
      console.log(result);
      break;
    }

    case 'html': {
      const prop = flags['outer-html'] ? 'outerHTML' : 'innerHTML';
      const result = await evalOnSelector(selector, `el.${prop}`);
      console.log(truncate(result, 10000));
      break;
    }

    case 'attrs': {
      const result = await evalOnSelector(
        selector,
        `JSON.stringify(
          Array.from(el.attributes).reduce((o, a) => { o[a.name] = a.value; return o; }, {}),
          null, 2
        )`
      );
      console.log(result);
      break;
    }

    case 'visible': {
      const result = await evalOnSelector(
        selector,
        `(() => {
          const r = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return JSON.stringify({
            visible: style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0' && r.width > 0 && r.height > 0,
            display: style.display,
            visibility: style.visibility,
            opacity: style.opacity,
            rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
          }, null, 2);
        })()`
      );
      console.log(result);
      break;
    }

    case 'count': {
      const result = await evalInPage(
        `document.querySelectorAll(${JSON.stringify(selector)}).length`
      );
      console.log(result);
      break;
    }

    case 'click': {
      // Get element center coordinates and dispatch click
      const coords = await evalOnSelector(
        selector,
        `(() => {
          const r = el.getBoundingClientRect();
          return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
        })()`
      );
      const { x, y } = JSON.parse(coords);

      // Use Input domain for realistic click
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
      console.log(`Clicked "${selector}" at (${Math.round(x)}, ${Math.round(y)})`);
      break;
    }

    case 'type': {
      const text = rest.join(' ');
      if (!text) {
        console.error('Error: text argument required for type command');
        process.exit(1);
      }

      // Focus the element first
      await evalOnSelector(selector, `el.focus()`);

      // Clear existing value
      await evalOnSelector(selector, `(el.value = '', el.dispatchEvent(new Event('input', { bubbles: true })))`);

      // Type character by character for realistic input
      for (const char of text) {
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          text: char,
          key: char,
          unmodifiedText: char,
        });
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: char,
        });
      }

      // Trigger change event
      await evalOnSelector(
        selector,
        `el.dispatchEvent(new Event('change', { bubbles: true }))`
      );

      console.log(`Typed "${text}" into "${selector}"`);
      break;
    }

    case 'select': {
      const value = rest[0];
      if (!value) {
        console.error('Error: value argument required for select command');
        process.exit(1);
      }
      await evalOnSelector(
        selector,
        `(el.value = ${JSON.stringify(value)},
          el.dispatchEvent(new Event('change', { bubbles: true })),
          el.dispatchEvent(new Event('input', { bubbles: true })))`
      );
      console.log(`Selected "${value}" in "${selector}"`);
      break;
    }

    case 'wait-for': {
      console.log(`Waiting for "${selector}" (timeout: ${timeout}ms)...`);
      const start = Date.now();
      const pollInterval = 200;

      while (Date.now() - start < timeout) {
        const found = await evalInPage(
          `!!document.querySelector(${JSON.stringify(selector)})`
        );
        if (found === 'true') {
          console.log(`✓ Element found after ${Date.now() - start}ms`);
          cdp.close();
          process.exit(0);
        }
        await new Promise((r) => setTimeout(r, pollInterval));
      }

      console.error(`✗ Element "${selector}" not found within ${timeout}ms`);
      process.exit(1);
    }

    default:
      console.error(`Unknown command: ${command}`);
      console.error(`Available: query, click, type, attrs, visible, wait-for, select, count, html`);
      process.exit(1);
  }
} finally {
  cdp.close();
}

async function evalInPage(expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression: `String(${expression})`,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        'Evaluation failed'
    );
  }
  return result.result.value;
}

async function evalOnSelector(selector, bodyExpression) {
  const expression = `
    (() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('Element not found: ${selector.replace(/'/g, "\\'")}');
      return String(${bodyExpression});
    })()
  `;
  return evalInPage(expression);
}
