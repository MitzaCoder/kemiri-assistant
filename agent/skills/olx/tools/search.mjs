#!/usr/bin/env node
/**
 * OLX search — find listings for a product query via the OLX GraphQL API.
 *
 * Usage:
 *   node tools/search.mjs "iphone 13"                 # first 40 results (compact table)
 *   node tools/search.mjs "245 35 19" --limit 40 --page 2
 *   node tools/search.mjs "anvelope" --json           # full raw JSON
 *   node tools/search.mjs "canon eos" --fields title,price,city --max 10
 *   node tools/search.mjs "ps5" --pages 1-5 --delay 2 # pages 1..5, 2s between requests
 *   node tools/search.mjs "ps5" --pages 1,3,5         # specific pages
 *   node tools/search.mjs "iphone 13" --region "Bucuresti - Ilfov"
 *   node tools/search.mjs "iphone" --city timisoara --limit 10
 *   node tools/search.mjs "iphone" --list-regions     # show region options
 *   node tools/search.mjs "iphone" --list-cities
 *
 * Flags:
 *   --page N        page number (1-based, 40/page)
 *   --pages RANGE   fetch several pages, e.g. "1-5" or "1,3,5" (40 each, deduped)
 *   --offset N      raw offset instead of page
 *   --limit N       how many to fetch (default 40, max 40/request)
 *   --max N         how many to print (default all fetched)
 *   --fields a,b,c  only print these summary fields
 *   --json          dump the raw GraphQL JSON instead of the table
 *   --region X      filter by region: name, slug, or id (e.g. "Bucuresti - Ilfov", 46)
 *   --city X        filter by city: name, slug, or id (e.g. Timisoara, 97487)
 *   --list-regions  print region options (id/count/label/url) and exit
 *   --list-cities   print city options and exit
 *   --delay N       seconds to sleep before each request (rate-limit etiquette)
 *   --port P        Chrome debugging port (default 9222)
 *   --tab-url PAT   tab URL pattern (default olx.ro)
 *   --no-open       fail instead of opening an olx.ro tab when none is open
 */
import { olxConnect, searchListings, searchPage, summarizeListing, listLocations, resolveLocation } from './lib/olx.mjs';

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

function parseArgs(argv) {
  const opts = { fields: null, json: false, page: null, pages: null, offset: null, limit: 40, max: null, delay: 0, region: null, city: null, list: null, port: 9222, tabUrl: 'olx.ro', noOpen: false };
  const positional = [];
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--page') opts.page = Number(argv[++i]);
    else if (a === '--pages') opts.pages = argv[++i];
    else if (a === '--offset') opts.offset = Number(argv[++i]);
    else if (a === '--limit') opts.limit = Number(argv[++i]);
    else if (a === '--max') opts.max = Number(argv[++i]);
    else if (a === '--fields') opts.fields = argv[++i].split(',');
    else if (a === '--json') opts.json = true;
    else if (a === '--delay') opts.delay = Number(argv[++i]);
    else if (a === '--region') opts.region = argv[++i];
    else if (a === '--city') opts.city = argv[++i];
    else if (a === '--list-regions') opts.list = 'region';
    else if (a === '--list-cities') opts.list = 'city';
    else if (a === '--port') opts.port = Number(argv[++i]);
    else if (a === '--tab-url') opts.tabUrl = argv[++i];
    else if (a === '--no-open') opts.noOpen = true;
    else positional.push(a);
  }
  opts.query = positional.join(' ') || opts.query;
  return opts;
}

/** Parse "1-5" or "1,3,5" or "3" into a sorted unique array of page numbers. */
function parseRange(spec) {
  const pages = new Set();
  for (const part of String(spec).split(',')) {
    const m = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new Error(`Bad --pages range: "${part}" (use e.g. 1-5 or 1,3,5)`);
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (to < from) throw new Error(`Bad --pages range: "${part}" (end < start)`);
    for (let p = from; p <= to; p++) pages.add(p);
  }
  return [...pages].sort((a, b) => a - b);
}

const opts = parseArgs(process.argv);
if (!opts.query) {
  console.error('Usage: node search.mjs "<query>" [--page N|--pages RANGE] [--limit N] [--delay N] [--json] [--fields a,b,c]');
  process.exit(1);
}

const cdp = await olxConnect({ port: opts.port, tabUrl: opts.tabUrl, noOpen: opts.noOpen }).catch(
  (err) => {
    console.error(`olx: ${err.message}`);
    process.exit(1);
  }
);

// --list-regions / --list-cities: just print options and exit
if (opts.list) {
  const options = await listLocations(cdp, opts.list, opts.query || '');
  cdp.close();
  console.log(`${opts.list === 'region' ? 'Regions' : 'Cities'} (count for "${opts.query || ''}"):`);
  options.forEach((o) => console.log(`${String(o.id).padEnd(8)} ${String(o.count).padStart(6)}  ${o.label}  ${o.url}`));
  process.exit(0);
}

// resolve location filters → extra GraphQL searchParameters
const extraParams = await resolveLocation(cdp, opts.query || '', { region: opts.region, city: opts.city });
const locLabel = [opts.region ? `region=${opts.region}` : null, opts.city ? `city=${opts.city}` : null].filter(Boolean).join(' + ');

let all = [];
let perPage = [];

if (opts.pages) {
  const pages = parseRange(opts.pages);
  for (const page of pages) {
    if (opts.delay > 0) {
      console.log(`⏳ sleeping ${opts.delay}s before page ${page}...`);
      await sleep(opts.delay);
    }
    const { listings, metadata } = await searchPage(cdp, opts.query, page, extraParams);
    perPage.push({ page, metadata });
    const before = all.length;
    for (const l of listings) {
      if (!all.some((x) => x.id === l.id)) all.push(l);
    }
    console.log(`page ${page}: ${listings.length} fetched (${all.length - before} new)`);
  }
} else {
  if (opts.delay > 0) {
    console.log(`⏳ sleeping ${opts.delay}s before request...`);
    await sleep(opts.delay);
  }
  const offset = opts.offset ?? ((opts.page ? opts.page - 1 : 0) * 40);
  const { listings, metadata } = await searchListings(cdp, opts.query, { offset, limit: opts.limit, extraParams });
  all = listings;
  perPage = [{ page: opts.page ?? 1, metadata }];
}
cdp.close();

if (opts.json) {
  console.log(JSON.stringify({ query: opts.query, location: locLabel || null, pages: perPage, listings: all }, null, 2));
  process.exit(0);
}

const totalVisible = perPage[0]?.metadata?.visible_total_count ?? '?';
console.log(`Query: "${opts.query}"${locLabel ? `  [${locLabel}]` : ''}  →  ${all.length} unique listings${opts.pages ? ` across ${perPage.length} pages` : ''}`);
console.log(`Total visible: ${totalVisible}  (search depth capped at ~1000 / 25 pages)`);
console.log('─'.repeat(100));

const summaries = all.map(summarizeListing);
const rows = (opts.max ? summaries.slice(0, opts.max) : summaries).map((s) => {
  if (opts.fields) {
    return opts.fields.map((f) => s[f] ?? '').join(' | ');
  }
  return [
    s.id,
    s.price ? `${s.price}${s.negotiable ? ' (neg.)' : ''}` : '-',
    (s.title || '').slice(0, 55),
    s.city || s.region || '-',
    s.seller ? `${s.seller}${s.isOnline ? ' ●' : ''}` : '-',
    (s.created || '').slice(0, 10),
    s.promoted ? 'PROMO' : '',
  ].join('  ');
});
rows.forEach((r) => console.log(r));
