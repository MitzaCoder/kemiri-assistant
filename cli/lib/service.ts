/**
 * `kemiri-assistant service`: run the server as a user service, so it comes back after
 * a reboot or a logout.
 *
 * Linux gets a systemd user unit plus lingering, so the unit keeps running
 * while the user is logged out; macOS gets a LaunchAgent for the same job.
 * The unit runs the same `scripts/kemiri-assistant serve …` a terminal would, so the
 * service and a manual start cannot drift apart.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { CliError } from './errors';
import type { Runner } from './run';
import { tailLines } from './text';

export type ServiceKind = 'systemd' | 'launchd';

export const SYSTEMD_UNIT_NAME = 'kemiri-assistant.service';
export const LAUNCHD_LABEL = 'dev.kemiri-assistant.serve';

export interface ServiceOptions {
	root: string;
	kind: ServiceKind;
	/** The arguments the unit passes after `scripts/kemiri-assistant`. */
	serveArgs: string[];
	runner: Runner;
	log: (line: string) => void;
	homeDir?: string;
	/** Overrides the directory the unit or plist is written to. */
	serviceDir?: string;
	user?: string;
	uid?: number;
	/** The PATH a LaunchAgent runs with; launchd starts with a minimal one. */
	pathEnv?: string;
}

export interface ServicePaths {
	kind: ServiceKind;
	dir: string;
	filePath: string;
}

export function serviceKindFor(platform: string): ServiceKind | null {
	if (platform === 'linux') return 'systemd';
	if (platform === 'darwin') return 'launchd';
	return null;
}

export function servicePaths(options: ServiceOptions): ServicePaths {
	const home = options.homeDir ?? homedir();
	if (options.kind === 'systemd') {
		const dir = options.serviceDir ?? join(home, '.config', 'systemd', 'user');
		return { kind: 'systemd', dir, filePath: join(dir, SYSTEMD_UNIT_NAME) };
	}
	const dir = options.serviceDir ?? join(home, 'Library', 'LaunchAgents');
	return { kind: 'launchd', dir, filePath: join(dir, `${LAUNCHD_LABEL}.plist`) };
}

export function serviceUser(options: ServiceOptions): string {
	return options.user ?? userInfo().username;
}

function serviceUid(options: ServiceOptions): number {
	return options.uid ?? process.getuid?.() ?? 501;
}

export function launchAgentLogPath(options: ServiceOptions): string {
	return join(options.homeDir ?? homedir(), 'Library', 'Logs', 'kemiri-assistant.log');
}

/**
 * A PATH for a daemon: the installer's own, where bun, node and the Nix
 * profile live, then the usual places launchd and systemd do not include.
 */
export function buildDaemonPath(bunPath?: string | null, currentPath?: string): string {
	const parts = [
		bunPath ? dirname(bunPath) : '',
		...(currentPath ?? '').split(':'),
		'/opt/homebrew/bin',
		'/usr/local/bin',
		'/usr/bin',
		'/bin',
		'/usr/sbin',
		'/sbin'
	].filter((part) => part.length > 0);
	return [...new Set(parts)].join(':');
}

/** Quote one argument for a systemd `ExecStart=` line. */
export function systemdArg(arg: string): string {
	if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg;
	return `"${arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function renderSystemdUnit(options: ServiceOptions): string {
	const workspace = join(options.root, 'web');
	const execStart = [join(options.root, 'scripts', 'kemiri-assistant'), ...options.serveArgs]
		.map(systemdArg)
		.join(' ');
	return `# Written by \`kemiri-assistant service install\` for the checkout at ${options.root}.
# Re-run it after moving the checkout or changing the command.
[Unit]
Description=Kemiri Assistant
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${systemdArg(workspace)}
ExecStart=${execStart}
Restart=on-failure
RestartSec=5
${
	options.pathEnv ? `# The unit starts without a login shell's PATH; keep bun and node reachable.\nEnvironment=PATH=${options.pathEnv}\n` : ''}# The agent runs shell commands as this user: stop the whole tree together.
KillMode=mixed
TimeoutStopSec=30

[Install]
WantedBy=default.target
`;
}

function xmlEscape(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

export function renderLaunchAgent(options: ServiceOptions): string {
	const args = [join(options.root, 'scripts', 'kemiri-assistant'), ...options.serveArgs];
	const logPath = launchAgentLogPath(options);
	const pathEnv = options.pathEnv ?? buildDaemonPath();
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${LAUNCHD_LABEL}</string>
	<key>ProgramArguments</key>
	<array>
${args.map((arg) => `\t\t<string>${xmlEscape(arg)}</string>`).join('\n')}
	</array>
	<key>WorkingDirectory</key>
	<string>${xmlEscape(join(options.root, 'web'))}</string>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<true/>
	<key>ThrottleInterval</key>
	<integer>10</integer>
	<key>ProcessType</key>
	<string>Background</string>
	<key>EnvironmentVariables</key>
	<dict>
		<key>PATH</key>
		<string>${xmlEscape(pathEnv)}</string>
	</dict>
	<key>StandardOutPath</key>
	<string>${xmlEscape(logPath)}</string>
	<key>StandardErrorPath</key>
	<string>${xmlEscape(logPath)}</string>
</dict>
</plist>
`;
}

export function renderServiceFile(options: ServiceOptions): string {
	return options.kind === 'systemd' ? renderSystemdUnit(options) : renderLaunchAgent(options);
}

/** Split an `ExecStart=` line the way systemd quotes it. */
export function splitSystemdArgs(line: string): string[] {
	const args: string[] = [];
	let current = '';
	let quoted = false;
	for (let index = 0; index < line.length; index++) {
		const character = line[index]!;
		if (quoted) {
			if (character === '\\' && line[index + 1] === '"') {
				current += '"';
				index++;
			} else if (character === '"') {
				quoted = false;
			} else {
				current += character;
			}
		} else if (character === '"') {
			quoted = true;
		} else if (character === ' ') {
			if (current.length > 0) {
				args.push(current);
				current = '';
			}
		} else {
			current += character;
		}
	}
	if (current.length > 0) args.push(current);
	return args;
}

function xmlUnescape(value: string): string {
	return value
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&amp;/g, '&');
}

/**
 * The arguments the installed unit passes after `scripts/kemiri-assistant`, read back
 * from the file so `service status` compares like with like: the command it
 * was installed with, not this invocation's defaults.
 */
export function installedServeArgs(
	options: ServiceOptions,
	content: string
): string[] | undefined {
	if (options.kind === 'systemd') {
		const match = /^ExecStart=(.*)$/m.exec(content);
		if (!match) return undefined;
		const tokens = splitSystemdArgs(match[1]!.trim());
		return tokens.length > 1 ? tokens.slice(1) : undefined;
	}
	const block = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(content);
	if (!block) return undefined;
	const values = [...block[1]!.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((match) =>
		xmlUnescape(match[1]!.trim())
	);
	return values.length > 1 ? values.slice(1) : undefined;
}

async function requireOk(
	options: ServiceOptions,
	command: string[],
	message: string,
	hint?: string
): Promise<void> {
	const result = await options.runner.run(command);
	if (result.code !== 0) {
		throw new CliError(
			message,
			hint
				? hint
				: tailLines(result.stderr || result.stdout, 5) || `\`${command.join(' ')}\` failed.`
		);
	}
}

async function ensureLinger(options: ServiceOptions): Promise<'already' | 'enabled' | 'failed'> {
	const user = serviceUser(options);
	const show = await options.runner.run(['loginctl', 'show-user', user, '-p', 'Linger']);
	if (/\bLinger=yes\b/.test(show.stdout)) return 'already';
	const enable = await options.runner.run(['loginctl', 'enable-linger', user]);
	if (enable.code === 0) return 'enabled';
	options.log(
		`Could not enable lingering for ${user}; the service would stop when you log out. Run: sudo loginctl enable-linger ${user}`
	);
	return 'failed';
}

export interface InstallResult {
	paths: ServicePaths;
	linger?: 'already' | 'enabled' | 'failed';
}

export async function installService(options: ServiceOptions): Promise<InstallResult> {
	const paths = servicePaths(options);
	await mkdir(paths.dir, { recursive: true });
	await writeFile(paths.filePath, renderServiceFile(options));

	if (options.kind === 'launchd') {
		const domain = `gui/${serviceUid(options)}`;
		// Loading an already loaded agent fails; unloading first makes this a restart.
		await options.runner.run(['launchctl', 'bootout', domain, paths.filePath]);
		await requireOk(
			options,
			['launchctl', 'bootstrap', domain, paths.filePath],
			'Could not load the LaunchAgent',
			`Run \`launchctl bootstrap ${domain} ${paths.filePath}\` by hand to see why.`
		);
		await requireOk(
			options,
			['launchctl', 'enable', `${domain}/${LAUNCHD_LABEL}`],
			'Could not enable the LaunchAgent'
		);
		return { paths };
	}

	await requireOk(options, ['systemctl', '--user', 'daemon-reload'], 'systemctl --user daemon-reload failed');
	await requireOk(
		options,
		['systemctl', '--user', 'enable', SYSTEMD_UNIT_NAME],
		`Could not enable ${SYSTEMD_UNIT_NAME}`,
		'Is this a systemd system with a user session? `systemctl --user status` shows it.'
	);
	await requireOk(
		options,
		['systemctl', '--user', 'restart', SYSTEMD_UNIT_NAME],
		`Could not start ${SYSTEMD_UNIT_NAME}`,
		`Check \`systemctl --user status ${SYSTEMD_UNIT_NAME}\` and \`journalctl --user -u ${SYSTEMD_UNIT_NAME}\`.`
	);
	const linger = await ensureLinger(options);
	return { paths, linger };
}

export interface UninstallResult {
	paths: ServicePaths;
	removed: boolean;
}

export async function uninstallService(options: ServiceOptions): Promise<UninstallResult> {
	const paths = servicePaths(options);
	const removed = await options.runner.exists(paths.filePath);

	if (options.kind === 'launchd') {
		await options.runner.run(['launchctl', 'bootout', `gui/${serviceUid(options)}/${LAUNCHD_LABEL}`]);
		if (removed) await rm(paths.filePath, { force: true });
		return { paths, removed };
	}

	await options.runner.run(['systemctl', '--user', 'disable', '--now', SYSTEMD_UNIT_NAME]);
	if (removed) await rm(paths.filePath, { force: true });
	await options.runner.run(['systemctl', '--user', 'daemon-reload']);
	return { paths, removed };
}

export interface ServiceStatus {
	paths: ServicePaths;
	installed: boolean;
	active: boolean;
	enabled: boolean | 'unknown';
	linger: 'yes' | 'no' | 'unknown';
	/** The unit no longer matches what `kemiri-assistant service install` would write. */
	stale: boolean;
}

export async function readServiceStatus(options: ServiceOptions): Promise<ServiceStatus> {
	const paths = servicePaths(options);
	const installed = await options.runner.exists(paths.filePath);
	let stale = false;
	if (installed) {
		const content = await readFile(paths.filePath, 'utf8');
		const serveArgs = installedServeArgs(options, content) ?? options.serveArgs;
		stale = content !== renderServiceFile({ ...options, serveArgs });
	}

	if (options.kind === 'launchd') {
		const printed = await options.runner.run([
			'launchctl',
			'print',
			`gui/${serviceUid(options)}/${LAUNCHD_LABEL}`
		]);
		return {
			paths,
			installed,
			active: installed && printed.code === 0,
			enabled: 'unknown',
			linger: 'unknown',
			stale
		};
	}

	const activeResult = await options.runner.run(['systemctl', '--user', 'is-active', SYSTEMD_UNIT_NAME]);
	const enabledResult = await options.runner.run([
		'systemctl',
		'--user',
		'is-enabled',
		SYSTEMD_UNIT_NAME
	]);
	const enabledText = enabledResult.stdout.trim();
	const lingerResult = await options.runner.run([
		'loginctl',
		'show-user',
		serviceUser(options),
		'-p',
		'Linger'
	]);
	return {
		paths,
		installed,
		active: activeResult.stdout.trim() === 'active',
		enabled: ['enabled', 'enabled-runtime', 'static', 'alias'].includes(enabledText)
			? true
			: ['disabled', 'masked'].includes(enabledText)
				? false
				: 'unknown',
		linger: /\bLinger=yes\b/.test(lingerResult.stdout)
			? 'yes'
			: /\bLinger=no\b/.test(lingerResult.stdout)
				? 'no'
				: 'unknown',
		stale
	};
}
