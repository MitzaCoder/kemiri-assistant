import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// Distribution launch scripts may depend on configuration outside the fence.
export function packagedChromium() {
	if (process.platform !== 'linux') return;
	return ['/usr/lib/chromium/chromium', '/opt/google/chrome/chrome'].find((file) =>
		existsSync(file)
	);
}

/**
 * The system Chromium, or undefined when there is none.
 */
export function findChromium(): string | undefined {
	if (process.env.CHROMIUM) return process.env.CHROMIUM;
	const packaged = packagedChromium();
	if (packaged) return packaged;
	if (process.platform === 'darwin') {
		for (const name of ['Google Chrome', 'Chromium']) {
			const file = `/Applications/${name}.app/Contents/MacOS/${name}`;
			if (existsSync(file)) return file;
		}
	}
	for (const name of ['chromium', 'chromium-browser', 'google-chrome']) {
		try {
			return execFileSync('which', [name], { encoding: 'utf8' }).trim();
		} catch {
			// Not this one.
		}
	}
	return undefined;
}
