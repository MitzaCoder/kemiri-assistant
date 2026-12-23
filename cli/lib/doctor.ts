/**
 * `kemiri-assistant doctor`: what this machine still needs, and what is ready.
 *
 * It only reads: Tailscale is asked for its status and preferences, never
 * changed, and a suggested `tailscale set` is printed, not run. The exit code
 * is 1 only when Kemiri Assistant cannot start at all (no box, no bun, no node); the
 * rest — Tailscale, the tools the skills use, the model servers, the vault —
 * is reported as warnings so a doctor run on a sleeping GPU box is not a
 * failure.
 */
import { packagedChromium } from '../../web/src/lib/server/pi/chromium';
import { probeIsolation, isolationErrors } from '../../web/src/lib/server/pi/tool-fence';
import { access, readFile, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { errorMessage } from './errors';
import { isSecureRoute, type Env } from './env';
import type { Runner } from './run';
import { serviceKindFor } from './service';
import {
	LOOPBACK_HOST,
	describeTailscaleFailure,
	mayServe,
	parseTailscaleStatus,
	readTailscalePrefs
} from './tailscale';
import { firstLine } from './text';

export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface Check {
	name: string;
	status: CheckStatus;
	detail: string;
	hint?: string;
}

export interface DoctorOptions {
	root: string;
	env: Env;
	runner: Runner;
	fetchImpl?: typeof fetch;
	homeDir?: string;
	platform?: string;
	user?: string;
	uid?: number;
	port: number;
	/** The port check binds 127.0.0.1; off while `serve` holds the port. */
	checkPort?: boolean;
}

export interface ProviderProbe {
	name: string;
	url: string;
}

/** Every provider in `agent/models.json` that names a `baseUrl`. */
export function providerProbes(modelsFile: unknown): ProviderProbe[] {
	const providers = (modelsFile as { providers?: unknown } | null)?.providers;
	if (typeof providers !== 'object' || providers === null || Array.isArray(providers)) return [];
	const probes: ProviderProbe[] = [];
	for (const [name, provider] of Object.entries(providers as Record<string, unknown>)) {
		if (typeof provider !== 'object' || provider === null) continue;
		const baseUrl = (provider as { baseUrl?: unknown }).baseUrl;
		if (typeof baseUrl !== 'string' || baseUrl.trim().length === 0) continue;
		probes.push({ name, url: `${baseUrl.trim().replace(/\/+$/, '')}/models` });
	}
	return probes;
}

export function countChecks(checks: Check[]): { ok: number; warn: number; fail: number } {
	return {
		ok: checks.filter((check) => check.status === 'ok').length,
		warn: checks.filter((check) => check.status === 'warn').length,
		fail: checks.filter((check) => check.status === 'fail').length
	};
}

export function formatChecks(checks: Check[]): string[] {
	const width = Math.max(...checks.map((check) => check.name.length), 4);
	const label: Record<CheckStatus, string> = { ok: 'ok  ', warn: 'warn', fail: 'FAIL' };
	const lines = ['Kemiri Assistant doctor'];
	for (const check of checks) {
		lines.push(`  ${label[check.status]}  ${check.name.padEnd(width)}  ${check.detail}`);
		if (check.hint) lines.push(`  ${' '.repeat(6 + width)}  ${check.hint}`);
	}
	const counts = countChecks(checks);
	lines.push(
		`${counts.ok} ok · ${counts.warn} ${counts.warn === 1 ? 'warning' : 'warnings'} · ${counts.fail} ${counts.fail === 1 ? 'failure' : 'failures'}`
	);
	return lines;
}

export async function runDoctor(
	options: DoctorOptions,
	write: (line: string) => void = (line) => console.log(line)
): Promise<number> {
	const checks = await doctorChecks(options);
	for (const line of formatChecks(checks)) write(line);
	return countChecks(checks).fail > 0 ? 1 : 0;
}

export async function doctorChecks(options: DoctorOptions): Promise<Check[]> {
	const checks: Check[] = [];
	const home = options.homeDir ?? homedir();
	const platform = options.platform ?? process.platform;
	const user = options.user ?? process.env.USER ?? 'you';
	const uid = options.uid ?? process.getuid?.() ?? 0;
	const webAppDir = join(options.root, 'web');
	const agentDir = resolve(webAppDir, options.env.KEMIRI_ASSISTANT_AGENT_DIR || '../agent');

	const [boxFile, webAppFile] = await Promise.all([statPath(agentDir), statPath(webAppDir)]);
	checks.push(
		boxFile
			? { name: 'box', status: 'ok', detail: agentDir }
			: {
					name: 'box',
					status: 'fail',
					detail: `${agentDir} is missing`,
					hint: 'The box is the pi agent dir Kemiri Assistant runs in; set KEMIRI_ASSISTANT_AGENT_DIR, or check out the repository whole.'
				}
	);
	checks.push(
		webAppFile
			? { name: 'web app', status: 'ok', detail: webAppDir }
			: {
					name: 'web app',
					status: 'fail',
					detail: `${webAppDir} is missing`,
					hint: 'Run `kemiri-assistant` from a Kemiri Assistant checkout (or set KEMIRI_ASSISTANT_ROOT).'
				}
	);

	const script = join(options.root, 'scripts', 'kemiri-assistant');
	let executable = false;
	try {
		await access(script, constants.X_OK);
		executable = true;
	} catch {
		executable = false;
	}
	checks.push(
		executable
			? { name: 'command', status: 'ok', detail: script }
			: {
					name: 'command',
					status: 'warn',
					detail: `${script} is missing or not executable`,
					hint: 'The service runs it; restore it from the checkout or `chmod +x scripts/kemiri-assistant`.'
				}
	);

	checks.push(
		await commandCheck(
			options,
			'bun',
			['bun', '--version'],
			'fail',
			'Install Bun from https://bun.sh.'
		)
	);
	checks.push(
		await commandCheck(
			options,
			'node',
			['node', '--version'],
			'fail',
			'Node 24 runs the production server; install it from https://nodejs.org.'
		)
	);
	checks.push(
		await commandCheck(
			options,
			'go',
			['go', 'version'],
			'warn',
			'Install Go for web search, the train account and other skills.'
		)
	);
	checks.push(
		await commandCheck(
			options,
			'ffmpeg',
			['ffmpeg', '-version'],
			'warn',
			'Voice messages are converted to what the speech models take with ffmpeg.'
		)
	);
	checks.push(await chromiumCheck(options));
	checks.push(
		await commandCheck(
			options,
			'python',
			['python3', '--version'],
			'warn',
			'Install Python 3 to draw plots.'
		)
	);
	const probe = probeIsolation(
		{
			workspace: '/tmp',
			skills: '',
			notes: '',
			location: '',
			artifacts: '',
			web: webAppDir
		},
		true,
		platform
	);
	checks.push(
		probe.status === 'on'
			? { name: 'tool isolation', status: 'ok', detail: 'Sandbox launched' }
			: {
					name: 'tool isolation',
					status: 'warn',
					detail: probe.detail || probe.status,
					hint:
						probe.status === 'blocked'
							? 'Check user namespaces, Bash, GNU find, awk and Node 24 inside the sandbox. See AppArmor in web/README.md or docs/COMPOSE.md for Docker.'
							: isolationErrors[probe.status]
				}
	);

	checks.push(...(await tailscaleChecks(options, platform, user, uid)));
	checks.push(...(await boxConfigChecks(options, agentDir)));
	checks.push(...(await modelChecks(options, agentDir)));
	checks.push(...(await vaultChecks(options, home, agentDir)));
	checks.push(...(await configChecks(options, webAppDir)));
	if (options.checkPort !== false) checks.push(await portCheck(options.port));

	return checks;
}

async function statPath(path: string): Promise<boolean> {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
}

async function commandCheck(
	options: DoctorOptions,
	name: string,
	command: string[],
	missing: CheckStatus,
	hint: string
): Promise<Check> {
	const path = await options.runner.which(command[0]!);
	if (!path) return { name, status: missing, detail: 'not on PATH', hint };
	try {
		const result = await options.runner.run(command, { timeoutMs: 10_000 });
		return {
			name,
			status: result.code === 0 ? 'ok' : missing,
			detail: firstLine(result.stdout) || firstLine(result.stderr) || path,
			hint: result.code === 0 ? undefined : hint
		};
	} catch (error) {
		return { name, status: missing, detail: errorMessage(error), hint };
	}
}

async function chromiumCheck(options: DoctorOptions): Promise<Check> {
	const configured = options.env.CHROMIUM?.trim() || packagedChromium();
	if (configured) {
		return (await statPath(configured))
			? { name: 'chromium', status: 'ok', detail: configured }
			: {
					name: 'chromium',
					status: 'warn',
					detail: `CHROMIUM points at ${configured}, which is not there`,
					hint: 'Point CHROMIUM at a Chromium binary, or install one named chromium on the PATH.'
				};
	}
	for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'chrome']) {
		const path = await options.runner.which(name);
		if (path) return { name: 'chromium', status: 'ok', detail: path };
	}
	return {
		name: 'chromium',
		status: 'warn',
		detail: 'not on PATH',
		hint: 'Install Chromium or set CHROMIUM for browser skills and previews.'
	};
}

async function tailscaleChecks(
	options: DoctorOptions,
	platform: string,
	user: string,
	uid: number
): Promise<Check[]> {
	const checks: Check[] = [];
	const tailscale = await options.runner.which('tailscale');
	if (!tailscale) {
		return [
			{
				name: 'tailscale',
				status: 'warn',
				detail: 'not installed',
				hint: 'Tailscale gives Kemiri Assistant an HTTPS address on your tailnet; install it from https://tailscale.com/download.'
			}
		];
	}

	let statusResult;
	try {
		statusResult = await options.runner.run(['tailscale', 'status', '--json'], {
			timeoutMs: 10_000
		});
	} catch (error) {
		return [
			{
				name: 'tailscale',
				status: 'warn',
				detail: errorMessage(error),
				hint: 'Run `tailscale status` to see why.'
			}
		];
	}
	if (statusResult.code !== 0) {
		const failure = describeTailscaleFailure(statusResult.stderr);
		return [{ name: 'tailscale', status: 'warn', detail: failure.message, hint: failure.hint }];
	}

	let node;
	try {
		node = parseTailscaleStatus(JSON.parse(statusResult.stdout));
	} catch {
		return [
			{
				name: 'tailscale',
				status: 'warn',
				detail: 'could not read `tailscale status --json`',
				hint: 'Run `tailscale status` to see why.'
			}
		];
	}

	checks.push(
		node.dnsName
			? { name: 'tailscale', status: 'ok', detail: `logged in as ${node.dnsName}` }
			: {
					name: 'tailscale',
					status: 'warn',
					detail: 'no MagicDNS name',
					hint: 'Run `tailscale up` and enable MagicDNS; `serve --tailscale` needs a name to serve on.'
				}
	);
	checks.push(
		node.httpsServeEnabled === true
			? { name: 'tailscale https', status: 'ok', detail: 'HTTPS certificates are enabled' }
			: node.httpsServeEnabled === false
				? {
						name: 'tailscale https',
						status: 'warn',
						detail: 'HTTPS certificates are not enabled',
						hint: 'Enable HTTPS certificates in the Tailscale admin console: https://login.tailscale.com/admin/dns'
					}
				: {
						name: 'tailscale https',
						status: 'warn',
						detail: 'the Tailscale CLI did not report the https capability',
						hint: 'Enable HTTPS certificates in the Tailscale admin console: https://login.tailscale.com/admin/dns'
					}
	);

	const kind = serviceKindFor(platform);
	if (kind === 'launchd') {
		checks.push({
			name: 'tailscale serve',
			status: 'ok',
			detail: 'the macOS Tailscale app runs as you'
		});
	} else {
		const prefs = await readTailscalePrefs(options.runner);
		const allowed = mayServe(prefs, { user, uid });
		checks.push(
			allowed === true
				? { name: 'tailscale serve', status: 'ok', detail: `runnable by ${user}` }
				: allowed === false
					? {
							name: 'tailscale serve',
							status: 'warn',
							detail: `only root may run it${prefs?.operatorUser ? ` (operator: ${prefs.operatorUser})` : ''}`,
							hint: `Run \`sudo tailscale set --operator=${user}\` once, so \`kemiri-assistant serve --tailscale\` works without sudo.`
						}
					: {
							name: 'tailscale serve',
							status: 'warn',
							detail: 'could not read `tailscale debug prefs`',
							hint: `If \`tailscale serve\` needs sudo, run \`sudo tailscale set --operator=${user}\` once.`
						}
		);
	}

	return checks;
}

async function boxConfigChecks(options: DoctorOptions, agentDir: string): Promise<Check[]> {
	const checks: Check[] = [];
	const settingsPath = join(agentDir, 'settings.json');
	const modelsPath = join(agentDir, 'models.json');
	const instructions = join(agentDir, 'AGENTS.md');

	checks.push(
		(await statPath(instructions))
			? { name: 'instructions', status: 'ok', detail: instructions }
			: {
					name: 'instructions',
					status: 'warn',
					detail: `${instructions} is missing`,
					hint: 'The box ships agent/AGENTS.md; without it Kemiri Assistant has no instructions.'
				}
	);
	checks.push(
		(await statPath(settingsPath))
			? { name: 'settings', status: 'ok', detail: settingsPath }
			: {
					name: 'settings',
					status: 'warn',
					detail: `${settingsPath} is missing`,
					hint: 'The app copies agent/settings.example.json into place on first start; list the models the box may use in enabledModels.'
				}
	);

	let modelsExist = false;
	try {
		await stat(modelsPath);
		modelsExist = true;
	} catch {
		// reported below, with the hint
	}
	checks.push(
		modelsExist
			? { name: 'models', status: 'ok', detail: modelsPath }
			: {
					name: 'models',
					status: 'warn',
					detail: `${modelsPath} is missing`,
					hint: 'The app copies agent/models.example.json into place, which declares no provider: add the model servers this machine runs.'
				}
	);
	return checks;
}

async function modelChecks(options: DoctorOptions, agentDir: string): Promise<Check[]> {
	let modelsFile: unknown;
	try {
		modelsFile = JSON.parse(await readFile(join(agentDir, 'models.json'), 'utf8'));
	} catch {
		return [];
	}
	const probes = providerProbes(modelsFile);
	if (probes.length === 0) {
		return [
			{
				name: 'model servers',
				status: 'warn',
				detail: 'no provider with a baseUrl in agent/models.json',
				hint: 'Open Settings → General → Local setup to connect a model.'
			}
		];
	}

	const fetchImpl = options.fetchImpl ?? fetch;
	const checks: Check[] = [];
	for (const probe of probes) {
		try {
			const response = await fetchImpl(probe.url, {
				headers: { accept: 'application/json' },
				signal: AbortSignal.timeout(3000)
			});
			if (!response.ok) {
				checks.push({
					name: `model ${probe.name}`,
					status: 'warn',
					detail: `answered ${response.status} at ${probe.url}`,
					hint: 'Start the model server, or point its baseUrl at the right address.'
				});
				continue;
			}
			let count: number | undefined;
			try {
				const body = (await response.json()) as { data?: unknown };
				count = Array.isArray(body.data) ? body.data.length : undefined;
			} catch {
				// A 200 is enough; the body is only a bonus.
			}
			checks.push({
				name: `model ${probe.name}`,
				status: 'ok',
				detail: `${count === undefined ? 'reachable' : `${count} models`} at ${probe.url}`
			});
		} catch (error) {
			checks.push({
				name: `model ${probe.name}`,
				status: 'warn',
				detail: `not reachable at ${probe.url} (${errorMessage(error)})`,
				hint: 'Start the model server, or point its baseUrl at the right address.'
			});
		}
	}
	return checks;
}

async function vaultChecks(
	options: DoctorOptions,
	home: string,
	agentDir: string
): Promise<Check[]> {
	const saved = await readFile(join(agentDir, 'notes-folder'), 'utf8').catch(() => '');
	const vault = options.env.KEMIRI_ASSISTANT_NOTES?.trim() || saved || join(home, 'Notes');
	let isDirectory = false;
	try {
		isDirectory = (await stat(vault)).isDirectory();
	} catch {
		isDirectory = false;
	}
	if (!isDirectory) {
		return [
			{
				name: 'vault',
				status: 'warn',
				detail: `${vault} is missing`,
				hint: 'Create the Obsidian vault, or set KEMIRI_ASSISTANT_NOTES to where it lives.'
			}
		];
	}
	let writable = true;
	try {
		await access(vault, constants.W_OK);
	} catch {
		writable = false;
	}
	return [
		{
			name: 'vault',
			status: 'ok',
			detail: `${vault}${writable ? '' : ' (read-only)'}`
		}
	];
}

async function configChecks(options: DoctorOptions, webAppDir: string): Promise<Check[]> {
	const checks: Check[] = [];
	const envPath = join(webAppDir, '.env');
	const database = options.env.DATABASE_URL?.trim() || 'local.db';
	const databasePath = database.startsWith('/') ? database : join(webAppDir, database);
	const hasEnvFile = await statPath(envPath);
	checks.push(
		hasEnvFile
			? { name: 'environment', status: 'ok', detail: envPath }
			: {
					name: 'environment',
					status: 'ok',
					detail: 'using defaults and exported settings'
				}
	);

	if (!options.env.BETTER_AUTH_SECRET?.trim() && (await statPath(databasePath + '.secret'))) {
		checks.push({ name: 'auth secret', status: 'ok', detail: 'stored beside the database' });
	} else if (!options.env.BETTER_AUTH_SECRET?.trim()) {
		checks.push({
			name: 'auth secret',
			status: 'warn',
			detail: 'BETTER_AUTH_SECRET is not set',
			hint: 'Serve generates a private signing key beside the database.'
		});
	} else {
		checks.push({
			name: 'auth secret',
			status: 'ok',
			detail:
				options.env.BETTER_AUTH_SECRET.trim().length >= 32
					? 'set'
					: 'set, but shorter than 32 characters'
		});
	}

	const urls = (options.env.KEMIRI_ASSISTANT_PUBLIC_URLS ?? '')
		.split(',')
		.map((url) => url.trim())
		.filter((url) => url.length > 0);
	if (urls.length === 0) {
		checks.push({
			name: 'public routes',
			status: 'ok',
			detail: `http://127.0.0.1:${options.port} (default)`
		});
	} else {
		const insecure = urls.filter((url) => !isSecureRoute(url));
		checks.push({
			name: 'public routes',
			status: insecure.length === 0 ? 'ok' : 'warn',
			detail: urls.join(', '),
			hint:
				insecure.length === 0
					? undefined
					: `${insecure.join(', ')} ${insecure.length === 1 ? 'is' : 'are'} not https; session cookies are always Secure, so put ${insecure.length === 1 ? 'it' : 'them'} behind HTTPS.`
		});
	}

	checks.push(
		(await statPath(databasePath))
			? { name: 'database', status: 'ok', detail: databasePath }
			: {
					name: 'database',
					status: 'warn',
					detail: `${databasePath} is missing`,
					hint: 'Start the server to create the tables.'
				}
	);

	return checks;
}

async function portCheck(port: number): Promise<Check> {
	const free = await new Promise<boolean>((resolve) => {
		const server = createServer();
		server.once('error', () => resolve(false));
		server.once('listening', () => server.close(() => resolve(true)));
		server.listen(port, LOOPBACK_HOST);
	});
	return free
		? { name: `port ${port}`, status: 'ok', detail: `free on ${LOOPBACK_HOST}` }
		: {
				name: `port ${port}`,
				status: 'warn',
				detail: `something already listens on ${LOOPBACK_HOST}:${port}`,
				hint: 'Stop it, pass `kemiri-assistant serve --port <port>`, or ignore this while Kemiri Assistant is already running.'
			};
}
