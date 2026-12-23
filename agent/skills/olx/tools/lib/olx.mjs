/**
 * OLX skill core — shared library.
 * Zero dependencies — Node 22+ native WebSocket + fetch.
 *
 * Uses the Chrome CDP connection to talk to olx.ro from the page context
 * (same-origin), which avoids bot-detection / auth issues.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { connect } from './cdp.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const LISTING_SEARCH_QUERY = readFileSync(
  join(__dirname, '..', 'listing-search-query.graphql'),
  'utf8'
);

/** Where to open a tab when the user has none on OLX. */
export const OLX_HOME = 'https://www.olx.ro/';

/**
 * Connect to the olx.ro tab in Chrome, opening one if there is none.
 * Chrome keeps tabs across calls, so "no olx.ro tab" is the
 * normal state, not an error. Pass `noOpen: true` (--no-open) to require one.
 */
export async function olxConnect(opts = {}) {
  const cdp = await connect({
    port: opts.port ?? 9222,
    tabUrl: opts.tabUrl ?? 'olx.ro',
    openUrl: OLX_HOME,
    noOpen: opts.noOpen ?? false,
  });
  await checkAccess(cdp);
  return cdp;
}

export async function checkAccess(cdp) {
  const page = await cdp.evaluate(`document.title + ' ' + document.body.innerText.slice(0, 400)`);
  if (/access denied|blocked|just a moment|captcha|security check|verify you are human|acces interzis/i.test(page?.result?.value)) {
    cdp.close();
    throw Error('OLX blocked this visit or requires verification. Stop and ask for the listing text.');
  }
}

/** POST to the OLX GraphQL gateway from the page context. */
export async function gql(cdp, query, variables) {
  const payload = JSON.stringify({ query, variables });
  const expr = `fetch('/apigateway/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: ${JSON.stringify(payload)}
  }).then(r => r.json())`;
  const res = await cdp.evaluate(expr, { awaitPromise: true });
  if (res?.exceptionDetails) {
    throw new Error('OLX request failed. If blocked or challenged, stop and ask for the listing text. GraphQL fetch failed: ' + JSON.stringify(res.exceptionDetails).slice(0, 500));
  }
  return res?.result?.value;
}

/**
 * Search OLX for listings.
 * @param {object} cdp - CDP connection
 * @param {string} query - search text (e.g. "iphone 13", "245 35 19")
 * @param {object} [opts]
 * @param {number} [opts.offset=0]
 * @param {number} [opts.limit=40] - max 40 per request
 * @param {Array<{key:string,value:string}>} [opts.extraParams] - e.g. category filter
 * @returns {Promise<{listings: Array, metadata: object}>}
 */
export async function searchListings(cdp, query, opts = {}) {
  const offset = opts.offset ?? 0;
  const limit = opts.limit ?? 40;
  const searchParameters = [
    { key: 'offset', value: String(offset) },
    { key: 'limit', value: String(limit) },
    { key: 'query', value: query },
    ...(opts.extraParams || []),
  ];
  const variables = {
    searchParameters,
    fetchPayAndShip: false,
    searchOptions: null,
  };
  const data = await gql(cdp, LISTING_SEARCH_QUERY, variables);
  const result = data?.data?.clientCompatibleListings;
  if (!result || result.__typename !== 'ListingSuccess') {
    throw new Error('GraphQL search failed: ' + JSON.stringify(result || data).slice(0, 300));
  }
  return { listings: result.data, metadata: result.metadata };
}

/**
 * Fetch listings for a given page number (1-based). Page size = 40.
 */
export async function searchPage(cdp, query, page = 1, extraParams = []) {
  return searchListings(cdp, query, { offset: (page - 1) * 40, limit: 40, extraParams });
}

// --- location (region / city) filtering ---

/** Normalize a label for matching: lowercase, strip diacritics (ș→s, ă→a…). */
function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * List available regions or cities (id, count, label, url) from OLX's facet API.
 * @param {object} cdp - CDP connection
 * @param {'region'|'city'} field
 * @param {string} [query] - search query (used for facet counts)
 * @returns {Promise<Array<{id:number,count:number,label:string,url:string}>>}
 */
export async function listLocations(cdp, field, query = '') {
  const facets = encodeURIComponent(JSON.stringify([{ field, fetchLabel: true, fetchUrl: true, limit: 100 }]));
  const url = `https://www.olx.ro/api/v1/offers/metadata/search/?offset=0&limit=40&query=${encodeURIComponent(query)}&facets=${facets}`;
  const res = await cdp.evaluate(`fetch(${JSON.stringify(url)}).then(r=>r.json())`, { awaitPromise: true });
  const facet = res?.result?.value?.data?.facets?.[field];
  if (!facet) throw new Error(`Could not fetch ${field} options from OLX`);
  return (Array.isArray(facet) ? facet : Object.values(facet)).map((o) => ({
    id: o.id,
    count: o.count,
    label: o.label,
    url: o.url,
  }));
}

/**
 * Resolve a region/city name (or slug, or numeric id) into search parameters.
 * Accepts e.g. "Bucuresti - Ilfov", "bucuresti-ilfov-judet", "46", "Timisoara".
 * @returns {Promise<Array<{key:string,value:string}>>} e.g. [{key:'region_id',value:'46'}]
 */
export async function resolveLocation(cdp, query, { region, city } = {}) {
  const params = [];
  for (const [field, input] of [['region', region], ['city', city]]) {
    if (!input) continue;
    const options = await listLocations(cdp, field, query);
    let match;
    if (/^\d+$/.test(String(input))) {
      match = options.find((o) => String(o.id) === String(input));
      if (!match) throw new Error(`No ${field} with id ${input}`);
    } else {
      const n = norm(input);
      const urlNorm = (o) => norm(o.url).replace(/^\//, '');
      match =
        options.find((o) => norm(o.label) === n) ||
        options.find((o) => urlNorm(o) === n || urlNorm(o).startsWith(n)) ||
        options.find((o) => norm(o.label).includes(n));
      if (!match) {
        const samples = options.slice(0, 10).map((o) => o.label).join(', ');
        throw new Error(`No ${field} matching "${input}". Options: ${samples}${options.length > 10 ? '…' : ''}`);
      }
    }
    params.push({ key: `${field}_id`, value: String(match.id) });
  }
  return params;
}

/** Compact, human-readable summary of one listing. */
export function summarizeListing(l) {
  const priceParam = (l.params || []).find((p) => p.key === 'price');
  const price = priceParam?.value;
  return {
    id: l.id,
    title: l.title,
    price: price?.label ?? null,
    priceValue: price?.value ?? null,
    negotiable: price?.negotiable ?? false,
    currency: price?.currency ?? null,
    city: l.location?.city?.name ?? null,
    region: l.location?.region?.name ?? null,
    seller: l.user?.name ?? null,
    sellerType: l.user?.seller_type ?? l.offer_type ?? null,
    isOnline: l.user?.is_online ?? null,
    created: l.created_time ?? null,
    updated: l.last_refresh_time ?? null,
    promoted: l.promotion?.highlighted || l.promotion?.top_ad || l.promotion?.urgent || false,
    photo: l.photos?.[0]?.link?.replace('{width}x{height}', '200x150') ?? null,
    url: l.url ?? null,
    description: (l.description || '').slice(0, 300),
  };
}
