#!/usr/bin/env bun
/**
 * kemiri-assistant — what runs Kemiri Assistant on this machine.
 *
 * `scripts/kemiri-assistant` dispatches here for the subcommands below and stays pi in
 * a terminal on the box otherwise (or with `kemiri-assistant pi`). See README.md.
 */
import { dirname, join } from 'node:path';
import { enabled, flagNumber, parseArgs } from './lib/args';
import { probeDescription } from './lib/description';
import { runDoctor } from './lib/doctor';
import { composeEnv, envNumber, readDotenvFile, type Env } from './lib/env';
import { CliError, errorMessage } from './lib/errors';
import { realRunner, type Runner } from './lib/run';
import { DEFAULT_SERVER_PORT, startServe, spawnServerProcess } from './lib/serve';
import {
	buildDaemonPath,
	installService,
	launchAgentLogPath,
	readServiceStatus,
	serviceKindFor,
	uninstallService,
	type ServiceOptions
} from './lib/service';
import { DEFAULT_HTTPS_PORT } from './lib/tailscale';
import { prepareServer } from './lib/bootstrap';
import { runUpdate } from './lib/update';

const USAGE = `kemiri-assistant — the Kemiri Assistant server on this machine

  kemiri-assistant serve [--tailscale] [--port <n>] [--https-port <n>] [--force] [--build]
  kemiri-assistant pair [pair options…]
  kemiri-assistant service install [--tailscale] [--https-port <n>]
  kemiri-assistant service uninstall
  kemiri-assistant service status
  kemiri-assistant update [--no-build] [--no-restart]
  kemiri-assistant doctor
  kemiri-assistant pi [pi options…]     pi in a terminal, on the box

  serve     runs the production server on 127.0.0.1 only. With --tailscale it
            publishes that port on the tailnet over HTTPS with Tailscale Serve,
            probes /.well-known/kemiri-assistant before trusting the route, and removes
            the mapping on stop. The HTTPS port is 8443; when another service
            (a proxy, say) holds it, pass --https-port.
  pair      mints a one-time pairing link for a new device (wraps
            \`bun run pair\` in web/).
  service   runs serve as a systemd user unit with lingering (Linux) or a
            LaunchAgent (macOS), so it comes back after a reboot.
  update    git pull, bun install and bun run build for this checkout, then
            restarts the service when one is installed.
  doctor    says what is ready and what is missing: Tailscale, HTTPS
            certificates, permission to run serve, bun, Go, ffmpeg, Chromium,
            the box's model servers and the notes vault.

Docs: README.md, docs/AUTH.md, docs/COMMAND.md
`;

const SERVE_USAGE = `Usage: kemiri-assistant serve [--tailscale] [--port <n>] [--https-port <n>] [--force] [--build]

  --tailscale       publish the server on the tailnet over HTTPS with
                    Tailscale Serve, and add that URL to KEMIRI_ASSISTANT_PUBLIC_URLS
  --port <n>        the loopback port the server listens on (default 3000,
                    or PORT)
  --https-port <n>  the HTTPS port Tailscale Serve uses (default 8443, or
                    KEMIRI_ASSISTANT_HTTPS_PORT); pass another when 8443 is taken
  --force           replace a Tailscale Serve mapping that fronts something
                    else
  --build           rebuild the web app before starting it

  Defaults to loopback and a private signing key beside the database.
  Override settings in the environment or web/.env.
`;

const SERVICE_USAGE = `Usage: kemiri-assistant service install [--tailscale] [--https-port <n>]
       kemiri-assistant service uninstall
       kemiri-assistant service status

  install    writes the user unit (systemd on Linux, a LaunchAgent on macOS),
             enables it, starts it and enables lingering
  uninstall  stops it and removes the unit; lingering is left as it was
  status     whether the unit exists, runs, and matches this checkout
`;

const UPDATE_USAGE = `Usage: kemiri-assistant update [--no-build] [--no-restart]

  git pull --ff-only, bun install and bun run build for this checkout, then
  restarts the installed Kemiri Assistant service. The server backs up and migrates an
  existing database on startup when its schema needs upgrading.
`;

export interface MainDeps {
	root?: string;
	runner?: Runner;
	env?: Env;
	log?: (line: string) => void;
	/** Where problems go; defaults to stderr. */
	error?: (line: string) => void;
	platform?: string;
	homeDir?: string;
	/** Overrides where the service unit or plist goes (tests, unusual setups). */
	serviceDir?: string;
}

export async function main(argv: string[], deps: MainDeps = {}): Promise<number> {
	const runner = deps.runner ?? realRunner;
	const root = deps.root ?? resolveRoot();
	const log = deps.log ?? ((line: string) => console.log(line));
	const error = deps.error ?? ((line: string) => console.error(line));
	const [command, ...rest] = argv;

	try {
		switch (command) {
			case undefined:
			case 'help':
			case '--help':
			case '-h':
				log(USAGE);
				return 0;
			case 'serve':
				return await serveCommand(rest, { root, runner, log, deps });
			case 'pair':
				return await pairCommand(rest, { root, runner, log, deps });
			case 'service':
				return await serviceCommand(rest, { root, runner, log, deps });
			case 'update':
				return await updateCommand(rest, { root, runner, log, deps });
			case 'doctor':
				return await doctorCommand(rest, { root, runner, log, deps });
			default:
				throw new CliError(`Unknown command \`${command}\``, 'Run `kemiri-assistant --help`.');
		}
	} catch (caught) {
		error(`kemiri-assistant: ${errorMessage(caught)}`);
		if (caught instanceof CliError && caught.hint) {
			for (const line of caught.hint.split('\n')) error(`  ${line}`);
		}
		return 1;
	}
}

function resolveRoot(): string {
	const fromEnv = process.env.KEMIRI_ASSISTANT_ROOT?.trim();
	if (fromEnv) return fromEnv;
	// cli/kemiri-assistant.ts sits in the checkout.
	return dirname(import.meta.dir);
}

async function projectEnv(root: string, deps: MainDeps): Promise<Env> {
	if (deps.env) return deps.env;
	const fileEnv = await readDotenvFile(join(root, 'web', '.env'));
	return composeEnv(fileEnv, process.env);
}

interface CommandContext {
	root: string;
	runner: Runner;
	log: (line: string) => void;
	deps: MainDeps;
}

async function serveCommand(argv: string[], context: CommandContext): Promise<number> {
	const { flags } = parseArgs(argv, {
		boolean: ['tailscale', 'force', 'build', 'help'],
		value: ['port', 'https-port']
	});
	if (enabled(flags, 'help')) {
		context.log(SERVE_USAGE);
		return 0;
	}
	const env = await projectEnv(context.root, context.deps);
	const port = flagNumber(flags, 'port') ?? envNumber(env, 'PORT') ?? DEFAULT_SERVER_PORT;
	prepareServer(context.root, env, port, enabled(flags, 'tailscale'));
	const httpsPort =
		flagNumber(flags, 'https-port') ??
		envNumber(env, 'KEMIRI_ASSISTANT_HTTPS_PORT') ??
		DEFAULT_HTTPS_PORT;

	const handle = await startServe(
		{
			root: context.root,
			tailscale: enabled(flags, 'tailscale'),
			port,
			httpsPort,
			force: enabled(flags, 'force'),
			build: enabled(flags, 'build')
		},
		{
			runner: context.runner,
			env,
			log: context.log,
			probe: (baseUrl, host) => probeDescription(baseUrl, { host }),
			startServer: spawnServerProcess
		}
	);

	const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
	const onSignal = () => {
		void handle.stop();
	};
	for (const signal of signals) process.on(signal, onSignal);
	try {
		return await handle.done;
	} finally {
		for (const signal of signals) process.off(signal, onSignal);
	}
}

async function pairCommand(argv: string[], context: CommandContext): Promise<number> {
	const env = await projectEnv(context.root, context.deps);
	prepareServer(context.root, env, envNumber(env, 'PORT') ?? DEFAULT_SERVER_PORT);
	const bun = await context.runner.which('bun');
	if (!bun) {
		throw new CliError('bun is not on PATH', 'Install Bun from https://bun.sh, then try again.');
	}
	// Everything after `pair` belongs to the pair script, --help included.
	return context.runner.passthrough([bun, 'run', 'pair', ...argv], {
		cwd: join(context.root, 'web'),
		env
	});
}

async function serviceCommand(argv: string[], context: CommandContext): Promise<number> {
	const [subcommand, ...rest] = argv;
	if (!subcommand || subcommand === 'help' || subcommand === '--help' || subcommand === '-h') {
		context.log(SERVICE_USAGE);
		return subcommand ? 0 : 1;
	}
	const kind = serviceKindFor(context.deps.platform ?? process.platform);
	if (!kind) {
		throw new CliError(
			'`kemiri-assistant service` supports Linux (systemd) and macOS (launchd)',
			'On other systems, run `kemiri-assistant serve` under your own supervisor.'
		);
	}

	const { flags } = parseArgs(rest, {
		boolean: ['tailscale', 'help'],
		value: ['https-port']
	});
	if (enabled(flags, 'help')) {
		context.log(SERVICE_USAGE);
		return 0;
	}
	const httpsPort = flagNumber(flags, 'https-port');
	const serveArgs = ['serve'];
	if (enabled(flags, 'tailscale')) serveArgs.push('--tailscale');
	if (httpsPort !== undefined) serveArgs.push('--https-port', String(httpsPort));

	const bun = await context.runner.which('bun');
	const options: ServiceOptions = {
		root: context.root,
		kind,
		serveArgs,
		runner: context.runner,
		log: context.log,
		homeDir: context.deps.homeDir,
		serviceDir: context.deps.serviceDir ?? (process.env.KEMIRI_ASSISTANT_SERVICE_DIR?.trim() || undefined),
		pathEnv: buildDaemonPath(bun, process.env.PATH)
	};
	switch (subcommand) {
		case 'install': {
			const result = await installService(options);
			context.log(`Wrote ${kind === 'systemd' ? 'the user unit' : 'the LaunchAgent'} at ${result.paths.filePath}.`);
			if (result.linger === 'enabled' || result.linger === 'already') {
				context.log(`Lingering is ${result.linger === 'enabled' ? 'now ' : ''}enabled: the service keeps running while you are logged out.`);
			}
			if (kind === 'systemd') {
				context.log('Logs: journalctl --user -u kemiri-assistant.service -f');
			} else {
				context.log(`Logs: ${launchAgentLogPath(options)}`);
			}
			context.log('Pair a device with `kemiri-assistant pair` once the server is up.');
			return 0;
		}
		case 'uninstall': {
			const result = await uninstallService(options);
			context.log(
				result.removed
					? `Removed ${result.paths.filePath} and stopped the service.`
					: 'The service was not installed; nothing to remove.'
			);
			if (kind === 'systemd') {
				context.log('Lingering was left as it was; other user services may rely on it.');
			}
			return 0;
		}
		case 'status': {
			const status = await readServiceStatus(options);
			const label = kind === 'systemd' ? 'systemd user unit' : 'macOS LaunchAgent';
			context.log(`Kemiri Assistant service (${label})`);
			context.log(`  Unit: ${status.paths.filePath}`);
			if (!status.installed) {
				context.log('  Status: not installed');
				context.log('  Next: `kemiri-assistant service install`');
				return 0;
			}
			context.log(
				`  Status: installed · ${status.active ? 'active' : 'not running'}${
					status.enabled === true
						? ' · enabled'
						: status.enabled === false
							? ' · disabled'
							: ''
				}`
			);
			if (status.linger !== 'unknown') {
				context.log(
					`  Linger: ${status.linger === 'yes' ? 'enabled (runs while you are logged out)' : 'disabled (stops at logout)'}`
				);
			}
			if (status.stale) {
				context.log('  Stale: run `kemiri-assistant service install` to rewrite it for this checkout.');
			}
			return 0;
		}
		default:
			throw new CliError(`Unknown service command \`${subcommand}\``, 'Run `kemiri-assistant service --help`.');
	}
}

async function updateCommand(argv: string[], context: CommandContext): Promise<number> {
	const { flags } = parseArgs(argv, {
		boolean: ['no-build', 'no-restart', 'help']
	});
	if (enabled(flags, 'help')) {
		context.log(UPDATE_USAGE);
		return 0;
	}
	const env = await projectEnv(context.root, context.deps);
	prepareServer(context.root, env, envNumber(env, 'PORT') ?? DEFAULT_SERVER_PORT);
	const result = await runUpdate({
		root: context.root,
		runner: context.runner,
		env,
		log: context.log,
		build: !enabled(flags, 'no-build'),
		restart: !enabled(flags, 'no-restart'),
		platform: context.deps.platform,
		homeDir: context.deps.homeDir,
		serviceDir: context.deps.serviceDir ?? (process.env.KEMIRI_ASSISTANT_SERVICE_DIR?.trim() || undefined)
	});
	context.log(
		result.changed
			? `Updated to ${result.revision ?? 'the newest revision'}.`
			: `Already at ${result.revision ?? 'the newest revision'}.`
	);
	if (!result.restarted) {
		context.log('The server is not running as a service here; restart it (or `kemiri-assistant serve`) to pick up the new build.');
	}

	return 0;
}

async function doctorCommand(argv: string[], context: CommandContext): Promise<number> {
	const { flags } = parseArgs(argv, {
		boolean: ['help'],
		value: ['port']
	});
	if (enabled(flags, 'help')) {
		context.log('Usage: kemiri-assistant doctor [--port <n>]\n\nReports what is ready and what is missing; changes nothing.');
		return 0;
	}
	const env = await projectEnv(context.root, context.deps);
	const port = flagNumber(flags, 'port') ?? envNumber(env, 'PORT') ?? DEFAULT_SERVER_PORT;
	return runDoctor(
		{
			root: context.root,
			env,
			runner: context.runner,
			homeDir: context.deps.homeDir,
			platform: context.deps.platform,
			port
		},
		context.log
	);
}

if (import.meta.main) {
	process.exit(await main(Bun.argv.slice(2)));
}
