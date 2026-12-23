/**
 * `kemiri-assistant serve`: the production server on loopback only, and, with
 * `--tailscale`, the HTTPS route Tailscale Serve makes to it.
 *
 * The order matters. The server must be up and answering its own
 * `/.well-known/kemiri-assistant` before the route is made, and the route is only
 * trusted once it answers with the same server id; a route that fronts
 * something else is removed, not used. On stop the mapping goes too, so
 * nothing keeps serving a dead port.
 */
import { join } from 'node:path';
import { KEMIRI_ASSISTANT_DESCRIPTION_PATH, type ProbeResult } from './description';
import { addUrl, isSecureRoute, splitUrls, type Env } from './env';
import { CliError, errorMessage } from './errors';
import type { Runner } from './run';
import { tailLines } from './text';
import {
	LOOPBACK_HOST,
	clearServe,
	httpsUrl,
	readServeMappings,
	readTailscaleStatus,
	setServe,
	type TailscaleNode
} from './tailscale';

export interface ServerProcess {
	pid: number;
	exited: Promise<number>;
	kill(signal?: 'SIGINT' | 'SIGTERM' | 'SIGKILL'): void;
}

export interface ServeOptions {
	root: string;
	tailscale: boolean;
	port: number;
	httpsPort: number;
	/** Replace a mapping on the HTTPS port that fronts something else. */
	force: boolean;
	/** Build the web app even when a build is present. */
	build: boolean;
}

export interface ServeDeps {
	runner: Runner;
	/** `web/.env` under the process environment. */
	env: Env;
	log: (line: string) => void;
	probe: (baseUrl: string, host?: string) => Promise<ProbeResult>;
	startServer: (command: string[], options: { cwd: string; env: Env }) => ServerProcess;
	sleep?: (ms: number) => Promise<void>;
	/** How long the server gets to answer on loopback. */
	readinessTimeoutMs?: number;
	/** How long the Tailscale route gets to answer after it was made. */
	publishTimeoutMs?: number;
}

export interface ServeHandle {
	loopbackUrl: string;
	publicUrl?: string;
	/** The server's exit code, once it has stopped and the route is removed. */
	done: Promise<number>;
	/** Ask the server to stop; `done` resolves after it has. */
	stop(): Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Bun's child process, with the terminal attached so its log stays visible. */
export function spawnServerProcess(
	command: string[],
	options: { cwd: string; env: Env }
): ServerProcess {
	const child = Bun.spawn(command, {
		cwd: options.cwd,
		env: options.env,
		stdin: 'ignore',
		stdout: 'inherit',
		stderr: 'inherit'
	});
	return {
		pid: child.pid,
		exited: child.exited.then((code) => code ?? 0),
		kill: (signal) => child.kill(signal)
	};
}

export async function startServe(options: ServeOptions, deps: ServeDeps): Promise<ServeHandle> {
	const sleep = deps.sleep ?? defaultSleep;
	const webAppDir = join(options.root, 'web');
	const env: Env = {
		...deps.env,
		NODE_ENV: 'production',
		HOST: LOOPBACK_HOST,
		PORT: String(options.port)
	};
	const loopbackUrl = `http://${LOOPBACK_HOST}:${options.port}`;

	let node: TailscaleNode | undefined;
	let publicUrl: string | undefined;
	if (options.tailscale) {
		node = await readTailscaleStatus(deps.runner);
		if (node.httpsServeEnabled === false) {
			throw new CliError(
				'Tailscale Serve cannot get an HTTPS certificate yet',
				'Enable HTTPS certificates in the Tailscale admin console (DNS page): https://login.tailscale.com/admin/dns'
			);
		}
		if (!node.dnsName || !node.dnsName.includes('.')) {
			throw new CliError(
				'This machine has no MagicDNS name',
				'Run `tailscale up` and enable MagicDNS, so the tailnet has a name to serve on.'
			);
		}
		publicUrl = httpsUrl(node.dnsName, options.httpsPort);
		env.KEMIRI_ASSISTANT_PUBLIC_URLS = addUrl(env.KEMIRI_ASSISTANT_PUBLIC_URLS, publicUrl);
	}
	const publicUrls = splitUrls(env.KEMIRI_ASSISTANT_PUBLIC_URLS);
	if (publicUrls.length === 0) {
		throw new CliError(
			'KEMIRI_ASSISTANT_PUBLIC_URLS is not set',
			'Set KEMIRI_ASSISTANT_PUBLIC_URLS in web/.env to every URL devices reach Kemiri Assistant at (see .env.example), or run `kemiri-assistant serve --tailscale` to use the tailnet.'
		);
	}
	if (!env.BETTER_AUTH_SECRET?.trim()) {
		throw new CliError(
			'BETTER_AUTH_SECRET is not set',
			'Generate one with `openssl rand -base64 32` and put it in web/.env; keeping it makes sessions survive restarts.'
		);
	}
	for (const url of publicUrls) {
		if (!isSecureRoute(url)) {
			deps.log(
				`Note: ${url} is not https; session cookies are always Secure, so a browser will not keep a session there. Put it behind HTTPS.`
			);
		}
	}
	// Attachments (images, voice) are larger than adapter-node's 512K default.
	env.BODY_SIZE_LIMIT ??= '25M';

	const buildScript = join(webAppDir, 'build', 'handler.js');
	if (!(await deps.runner.exists(join(webAppDir, 'node_modules')))) {
		deps.log('Installing dependencies (bun install)…');
		const installed = await deps.runner.run(['bun', 'install'], { cwd: webAppDir, env: { ...env, NODE_ENV: 'development' } });
		if (installed.code !== 0) {
			throw new CliError(
				'`bun install` failed',
				tailLines(installed.stderr || installed.stdout, 15) || 'Run it by hand in web/.'
			);
		}
	}
	if (options.build || !(await deps.runner.exists(buildScript))) {
		deps.log('Building the web app (bun run build)…');
		const result = await deps.runner.run(['bun', 'run', 'build'], { cwd: webAppDir, env });
		if (result.code !== 0) {
			throw new CliError(
				'`bun run build` failed',
				tailLines(result.stderr || result.stdout, 15) || 'Run it by hand in web/.'
			);
		}
	}
	if (!(await deps.runner.exists(buildScript))) {
		throw new CliError(
			'The web app has no production build',
			'Run `bun run build` in web/, then try again.'
		);
	}

	const nodePath = await deps.runner.which('node');
	if (!nodePath) {
		throw new CliError(
			'Node is not on PATH',
			'Node 24 runs the production server; install it from https://nodejs.org.'
		);
	}
	const serverCommand = [nodePath, 'server.mjs'];

	deps.log(`Starting the server on ${loopbackUrl}…`);
	const server = deps.startServer(serverCommand, { cwd: webAppDir, env });
	let alive = true;
	void server.exited.then(() => {
		alive = false;
	});

	// Readiness still connects directly even for a proxy-only installation.
	const ready = await waitForProbe(loopbackUrl, {
		probe: (url) => deps.probe(url, new URL(publicUrls[0]).host),
		timeoutMs: deps.readinessTimeoutMs ?? 30_000,
		sleep,
		isAlive: () => alive
	});
	if (!ready.ok) {
		const diedEarly = !alive;
		server.kill('SIGTERM');
		await settled(server, sleep);
		if (diedEarly) {
			throw new CliError(
				'The server exited before it answered',
				'Its log above says why; a port already in use, a missing database or a route missing from KEMIRI_ASSISTANT_PUBLIC_URLS are the usual reasons.'
			);
		}
		throw new CliError(
			`The server did not answer ${KEMIRI_ASSISTANT_DESCRIPTION_PATH} at ${loopbackUrl}`,
			`${ready.problem ?? 'no answer'}. A build that predates pairing has no description; run \`kemiri-assistant update\`.`
		);
	}

	let mappingMade = false;
	const target = `http://${LOOPBACK_HOST}:${options.port}`;

	const removeMapping = async (): Promise<void> => {
		if (!mappingMade) return;
		mappingMade = false;
		// Only remove a mapping that still points here: someone may have
		// repointed the port in between, and that route is not ours to take.
		const mappings = await readServeMappings(deps.runner);
		const still = mappings.find(
			(mapping) =>
				mapping.httpsPort === options.httpsPort &&
				mapping.host === node?.dnsName?.toLowerCase() &&
				mapping.target === target
		);
		if (!still) return;
		try {
			await clearServe(deps.runner, { httpsPort: options.httpsPort });
			deps.log(`Removed the Tailscale Serve mapping for HTTPS port ${options.httpsPort}.`);
		} catch (error) {
			deps.log(
				`Could not remove the Tailscale Serve mapping for HTTPS port ${options.httpsPort}: ${errorMessage(error)}`
			);
			deps.log(`Remove it with: tailscale serve --https=${options.httpsPort} off`);
		}
	};

	if (publicUrl && node) {
		await clearForeignMapping(options, node, publicUrl, deps);
		deps.log(`Publishing ${publicUrl} with Tailscale Serve (HTTPS port ${options.httpsPort})…`);
		await setServe(deps.runner, { localPort: options.port, httpsPort: options.httpsPort });
		mappingMade = true;

		const published = await waitForProbe(publicUrl, {
			probe: deps.probe,
			timeoutMs: deps.publishTimeoutMs ?? 20_000,
			sleep,
			isAlive: () => alive
		});
		const sameServer = published.ok && published.description?.id === ready.description?.id;
		if (!sameServer) {
			await removeMapping();
			server.kill('SIGTERM');
			await settled(server, sleep);
			throw new CliError(
				published.ok
					? `${publicUrl} answers as another Kemiri Assistant server`
					: `${publicUrl} did not answer ${KEMIRI_ASSISTANT_DESCRIPTION_PATH}`,
				`${published.problem ?? 'The route does not reach this server'}. Pass --https-port <port> if another service holds ${options.httpsPort}, or --force to take the route over.`
			);
		}
	}

	let stopPromise: Promise<void> | null = null;
	let stopRequested = false;
	const stop = (): Promise<void> => {
		if (stopPromise) return stopPromise;
		if (!alive) {
			stopPromise = Promise.resolve();
			return stopPromise;
		}
		stopRequested = true;
		stopPromise = (async () => {
			server.kill('SIGTERM');
			const force = setTimeout(() => {
				if (alive) server.kill('SIGKILL');
			}, 10_000);
			try {
				await server.exited;
			} finally {
				clearTimeout(force);
			}
		})();
		return stopPromise;
	};

	const done = server.exited.then(async (code) => {
		await removeMapping();
		// A stop we asked for is a clean exit, even though the server died of
		// the signal we sent it: a service that stopped is not a failed unit.
		return stopRequested ? 0 : code;
	});

	deps.log(`Kemiri Assistant is serving on ${loopbackUrl} (loopback only).`);
	if (publicUrl) {
		deps.log(`Reachable on the tailnet at ${publicUrl}.`);
		deps.log('Pair a device with `kemiri-assistant pair`, or add one in Settings → Add a device.');
	} else {
		deps.log(`Reachable at ${publicUrls.join(', ')}.`);
	}

	return { loopbackUrl, publicUrl, done, stop };
}

/** Refuse to take over an HTTPS port that fronts something else, unless --force. */
async function clearForeignMapping(
	options: ServeOptions,
	node: TailscaleNode,
	publicUrl: string,
	deps: ServeDeps
): Promise<void> {
	const target = `http://${LOOPBACK_HOST}:${options.port}`;
	const mappings = await readServeMappings(deps.runner);
	const existing = mappings.find(
		(mapping) =>
			mapping.httpsPort === options.httpsPort &&
			mapping.host === node.dnsName!.toLowerCase()
	);
	if (!existing || existing.target === target) return;
	if (options.force) {
		deps.log(
			`Replacing the Tailscale Serve mapping on HTTPS port ${options.httpsPort} (was ${existing.target ?? 'not a proxy'}).`
		);
		await clearServe(deps.runner, { httpsPort: options.httpsPort });
		return;
	}
	const other = await deps.probe(publicUrl);
	if (other.ok) {
		throw new CliError(
			`HTTPS port ${options.httpsPort} on the tailnet already serves another Kemiri Assistant (${other.description?.name ?? 'unnamed'}, id ${other.description?.id})`,
			`Pass --https-port <port> to publish this server on another HTTPS port, or --force to take this one over.`
		);
	}
	throw new CliError(
		`Tailscale Serve already maps HTTPS port ${options.httpsPort} to ${existing.target ?? 'something else'}`,
		`Pass --https-port <port> for another HTTPS port, or --force to replace that mapping.`
	);
}

/** Give a killed server a few seconds to go, so no child is left behind. */
async function settled(server: ServerProcess, sleep: (ms: number) => Promise<void>): Promise<void> {
	await Promise.race([server.exited, sleep(3000)]);
}

async function waitForProbe(
	baseUrl: string,
	options: {
		probe: (baseUrl: string) => Promise<ProbeResult>;
		timeoutMs: number;
		sleep: (ms: number) => Promise<void>;
		isAlive: () => boolean;
	}
): Promise<ProbeResult> {
	const deadline = Date.now() + options.timeoutMs;
	let last: ProbeResult = { ok: false, problem: 'not tried' };
	for (;;) {
		if (!options.isAlive()) {
			return { ok: false, problem: 'the process exited before it answered' };
		}
		last = await options.probe(baseUrl);
		if (last.ok || Date.now() >= deadline) return last;
		await options.sleep(250);
	}
}

/** The default server port, as `kemiri-assistant serve` and the README use it. */
export const DEFAULT_SERVER_PORT = 3000;
