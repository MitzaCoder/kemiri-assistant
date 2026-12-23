/**
 * `kemiri-assistant update`: move a git checkout to the newest revision, install, build,
 * and restart the user service when one is installed.
 *
 * The server upgrades SQLite automatically when it starts the new build.
 */
import { join } from 'node:path';
import { CliError } from './errors';
import type { Env } from './env';
import type { Runner } from './run';
import {
	LAUNCHD_LABEL,
	SYSTEMD_UNIT_NAME,
	serviceKindFor,
	servicePaths
} from './service';

export interface UpdateOptions {
	root: string;
	runner: Runner;
	env: Env;
	log: (line: string) => void;
	build: boolean;
	restart: boolean;
	platform?: string;
	homeDir?: string;
	serviceDir?: string;
}

export interface UpdateResult {
	revision?: string;
	changed: boolean;
	restarted: boolean;
}

export async function runUpdate(options: UpdateOptions): Promise<UpdateResult> {
	const git = await options.runner.which('git');
	if (!git) {
		throw new CliError(
			'git is not on PATH',
			'`kemiri-assistant update` updates a git checkout; install git, or download the new release instead.'
		);
	}
	if (!(await options.runner.exists(join(options.root, '.git')))) {
		throw new CliError(
			'This is not a git checkout',
			'`kemiri-assistant update` runs `git pull` in the source tree; download the new release instead.'
		);
	}

	const dirty = await options.runner.run([git, '-C', options.root, 'status', '--porcelain']);
	if (dirty.code === 0 && dirty.stdout.trim().length > 0) {
		options.log('This checkout has local changes; `git pull --ff-only` may refuse.');
	}

	const before = await revision(options, git);
	options.log('Updating the checkout (git pull --ff-only)…');
	const pulled = await options.runner.passthrough([git, '-C', options.root, 'pull', '--ff-only']);
	if (pulled !== 0) {
		throw new CliError(
			'`git pull --ff-only` failed',
			'Commit or move your local changes elsewhere, then run `kemiri-assistant update` again.'
		);
	}
	const after = await revision(options, git);
	const changed = before !== after;

	const bun = await options.runner.which('bun');
	if (!bun) {
		throw new CliError('bun is not on PATH', 'Install Bun from https://bun.sh.');
	}
	const webAppDir = join(options.root, 'web');

	options.log('Installing dependencies (bun install)…');
	const installed = await options.runner.passthrough([bun, 'install'], {
		cwd: webAppDir,
		env: options.env
	});
	if (installed !== 0) {
		throw new CliError('`bun install` failed', 'Run it by hand in web/ to see why.');
	}

	if (options.build) {
		options.log('Building the web app (bun run build)…');
		const built = await options.runner.passthrough([bun, 'run', 'build'], {
			cwd: webAppDir,
			env: options.env
		});
		if (built !== 0) {
			throw new CliError(
				'`bun run build` failed',
				'Check KEMIRI_ASSISTANT_PUBLIC_URLS and BETTER_AUTH_SECRET in web/.env, then run it by hand.'
			);
		}
	}

	const restarted = options.restart ? await restartService(options, bun) : false;
	return { revision: after, changed, restarted };
}

async function revision(options: UpdateOptions, git: string): Promise<string | undefined> {
	const result = await options.runner.run([git, '-C', options.root, 'rev-parse', '--short', 'HEAD']);
	return result.code === 0 ? result.stdout.trim() || undefined : undefined;
}

async function restartService(options: UpdateOptions, bunPath: string): Promise<boolean> {
	const kind = serviceKindFor(options.platform ?? process.platform);
	if (!kind) return false;
	const paths = servicePaths({
		root: options.root,
		kind,
		serveArgs: [],
		runner: options.runner,
		log: options.log,
		homeDir: options.homeDir,
		serviceDir: options.serviceDir
	});
	if (!(await options.runner.exists(paths.filePath))) return false;

	if (kind === 'systemd') {
		const result = await options.runner.run(['systemctl', '--user', 'restart', SYSTEMD_UNIT_NAME]);
		if (result.code !== 0) {
			options.log(`Could not restart the service; run: systemctl --user restart ${SYSTEMD_UNIT_NAME}`);
			return false;
		}
		options.log('Restarted the Kemiri Assistant service.');
		return true;
	}

	const domain = `gui/${process.getuid?.() ?? 501}`;
	const result = await options.runner.run(['launchctl', 'kickstart', '-k', `${domain}/${LAUNCHD_LABEL}`]);
	if (result.code !== 0) {
		options.log(`Could not restart the LaunchAgent; run: launchctl kickstart -k ${domain}/${LAUNCHD_LABEL}`);
		return false;
	}
	options.log('Restarted the Kemiri Assistant LaunchAgent.');
	return true;
}
