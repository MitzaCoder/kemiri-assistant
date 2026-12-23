import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * The artifact build runs in a child `node` process (Node 24 strips the
 * types), so it never joins the dev server's Vite SSR graph and a bad build
 * cannot hang the server. Node wants explicit extensions, but the app's TS
 * imports are extensionless (`#lib/artifacts/protocol`, `./confinement`); this
 * loader adds the extension and resolves the `#lib/*` package imports.
 *
 * Plain JS: it runs in Node's loader thread, before type stripping.
 */

const ROOT = process.cwd();
const SUFFIXES = ['', '.ts', '.js', '.mjs', '/index.ts', '/index.js'];

/**
 * @param {string} base
 * @returns {string | undefined}
 */
function resolveFile(base) {
	for (const suffix of SUFFIXES) {
		const candidate = base + suffix;
		try {
			if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
		} catch {
			// Keep trying the next suffix.
		}
	}
	return undefined;
}

/**
 * A resolved file as a module URL Node can load; `.ts` needs its own format.
 * @param {string} resolvedFile
 * @returns {import('node:module').ResolveFnOutput}
 */
function resolved(resolvedFile) {
	return {
		url: pathToFileURL(resolvedFile).href,
		...(resolvedFile.endsWith('.ts') || resolvedFile.endsWith('.mts')
			? { format: 'module-typescript' }
			: {}),
		shortCircuit: true
	};
}

/**
 * @type {import('node:module').ResolveHook}
 */
export async function resolve(specifier, context, nextResolve) {
	if (specifier === '#lib' || specifier.startsWith('#lib/')) {
		const relative =
			specifier === '#lib' ? 'src/lib/index.js' : `src/lib/${specifier.slice('#lib/'.length)}`;
		const file = resolveFile(path.resolve(ROOT, relative));
		if (file) return resolved(file);
	}
	if (
		(specifier.startsWith('./') || specifier.startsWith('../')) &&
		context.parentURL?.startsWith('file:')
	) {
		const parent = path.dirname(fileURLToPath(context.parentURL));
		const file = resolveFile(path.resolve(parent, specifier));
		if (file) return resolved(file);
	}
	return nextResolve(specifier, context);
}
