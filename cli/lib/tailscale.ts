/**
 * Tailscale, read-only where it can be: status and prefs for `doctor` and
 * `serve`, and the Serve mapping `serve --tailscale` makes and removes.
 * Nothing here runs `tailscale set`; permissions are reported, not changed.
 */
import { CliError } from './errors';
import type { RunResult, Runner } from './run';

export const LOOPBACK_HOST = '127.0.0.1';
export const DEFAULT_HTTPS_PORT = 443;

export interface TailscaleNode {
	/** The MagicDNS name without its trailing dot, or null when there is none. */
	dnsName: string | null;
	/**
	 * `tailscale serve --https` needs the `https` capability, which the
	 * tailnet grants once HTTPS certificates are enabled. Null when the CLI
	 * reports no capability map (an older Tailscale), so callers still try.
	 */
	httpsServeEnabled: boolean | null;
}

export interface TailscalePrefs {
	/** The user allowed to run `tailscale serve`; empty means only root. */
	operatorUser: string | null;
	wantRunning: boolean | null;
}

export interface ServeMapping {
	host: string;
	httpsPort: number;
	/** The local address proxied at `/`, or null for something else (a file mount). */
	target: string | null;
}

export function parseTailscaleStatus(json: unknown): TailscaleNode {
	const self = (json as { Self?: { DNSName?: unknown; CapMap?: unknown } } | null)?.Self;
	const rawName = typeof self?.DNSName === 'string' ? self.DNSName.trim() : '';
	const dnsName = rawName.length > 0 ? rawName.replace(/\.$/, '') : null;
	const capMap = self?.CapMap;
	const hasCapMap = typeof capMap === 'object' && capMap !== null && !Array.isArray(capMap);
	return {
		dnsName,
		httpsServeEnabled: hasCapMap ? Object.hasOwn(capMap, 'https') : null
	};
}

export function parseTailscalePrefs(json: unknown): TailscalePrefs {
	const prefs = (json ?? {}) as Record<string, unknown>;
	const operatorUser =
		typeof prefs.OperatorUser === 'string' && prefs.OperatorUser.trim().length > 0
			? prefs.OperatorUser.trim()
			: null;
	return {
		operatorUser,
		wantRunning: typeof prefs.WantRunning === 'boolean' ? prefs.WantRunning : null
	};
}

/** `{"Web":{"host:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}` */
export function parseServeStatus(json: unknown): ServeMapping[] {
	const web = (json as { Web?: unknown } | null)?.Web;
	if (typeof web !== 'object' || web === null || Array.isArray(web)) return [];
	const mappings: ServeMapping[] = [];
	for (const [key, entry] of Object.entries(web as Record<string, unknown>)) {
		const match = /^(.*):(\d+)$/.exec(key);
		if (!match) continue;
		const handlers = (entry as { Handlers?: unknown } | null)?.Handlers;
		const root =
			typeof handlers === 'object' && handlers !== null && !Array.isArray(handlers)
				? (handlers as Record<string, { Proxy?: unknown }>)['/']
				: undefined;
		const proxy = typeof root?.Proxy === 'string' ? root.Proxy.replace(/\/+$/, '') : null;
		mappings.push({
			host: match[1]!.replace(/\.$/, '').toLowerCase(),
			httpsPort: Number(match[2]),
			target: proxy
		});
	}
	return mappings;
}

export function httpsUrl(dnsName: string, httpsPort: number): string {
	const host = dnsName.replace(/\.$/, '');
	return httpsPort === DEFAULT_HTTPS_PORT ? `https://${host}` : `https://${host}:${httpsPort}`;
}

/** Whether this user may run `tailscale serve` without sudo. */
export function mayServe(
	prefs: TailscalePrefs | null,
	options: { user: string; uid: number }
): boolean | null {
	if (options.uid === 0) return true;
	if (!prefs) return null;
	if (prefs.operatorUser === null) return false;
	return prefs.operatorUser === options.user;
}

export function describeTailscaleFailure(stderr: string): CliError {
	const text = stderr.toLowerCase();
	if (/not logged in|logged out|needs? login/.test(text)) {
		return new CliError('Tailscale is not logged in', 'Run `tailscale up`, then try again.');
	}
	if (/permission denied|access denied|must be root|operation not permitted/.test(text)) {
		return new CliError(
			'Tailscale refused the command',
			'Let your user run it: `sudo tailscale set --operator=$USER`, or check that tailscaled is running.'
		);
	}
	if (/tailscaled|daemon|not running|failed to connect/.test(text)) {
		return new CliError(
			'Cannot talk to tailscaled',
			'Start Tailscale (on Linux: `sudo systemctl start tailscaled`).'
		);
	}
	return new CliError('`tailscale` failed', 'Run `tailscale status` to see why.');
}

async function runTailscale(runner: Runner, args: string[]): Promise<RunResult> {
	try {
		return await runner.run(['tailscale', ...args], { timeoutMs: 15_000 });
	} catch {
		throw new CliError('Tailscale is not installed', 'Install it from https://tailscale.com/download.');
	}
}

export async function readTailscaleStatus(runner: Runner): Promise<TailscaleNode> {
	const result = await runTailscale(runner, ['status', '--json']);
	if (result.code !== 0) throw describeTailscaleFailure(result.stderr);
	let json: unknown;
	try {
		json = JSON.parse(result.stdout);
	} catch {
		throw new CliError('Could not read `tailscale status --json`', 'Run `tailscale status` to see why.');
	}
	return parseTailscaleStatus(json);
}

export async function readTailscalePrefs(runner: Runner): Promise<TailscalePrefs | null> {
	const result = await runTailscale(runner, ['debug', 'prefs']);
	if (result.code !== 0) return null;
	try {
		return parseTailscalePrefs(JSON.parse(result.stdout));
	} catch {
		return null;
	}
}

/** The Serve mappings, or none when Tailscale cannot be read (an old CLI, say). */
export async function readServeMappings(runner: Runner): Promise<ServeMapping[]> {
	try {
		const result = await runTailscale(runner, ['serve', 'status', '--json']);
		if (result.code !== 0) return [];
		return parseServeStatus(JSON.parse(result.stdout));
	} catch {
		return [];
	}
}

export async function setServe(
	runner: Runner,
	input: { localPort: number; httpsPort: number }
): Promise<void> {
	const target = `http://${LOOPBACK_HOST}:${input.localPort}`;
	const result = await runTailscale(runner, [
		'serve',
		'--bg',
		`--https=${input.httpsPort}`,
		target
	]);
	if (result.code !== 0) {
		throw new CliError(
			`\`tailscale serve\` could not publish HTTPS port ${input.httpsPort}`,
			`Run \`tailscale serve --bg --https=${input.httpsPort} ${target}\` by hand to see why.`
		);
	}
}

/** Remove the mapping for an HTTPS port; a port with no mapping is fine. */
export async function clearServe(runner: Runner, input: { httpsPort: number }): Promise<void> {
	const result = await runTailscale(runner, ['serve', `--https=${input.httpsPort}`, 'off']);
	if (result.code !== 0 && !/handler does not exist|no matching|not found/i.test(result.stderr)) {
		throw new CliError(
			`Could not remove the Tailscale Serve mapping for HTTPS port ${input.httpsPort}`,
			`Remove it with \`tailscale serve --https=${input.httpsPort} off\`.`
		);
	}
}
