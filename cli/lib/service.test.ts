import { describe, expect, test } from 'bun:test';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	LAUNCHD_LABEL,
	SYSTEMD_UNIT_NAME,
	buildDaemonPath,
	installService,
	renderLaunchAgent,
	renderSystemdUnit,
	readServiceStatus,
	uninstallService,
	type ServiceOptions
} from './service';
import { createFakeRunner, createLog, tempDir } from '../testing';

async function exists(path: string): Promise<boolean> {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
}

describe('renderSystemdUnit', () => {
	test('runs scripts/kemiri-assistant serve with the given arguments', () => {
		const unit = renderSystemdUnit({
			root: '/opt/kemiri-assistant',
			kind: 'systemd',
			serveArgs: ['serve', '--tailscale', '--https-port', '8443'],
			runner: createFakeRunner(),
			log: () => {}
		});
		expect(unit).toContain(
			'ExecStart=/opt/kemiri-assistant/scripts/kemiri-assistant serve --tailscale --https-port 8443'
		);
		expect(unit).toContain('WorkingDirectory=/opt/kemiri-assistant/web');
		expect(unit).toContain('WantedBy=default.target');
		expect(unit).toContain('Restart=on-failure');
	});

	test('quotes a path with a space', () => {
		const unit = renderSystemdUnit({
			root: '/home/me/My Kemiri Assistant',
			kind: 'systemd',
			serveArgs: ['serve'],
			runner: createFakeRunner(),
			log: () => {}
		});
		expect(unit).toContain('ExecStart="/home/me/My Kemiri Assistant/scripts/kemiri-assistant" serve');
		expect(unit).toContain('WorkingDirectory="/home/me/My Kemiri Assistant/web"');
	});

	test('keeps the installer PATH, so the unit finds bun and node', () => {
		const unit = renderSystemdUnit({
			root: '/opt/kemiri-assistant',
			kind: 'systemd',
			serveArgs: ['serve'],
			runner: createFakeRunner(),
			log: () => {},
			pathEnv: '/home/me/.bun/bin:/run/current-system/sw/bin:/usr/bin'
		});
		expect(unit).toContain('Environment=PATH=/home/me/.bun/bin:/run/current-system/sw/bin:/usr/bin');
	});
});

describe('renderLaunchAgent', () => {
	test('has the label, arguments, PATH and log file', () => {
		const plist = renderLaunchAgent({
			root: '/Users/me/Kemiri Assistant & co',
			kind: 'launchd',
			serveArgs: ['serve', '--tailscale'],
			runner: createFakeRunner(),
			log: () => {},
			homeDir: '/Users/me',
			pathEnv: buildDaemonPath('/Users/me/.bun/bin/bun')
		});
		expect(plist).toContain(`<string>${LAUNCHD_LABEL}</string>`);
		expect(plist).toContain('<string>/Users/me/Kemiri Assistant &amp; co/scripts/kemiri-assistant</string>');
		expect(plist).toContain('<string>serve</string>');
		expect(plist).toContain('<string>--tailscale</string>');
		expect(plist).toContain('<string>/Users/me/.bun/bin:/opt/homebrew/bin:');
		expect(plist).toContain('/Users/me/Library/Logs/kemiri-assistant.log');
		expect(plist).toContain('<key>RunAtLoad</key>');
		expect(plist).toContain('<key>KeepAlive</key>');
	});

	test('the daemon PATH keeps where the installer found things', () => {
		expect(buildDaemonPath('/nix/store/abc/bin/bun', '/run/current-system/sw/bin:/usr/bin')).toBe(
			'/nix/store/abc/bin:/run/current-system/sw/bin:/usr/bin:/opt/homebrew/bin:/usr/local/bin:/bin:/usr/sbin:/sbin'
		);
	});
});

describe('systemd service', () => {
	test('installs the unit, enables it, starts it and turns lingering on', async () => {
		const dir = await tempDir();
		const unitDir = join(dir, 'units');
		const unitPath = join(unitDir, SYSTEMD_UNIT_NAME);
		const log = createLog();
		let lingerEnabled = false;
		const runner = createFakeRunner({
			run: (command) => {
				if (command[0] === 'loginctl' && command[1] === 'show-user') {
					return { stdout: lingerEnabled ? 'Linger=yes\n' : 'Linger=no\n' };
				}
				if (command[0] === 'loginctl' && command[1] === 'enable-linger') {
					lingerEnabled = true;
				}
				return {};
			}
		});
		const options: ServiceOptions = {
			root: join(dir, 'checkout'),
			kind: 'systemd',
			serveArgs: ['serve', '--tailscale'],
			runner,
			log: log.log,
			homeDir: join(dir, 'home'),
			serviceDir: unitDir,
			user: 'me',
			pathEnv: '/usr/local/bin:/usr/bin:/bin'
		};

		const result = await installService(options);
		expect(result.linger).toBe('enabled');
		expect(await exists(unitPath)).toBe(true);
		expect(await readFile(unitPath, 'utf8')).toContain('serve --tailscale');
		expect(runner.commands()).toEqual([
			'systemctl --user daemon-reload',
			`systemctl --user enable ${SYSTEMD_UNIT_NAME}`,
			`systemctl --user restart ${SYSTEMD_UNIT_NAME}`,
			'loginctl show-user me -p Linger',
			'loginctl enable-linger me'
		]);

		const status = await readServiceStatus({
			...options,
			runner: createFakeRunner({
				exists: (path) => path === unitPath,
				run: (command) => {
					if (command.includes('is-active')) return { stdout: 'active\n' };
					if (command.includes('is-enabled')) return { stdout: 'enabled\n' };
					if (command[0] === 'loginctl') return { stdout: 'Linger=yes\n' };
					return {};
				}
			})
		});
		expect(status).toEqual({
			paths: { kind: 'systemd', dir: unitDir, filePath: unitPath },
			installed: true,
			active: true,
			enabled: true,
			linger: 'yes',
			stale: false
		});
	});

	test('status compares with the command the unit was installed with', async () => {
		const dir = await tempDir();
		const unitDir = join(dir, 'units');
		const unitPath = join(unitDir, SYSTEMD_UNIT_NAME);
		const installed: ServiceOptions = {
			root: join(dir, 'checkout'),
			kind: 'systemd',
			serveArgs: ['serve', '--tailscale', '--https-port', '8443'],
			runner: createFakeRunner(),
			log: () => {},
			serviceDir: unitDir
		};
		await installService(installed);
		const status = await readServiceStatus({
			...installed,
			serveArgs: ['serve'],
			runner: createFakeRunner({ exists: [unitPath] })
		});
		expect(status.installed).toBe(true);
		expect(status.stale).toBe(false);
	});

	test('reports a unit that no longer matches this checkout', async () => {
		const dir = await tempDir();
		const unitDir = join(dir, 'units');
		const unitPath = join(unitDir, SYSTEMD_UNIT_NAME);
		await mkdir(unitDir, { recursive: true });
		await writeFile(unitPath, 'old unit\n');
		const options: ServiceOptions = {
			root: join(dir, 'checkout'),
			kind: 'systemd',
			serveArgs: ['serve'],
			runner: createFakeRunner({ exists: [unitPath] }),
			log: () => {},
			serviceDir: unitDir
		};
		const status = await readServiceStatus(options);
		expect(status.installed).toBe(true);
		expect(status.stale).toBe(true);
	});

	test('uninstalls, disabling and removing the unit', async () => {
		const dir = await tempDir();
		const unitDir = join(dir, 'units');
		const unitPath = join(unitDir, SYSTEMD_UNIT_NAME);
		const runner = createFakeRunner({ exists: [unitPath] });
		const options: ServiceOptions = {
			root: join(dir, 'checkout'),
			kind: 'systemd',
			serveArgs: ['serve'],
			runner,
			log: () => {},
			serviceDir: unitDir
		};
		await installService({ ...options, runner: createFakeRunner() });
		expect(await exists(unitPath)).toBe(true);

		const result = await uninstallService(options);
		expect(result.removed).toBe(true);
		expect(await exists(unitPath)).toBe(false);
		expect(runner.commands()).toEqual([
			`systemctl --user disable --now ${SYSTEMD_UNIT_NAME}`,
			'systemctl --user daemon-reload'
		]);
	});

	test('a status of a missing unit is not installed', async () => {
		const dir = await tempDir();
		const options: ServiceOptions = {
			root: join(dir, 'checkout'),
			kind: 'systemd',
			serveArgs: ['serve'],
			runner: createFakeRunner(),
			log: () => {},
			serviceDir: join(dir, 'units')
		};
		const status = await readServiceStatus(options);
		expect(status.installed).toBe(false);
		expect(status.active).toBe(false);
	});

	test('a failed systemctl explains the journal', async () => {
		const dir = await tempDir();
		const runner = createFakeRunner({
			run: (command) => (command.includes('restart') ? { code: 1, stderr: 'boom' } : {})
		});
		const options: ServiceOptions = {
			root: join(dir, 'checkout'),
			kind: 'systemd',
			serveArgs: ['serve'],
			runner,
			log: () => {},
			serviceDir: join(dir, 'units')
		};
		try {
			await installService(options);
			throw new Error('expected a failure');
		} catch (error) {
			expect(String(error)).toContain('Could not start');
		}
	});
});

describe('launchd service', () => {
	test('writes the plist and loads it', async () => {
		const dir = await tempDir();
		const home = join(dir, 'home');
		const serviceDir = join(dir, 'LaunchAgents');
		const filePath = join(serviceDir, `${LAUNCHD_LABEL}.plist`);
		const runner = createFakeRunner();
		const options: ServiceOptions = {
			root: join(dir, 'checkout'),
			kind: 'launchd',
			serveArgs: ['serve'],
			runner,
			log: () => {},
			homeDir: home,
			serviceDir,
			uid: 501
		};
		const result = await installService(options);
		expect(result.paths.filePath).toBe(filePath);
		expect(await exists(filePath)).toBe(true);
		expect(runner.commands()).toEqual([
			`launchctl bootout gui/501 ${filePath}`,
			`launchctl bootstrap gui/501 ${filePath}`,
			`launchctl enable gui/501/${LAUNCHD_LABEL}`
		]);

		const status = await readServiceStatus({
			...options,
			runner: createFakeRunner({ exists: [filePath] })
		});
		expect(status.installed).toBe(true);
		expect(status.active).toBe(true);

		const removed = await uninstallService({
			...options,
			runner: createFakeRunner({ exists: [filePath] })
		});
		expect(removed.removed).toBe(true);
		expect(await exists(filePath)).toBe(false);
		await rm(dir, { recursive: true, force: true });
	});
});
