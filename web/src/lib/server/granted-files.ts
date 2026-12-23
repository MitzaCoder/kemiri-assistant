import { homedir } from 'node:os';
import { allowsHostTools } from './pi/isolation-setting';
import {
	closeSync,
	constants,
	fstatSync,
	readdirSync,
	lstatSync,
	type BigIntStats,
	mkdirSync,
	openSync,
	readFileSync,
	rmSync,
	writeFileSync,
	ftruncateSync
} from 'node:fs';
import path from 'node:path';

// Server consumers of an agent-writable tree must not reopen an absolute path
// after checking it. Pin each directory while opening its child (Linux openat
// via procfs). Reject links at every step, not just at the leaf. The caller
// supplies an absolute path built from a trusted root and validated components.
export function withDirectory<T>(dir: string, fn: (parent: string) => T, create = false): T {
	if (process.platform !== 'linux' && allowsHostTools()) {
		if (create) mkdirSync(dir, { recursive: true });
		return fn(dir);
	}
	if (process.platform !== 'linux') throw Error('Isolated file access needs Linux.');
	if (!path.isAbsolute(dir)) throw Error('Expected an absolute path.');
	const flags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
	let fd = openSync('/', flags);
	try {
		for (const name of path.resolve(dir).split('/').filter(Boolean)) {
			const child = `/proc/self/fd/${fd}/${name}`;
			if (create) {
				try {
					mkdirSync(child);
				} catch (err) {
					if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
				}
			}
			const next = openSync(child, flags);
			closeSync(fd);
			fd = next;
		}
		return fn(`/proc/self/fd/${fd}`);
	} finally {
		closeSync(fd);
	}
}
// A second name in the grant is harmless. Only pay for the census when
// opening a multiply linked inode. Pin the file across both census and use,
// and pin directory descriptors so a rename cannot redirect the walk.
function assertInternalLinks(file: string, target: BigIntStats) {
	if (target.nlink === 1n) return;
	const box = process.env.PI_CODING_AGENT_DIR;
	const roots = [path.resolve(process.env.KEMIRI_ASSISTANT_NOTES || path.join(homedir(), 'Notes'))];
	if (box)
		roots.push(
			process.env.PI_CWD ? path.resolve(process.env.PI_CWD) : path.join(box, 'workspace'),
			path.join(box, 'artifacts'),
			path.join(box, 'skills'),
			path.join(box, 'location')
		);
	const visited = new Set<string>();
	let names = 0n;
	function count(parent: string) {
		const info = lstatSync(parent + '/.', { bigint: true });
		const key = `${info.dev}:${info.ino}`;
		if (visited.has(key)) return;
		visited.add(key);
		for (const name of readdirSync(parent, { encoding: 'buffer' })) {
			const entry = Buffer.concat([Buffer.from(parent + '/'), name]);
			const stat = lstatSync(entry, { bigint: true });
			if (stat.isDirectory()) {
				const child = openSync(
					entry,
					constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
				);
				try {
					count(`/proc/self/fd/${child}`);
				} finally {
					closeSync(child);
				}
			} else if (stat.dev === target.dev && stat.ino === target.ino) names++;
			if (names === target.nlink) return;
		}
	}
	for (const root of roots) {
		try {
			withDirectory(root, count);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
		}
		if (names === target.nlink) return;
	}
	throw Error(
		`Refusing hard-linked file ${file}. Remove the name from the shared folder on the server and retry.`
	);
}
function regularFile<T>(file: string, write: boolean, fn: (fd: number) => T) {
	return withDirectory(
		path.dirname(file),
		(parent) => {
			const flags =
				constants.O_NOFOLLOW |
				constants.O_NONBLOCK |
				(write ? constants.O_WRONLY | constants.O_CREAT : constants.O_RDONLY);
			const fd = openSync(path.join(parent, path.basename(file)), flags);
			try {
				const stat = fstatSync(fd, { bigint: true });
				if (!stat.isFile()) throw Error('Not a regular file.');
				assertInternalLinks(file, stat);
				return fn(fd);
			} finally {
				closeSync(fd);
			}
		},
		write
	);
}
export function grantedBytes(file: string) {
	return regularFile(file, false, (fd) => readFileSync(fd));
}
export function grantedText(file: string) {
	return grantedBytes(file).toString();
}
export function writeGrantedText(file: string, text: string) {
	regularFile(file, true, (fd) => {
		ftruncateSync(fd);
		writeFileSync(fd, text);
	});
}
export function removeGrantedFile(file: string) {
	withDirectory(path.dirname(file), (parent) =>
		rmSync(path.join(parent, path.basename(file)), { force: true })
	);
}
