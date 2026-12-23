import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Machine-local, outside every grant. No synced or queued offline write can turn it off.
const filename = 'allow-host-tools';
const acknowledgement = 'Allow tools to run as the server account.\n';
export function allowsHostTools(dir = process.env.PI_CODING_AGENT_DIR) {
	if (!dir) return false;
	try {
		return readFileSync(path.join(dir, filename), 'utf8') === acknowledgement;
	} catch {
		return false;
	}
}
export function setIsolation(dir: string, enabled: boolean) {
	const file = path.join(dir, filename);
	if (enabled) rmSync(file, { force: true });
	else if (!allowsHostTools(dir)) writeFileSync(file, acknowledgement, { flag: 'wx', mode: 0o600 });
}
