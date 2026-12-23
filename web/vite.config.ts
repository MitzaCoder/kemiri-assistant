import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import { playwright } from '@vitest/browser-playwright';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { parsePublicUrls } from './src/lib/server/pairing/routes.ts';

// The dev server answers on this machine only unless `.env` says otherwise
// (see `.env.example`): `KEMIRI_ASSISTANT_DEV_HOST` binds it to an address or name,
// `KEMIRI_ASSISTANT_DEV_PORT` moves it off 5173, and `KEMIRI_ASSISTANT_DEV_ALLOWED_HOSTS` lists
// the names a browser may reach it by, comma-separated, besides localhost,
// IP addresses and the bound name itself.
const DEV_HOST = 'localhost';
const DEV_PORT = 5173;

/** Whether Vite's host check already allows `host`: localhost and IP addresses. */
function isLocalAddress(host: string) {
	return host === 'localhost' || host.endsWith('.localhost') || isIP(host) !== 0;
}

function devServer(env: Record<string, string>) {
	const host = env.KEMIRI_ASSISTANT_DEV_HOST?.trim() || DEV_HOST;
	const port = Number(env.KEMIRI_ASSISTANT_DEV_PORT || DEV_PORT);
	if (!Number.isInteger(port) || port < 1 || port > 65_535)
		throw new Error(
			`KEMIRI_ASSISTANT_DEV_PORT must be a port number, got "${env.KEMIRI_ASSISTANT_DEV_PORT}"`
		);

	const allowedHosts = [
		...(isLocalAddress(host) ? [] : [host]),
		...(env.KEMIRI_ASSISTANT_DEV_ALLOWED_HOSTS ?? '')
			.split(',')
			.map((name) => name.trim())
			.filter(Boolean)
	];
	return {
		host,
		port,
		strictPort: true,
		// Left out when empty: Vite allows localhost and IP addresses by itself.
		...(allowedHosts.length ? { allowedHosts } : {})
	};
}

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, process.cwd(), '');
	return {
		server: process.env.VITEST ? undefined : devServer(env),
		plugins: [
			tailwindcss(),
			sveltekit({
				compilerOptions: {
					// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
					runes: ({ filename }) =>
						filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
					experimental: { async: true }
				},

				// adapter-node: the server keeps long-lived pi agent sessions in memory.
				adapter: adapter(),
				experimental: { remoteFunctions: true },

				// Every route is an origin the app trusts, so SvelteKit's origin check
				// follows `KEMIRI_ASSISTANT_PUBLIC_URLS` too (AUTH.md).
				csrf: {
					trustedOrigins: parsePublicUrls(env.KEMIRI_ASSISTANT_PUBLIC_URLS).map(
						(route) => new URL(route.url).origin
					)
				}
			}),

			paraglideVitePlugin({
				project: './project.inlang',
				outdir: './src/lib/paraglide',
				emitTsDeclarations: true
			})
		],
		test: {
			expect: { requireAssertions: true },
			projects: [
				{
					extends: './vite.config.ts',
					test: {
						name: 'client',
						browser: {
							enabled: true,
							provider: playwright(),
							instances: [{ browser: 'chromium', headless: true }]
						},
						include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
						exclude: ['src/lib/server/**']
					}
				},

				{
					extends: './vite.config.ts',
					test: {
						name: 'server',
						// Kit generates the dev server module on the first HTTP request. Vitest
						// makes none, so let $app/paths use the one written by svelte-kit sync.
						alias: {
							'<sveltekit:generated>/server.js': resolve('.svelte-kit/generated/build/server.js')
						},
						environment: 'node',
						include: ['src/**/*.{test,spec}.{js,ts}'],
						exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
					}
				}
			]
		}
	};
});
