#!/usr/bin/env node
/**
 * OLX listing details — open a listing page and extract full details
 * (title, price, description, specs, seller, rating, photos).
 *
 * Usage:
 *   node tools/details.mjs "https://www.olx.ro/d/oferta/...-IDxxxx.html"
 *   node tools/details.mjs "302500067"          # by listing ID
 *   node tools/details.mjs "<url>" --json       # raw structured output
 *
 * Extraction strategy (two sources):
 *   1. JSON-LD Product schema embedded in the page — structured: name,
 *      description, images, price, currency, category, sku
 *   2. DOM: price container, seller block (rating, member-since, last-active),
 *      specs, last-updated date, ad ID
 *
 * Flags:
 *   --json    dump everything (JSON-LD + DOM-derived) as JSON
 *   --wait N  seconds to wait after navigation for lazy content (default 8)
 *   --delay N seconds to sleep before navigating (rate-limit etiquette)
 *   --port P  Chrome debugging port (default 9222)
 *   --tab-url PAT  tab URL pattern (default olx.ro)
 *   --no-open      fail instead of opening an olx.ro tab when none is open
 */
import { olxConnect, checkAccess } from './lib/olx.mjs';

const arg = process.argv[2];
if (!arg || arg.startsWith('--')) {
  console.error('Usage: node details.mjs "<listing-url|id>" [--json]');
  process.exit(1);
}
const asJson = process.argv.includes('--json');
const portIdx = process.argv.indexOf('--port');
const tabIdx = process.argv.indexOf('--tab-url');
const waitIdx = process.argv.indexOf('--wait');
const delayIdx = process.argv.indexOf('--delay');
const noOpen = process.argv.includes('--no-open');
const port = Number(portIdx > -1 ? process.argv[portIdx + 1] : 9222);
const tabUrl = tabIdx > -1 ? process.argv[tabIdx + 1] : 'olx.ro';
const waitSecs = Number(waitIdx > -1 ? process.argv[waitIdx + 1] : 8);
const delaySecs = Number(delayIdx > -1 ? process.argv[delayIdx + 1] : 0);

const cdp = await olxConnect({ port, tabUrl, noOpen }).catch((err) => {
  console.error(`olx: ${err.message}`);
  process.exit(1);
});
await cdp.send('Page.enable');

const target = /^https?:\/\//.test(arg)
  ? arg
  : await resolveIdToUrl(cdp, arg);

async function resolveIdToUrl(cdp, id) {
  const { LISTING_SEARCH_QUERY } = await import('./lib/olx.mjs');
  const variables = {
    searchParameters: [{ key: 'offset', value: '0' }, { key: 'limit', value: '1' }, { key: 'query', value: id }],
    fetchPayAndShip: false,
    searchOptions: null,
  };
  const payload = JSON.stringify({ query: LISTING_SEARCH_QUERY, variables });
  const expr = `fetch('/apigateway/graphql', { method:'POST', headers:{'content-type':'application/json'}, body: ${JSON.stringify(payload)} }).then(r=>r.json())`;
  const res = await cdp.evaluate(expr, { awaitPromise: true });
  const listing = res?.result?.value?.data?.clientCompatibleListings?.data?.[0];
  if (!listing) throw new Error(`Could not resolve listing id ${id}`);
  return listing.url;
}

console.log(`Opening: ${target}`);
if (delaySecs > 0) {
  console.log(`⏳ sleeping ${delaySecs}s before navigating (rate-limit etiquette)...`);
  await new Promise((r) => setTimeout(r, delaySecs * 1000));
}
await cdp.send('Page.navigate', { url: target });
// wait for SPA + lazy content (--wait to tune pacing / slow networks)
await new Promise((r) => setTimeout(r, waitSecs * 1000));

await checkAccess(cdp);
const r = await cdp.evaluate(`
(function () {
  const out = { url: location.href, title: document.title };

  // --- JSON-LD ---
  out.ldjson = [...document.querySelectorAll('script[type="application/ld+json"]')]
    .map(s => { try { return JSON.parse(s.textContent); } catch { return null; } })
    .filter(Boolean);

  // --- price ---
  const priceEl = document.querySelector('[data-testid="ad-price-container"]');
  out.priceText = priceEl ? priceEl.innerText.trim() : null;

  // --- main content text ---
  const main = document.querySelector('[data-testid="main"]');
  const text = main ? main.innerText : '';
  out.lastUpdated = (text.match(/Reactualizat[^\\n]*/i) || [null])[0]?.trim() || null;
  out.adId = (text.match(/ID:\\s*(\\d+)/) || [null, null])[1] || null;
  out.sellerType = (text.match(/^(Firma|Persoana fizica|PRIVAT)$/m) || [null, null])[1] || null;

  // --- seller block (join lines with ' | ' so regexes stop at line ends) ---
  const seller = [...document.querySelectorAll('div')].find(e =>
    /Pe OLX din|ratinguri|Trimite mesaj/.test(e.innerText) && e.children.length < 8 && e.innerText.length < 800
  );
  const sellerText = seller ? seller.innerText : '';
  const st = sellerText.replace(/\\n+/g, ' | ').slice(0, 600);
  out.sellerText = st || null;
  const ratingMatch = st.match(/([0-9].[0-9])[ ]*\\/[ ]*5[ ]*[| ]*(?:\\(([0-9.,]+)[^)]*ratinguri?\\))?/);
  out.rating = ratingMatch ? { score: ratingMatch[1], count: ratingMatch[2] || null } : null;
  out.noRating = /Nu are încă ratinguri/.test(st);
  out.memberSince = (st.match(/Pe OLX din ([^|]+)/) || [null, null])[1]?.trim() || null;
  out.lastActive = ((st.match(/Activ[^|]*/) || [null])[0] || '').replace(/^Activ\\s*/, '').trim() || null;
  out.sellerName = (st.split('|')[1] || '').trim() || null;

  // --- specs (key: value lines before DESCRIERE) ---
  const descIdx = text.indexOf('DESCRIERE');
  const beforeDesc = descIdx > -1 ? text.slice(0, descIdx) : '';
  out.specs = beforeDesc
    .split('\\n')
    .map(l => l.trim())
    .filter(l => /^[A-Za-zĂÂÎȘȚăâîșț0-9 ]+:/u.test(l) && l.length < 120 && !l.startsWith('Reactualizat')
      && !/CarVertical|finanțare|Calculează|PROMOVEAZĂ|REACTUALIZEAZĂ|RAPORT|Verificati|obtineti/i.test(l))
    .slice(0, 20);

  return JSON.stringify(out);
})()`);

if (r?.exceptionDetails) {
  console.error('⚠️ extraction JS error:', r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  process.exit(1);
}
const d = JSON.parse(r?.result?.value ?? 'null');
if (d === undefined || d === null) {
  console.error('Extraction failed. Page might not have loaded.');
  process.exit(1);
}

if (asJson) {
  console.log(JSON.stringify(d, null, 2));
} else {
  const product = (d.ldjson || []).find((x) => x?.['@type'] === 'Product');
  const offer = product?.offers || {};
  console.log('─'.repeat(90));
  console.log('TITLE   :', product?.name || (d.title || '').split(' • ')[0]);
  console.log('PRICE   :', d.priceText || (offer.price ? `${offer.price} ${offer.priceCurrency}` : '?'));
  console.log('CITY    :', offer?.areaServed?.name || '?');
  console.log('CATEGORY:', (product?.category || '').replace('https://www.olx.ro', ''));
  console.log('ID      :', d.adId || product?.sku || '?');
  console.log('UPDATED :', d.lastUpdated || '?');
  console.log('SELLER  :', d.sellerName || d.sellerText || '?');
  if (d.rating) console.log('RATING  :', d.rating.score + '/5' + (d.rating.count ? ' (' + d.rating.count + ' ratings)' : ''));
  else if (d.noRating) console.log('RATING  : none yet');
  if (d.memberSince) console.log('MEMBER  :', d.memberSince);
  if (d.lastActive) console.log('ACTIVE  :', d.lastActive);
  console.log('SPECS   :');
  (d.specs || []).forEach((s) => console.log('   ', s));
  console.log('DESC    :', (product?.description || '').slice(0, 500));
  console.log('PHOTOS  :', (product?.image || []).length, 'images');
  console.log('URL     :', d.url);
}
cdp.close();
