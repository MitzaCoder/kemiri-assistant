#!/usr/bin/env node
// Copies what the web app renders markdown with into app/src/main/assets/,
// so both apps draw code the same (mermaid.js is copied by the Gradle build):
//
// - shiki/: the TextMate grammars and Catppuccin themes Shiki highlights
//   with, for tm4e;
// - the dev pages' samples (debug builds only), as the web's /dev pages use.
//
//   node scripts/web-assets.mjs       (needs `bun install` in ../web)
//
// Add a language by adding its Shiki name to LANGS; languages it embeds come
// along. langs.json maps names and aliases to files and scope names, and
// target scopes to the grammars injected into them.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// What code blocks and tool cards show most: the web's EXT_LANG and aliases.
const LANGS = `
bash c cpp csharp css dart diff docker fish go graphql html ini java javascript
json jsonc jsx kotlin latex lua make markdown nix php python regexp ruby rust
scss sql svelte swift toml tsx typescript typst vue xml yaml
`
	.trim()
	.split(/\s+/);
const THEMES = ['catppuccin-latte', 'catppuccin-mocha'];

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const modules = join(root, '../web/node_modules');
const shiki = join(modules, '@shikijs');
const out = join(root, 'app/src/main/assets/shiki');

const load = async (kind, name) =>
	(await import(pathToFileURL(join(shiki, kind, 'dist', `${name}.mjs`)).href)).default;

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'langs'), { recursive: true });

/**
 * tm4e's regex engine (joni) rejects lookbehinds whose alternatives differ
 * in length, e.g. `(?<=^|[;&])` or `(?<=(?:\W|^)for)`, which Oniguruma and
 * JavaScript accept. Such lookbehinds are expanded into one per fixed-length
 * variant: `(?:(?<=^)|(?<=[;&]))`, and negative ones `(?<!a)(?<!b)`.
 */

/** Index just past the character class starting at `i`. */
function classEnd(p, i) {
	let j = i + 1;
	if (p[j] === '^') j++;
	if (p[j] === ']') j++;
	for (; j < p.length && p[j] !== ']'; j++) {
		if (p[j] === '\\') j++;
		else if (p[j] === '[' && p[j + 1] === ':') j = p.indexOf(':]', j) + 1;
		else if (p[j] === '[') j = classEnd(p, j) - 1;
	}
	return j + 1;
}

/** Index just past the group starting at `i` (at its `(`). */
function groupEnd(p, i) {
	let depth = 0;
	for (let j = i; j < p.length; j++) {
		if (p[j] === '\\') j++;
		else if (p[j] === '[') j = classEnd(p, j) - 1;
		else if (p[j] === '(') depth++;
		else if (p[j] === ')' && --depth === 0) return j + 1;
	}
	return p.length;
}

/** Top-level alternatives of a pattern. */
function alternatives(p) {
	const out = [];
	let start = 0;
	for (let j = 0; j < p.length; j++) {
		if (p[j] === '\\') j++;
		else if (p[j] === '[') j = classEnd(p, j) - 1;
		else if (p[j] === '(') j = groupEnd(p, j) - 1;
		else if (p[j] === '|') {
			out.push(p.slice(start, j));
			start = j + 1;
		}
	}
	out.push(p.slice(start));
	return out;
}

/**
 * The variants a lookbehind body can match, each a concatenation without
 * alternation: non-capturing groups and `?`-optional atoms are multiplied
 * out. Capturing or repeated groups stay as they are. Gives up (returns
 * the body) past 64 variants.
 */
function variants(body) {
	let result = [];
	for (const alt of alternatives(body)) {
		let seqs = [''];
		for (let i = 0; i < alt.length; ) {
			let atom;
			let end;
			if (alt[i] === '\\') end = i + 2;
			else if (alt[i] === '[') end = classEnd(alt, i);
			else if (alt[i] === '(') end = groupEnd(alt, i);
			else end = i + 1;
			atom = alt.slice(i, end);
			let quant = '';
			const q = /^(\?\??|\*\??|\+\??|\{\d*,?\d*\}\??)/.exec(alt.slice(end));
			if (q && q[0]) quant = q[0];
			i = end + quant.length;
			let choices;
			if (atom.startsWith('(?:') && !quant) choices = variants(atom.slice(3, -1));
			else if (quant === '?' || quant === '??') {
				const inner = atom.startsWith('(?:') ? variants(atom.slice(3, -1)) : [atom];
				choices = [...inner, ''];
			} else choices = [atom + quant];
			seqs = seqs.flatMap((s) => choices.map((c) => s + c));
			if (seqs.length > 64) return [body];
		}
		result = result.concat(seqs);
	}
	return result;
}

function splitLookbehinds(pattern) {
	let out = '';
	for (let i = 0; i < pattern.length; i++) {
		const c = pattern[i];
		if (c === '\\') {
			out += c + (pattern[i + 1] ?? '');
			i++;
			continue;
		}
		if (c === '[') {
			const end = classEnd(pattern, i);
			out += pattern.slice(i, end);
			i = end - 1;
			continue;
		}
		const look = pattern.startsWith('(?<=', i) ? '=' : pattern.startsWith('(?<!', i) ? '!' : null;
		if (!look) {
			out += c;
			continue;
		}
		const end = groupEnd(pattern, i);
		const body = splitLookbehinds(pattern.slice(i + 4, end - 1));
		const parts = [...new Set(variants(body))];
		if (parts.length === 1) out += `(?<${look}${parts[0]})`;
		else if (look === '=') out += `(?:${parts.map((a) => `(?<=${a})`).join('|')})`;
		else out += parts.map((a) => `(?<!${a})`).join('');
		i = end - 1;
	}
	return out;
}

const CAPTURES = ['captures', 'beginCaptures', 'endCaptures', 'whileCaptures'];

/**
 * vscode-textmate skips captures keyed by anything but a group number, such
 * as the stray `end` and `name` in the xml grammar's comment captures; tm4e
 * takes every value for a rule and throws, so they are dropped.
 */
function fixCaptures(captures) {
	for (const [key, value] of Object.entries(captures)) {
		if (!/^\d+$/.test(key) || !value || typeof value !== 'object') delete captures[key];
	}
}

function fixPatterns(node) {
	if (Array.isArray(node)) return node.forEach(fixPatterns);
	if (!node || typeof node !== 'object') return;
	for (const [key, value] of Object.entries(node)) {
		if (typeof value === 'string' && ['match', 'begin', 'end', 'while'].includes(key))
			node[key] = splitLookbehinds(value);
		else if (CAPTURES.includes(key) && value && typeof value === 'object' && !Array.isArray(value)) {
			fixCaptures(value);
			fixPatterns(value);
		} else fixPatterns(value);
	}
}

const grammars = new Map();
for (const name of LANGS) {
	for (const grammar of await load('langs', name)) grammars.set(grammar.name, grammar);
}

const index = { scopes: {}, names: {}, injections: {} };
for (const [name, grammar] of grammars) {
	fixPatterns(grammar);
	writeFileSync(join(out, 'langs', `${name}.json`), JSON.stringify(grammar));
	index.scopes[grammar.scopeName] = name;
	for (const alias of [name, ...(grammar.aliases ?? [])]) index.names[alias] ??= name;
	for (const target of grammar.injectTo ?? []) (index.injections[target] ??= []).push(grammar.scopeName);
}
writeFileSync(join(out, 'langs.json'), JSON.stringify(index, null, 1));

// tm4e reads TextMate's `settings`; like Shiki, put the editor colors first.
for (const name of THEMES) {
	const theme = await load('themes', name);
	const settings = [
		{
			settings: {
				foreground: theme.colors?.['editor.foreground'],
				background: theme.colors?.['editor.background']
			}
		},
		...(theme.tokenColors ?? theme.settings ?? [])
	];
	writeFileSync(join(out, `${name}.json`), JSON.stringify({ name, settings }));
}

const files = readdirSync(join(out, 'langs')).length;
console.log(`Wrote ${files} grammars (${LANGS.length} asked for) and ${THEMES.length} themes to ${out}`);


// Debug builds' dev pages render the same samples as the web's /dev pages.
const dev = join(root, 'app/src/debug/assets/dev');
mkdirSync(dev, { recursive: true });
const pages = join(root, '../web/src/routes/dev');
copyFileSync(join(pages, 'markdown/sample.md'), join(dev, 'sample.md'));

// The widget sets of /dev/widgets; the synthetic ones are TypeScript (only
// type imports), which Node runs as is. Times in them are relative to now,
// so rerun this to refresh them.
const widgets = join(pages, 'widgets');
const loadTs = async (file) => import(pathToFileURL(join(widgets, file)).href);
const { synthetic } = await loadTs('synthetic.ts');
const { syntheticTrains } = await loadTs('synthetic-trains.ts');
const json = (file) => JSON.parse(readFileSync(join(widgets, file), 'utf8'));
const skies = ['clear', 'partly', 'cloudy', 'overcast', 'fog', 'drizzle', 'rain', 'showers', 'sleet', 'snow', 'storm', ''];
const scenes = skies.flatMap((sky) =>
	[true, false].map((day) => ({
		...synthetic[0],
		sky,
		is_day: day,
		condition: `${sky || 'unknown'} · ${day ? 'day' : 'night'}`,
		hourly: []
	}))
);
writeFileSync(
	join(dev, 'widgets.json'),
	JSON.stringify({
		captured: json('captured.json'),
		synthetic,
		scenes,
		trains: [...json('captured-trains.json'), ...syntheticTrains]
	})
);
console.log(`Copied the dev samples to ${dev}`);
