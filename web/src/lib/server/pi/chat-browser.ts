import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { allowsHostTools } from './isolation-setting';
import { hostBrowserCommand, renderCommand, type BrowserSocket } from './tool-fence';
import { findChromium } from './chromium';

const browsers = new Map<string, ReturnType<typeof launch>>();
const idleMs = 30 * 60_000;

export function closeChatBrowser(chat: string) {
	browsers.get(chat)?.stop();
}

export function closeAllChatBrowsers() {
	for (const browser of browsers.values()) browser.stop();
}

// CDP remains opaque. The boundary is the process, never a URL filter.
function launch(chat: string, host: boolean) {
	const file = findChromium();
	if (!file) throw Error('Install Chromium on PATH or set CHROMIUM on the server.');
	const job = host ? hostBrowserCommand(file) : renderCommand(file, true);
	const child = spawn(job.command, job.args, { env: job.env, stdio: ['pipe', 'pipe', 'ignore'] });
	let client: Socket | undefined;
	const waiting = new Set<Socket>();
	let fresh = true;
	let idle: ReturnType<typeof setTimeout> | undefined;
	function stop() {
		if (browsers.get(chat) !== browser) return;
		browsers.delete(chat);
		clearTimeout(idle);
		client?.destroy();
		for (const socket of waiting)
			refuse(socket, 'The chat browser closed. Retry in a new browser.');
		waiting.clear();
		if (host) child.stdin.end();
		else child.kill('SIGKILL');
	}
	child.on('error', stop).on('exit', stop);
	child.stdin.on('error', stop);
	child.stdout.on('error', stop).resume();
	// Keep queued sockets paused: the child's pipe must never receive bytes
	// from two callers at once. Aborting a tool destroys its own socket.
	function serveNext() {
		if (client || browsers.get(chat) !== browser) return;
		for (const socket of waiting) {
			waiting.delete(socket);
			if (socket.destroyed) continue;
			client = socket;
			if (fresh) {
				socket.write(
					JSON.stringify({
						notice:
							'Fresh chat browser. Previous tabs and unsaved form entries are not available. Reopen the page if needed.'
					}) + '\0'
				);
				fresh = false;
			}
			socket.pipe(child.stdin, { end: false });
			child.stdout.pipe(socket);
			return;
		}
		idle = setTimeout(stop, idleMs);
	}
	const browser = {
		stop,
		host,
		connect(socket: Socket) {
			clearTimeout(idle);
			waiting.add(socket);
			socket.once('close', () => {
				if (waiting.delete(socket)) return;
				if (client !== socket) return;
				socket.unpipe(child.stdin);
				child.stdout.unpipe(socket);
				child.stdout.resume();
				client = undefined;
				serveNext();
			});
			serveNext();
		}
	};
	browsers.set(chat, browser);
	return browser;
}

function refuse(socket: Socket, message: string) {
	socket.end(JSON.stringify({ failure: message }) + '\0');
}

/** A short-lived filesystem socket, never TCP or an abstract socket. Only
 * this call sees its mount. A saved path in the shared workspace is useless. */
export async function withBrowserSocket<T>(
	chat: string,
	onConnect: () => void,
	run: (socket: BrowserSocket) => Promise<T>
) {
	const host = allowsHostTools();
	const dir = mkdtempSync('/tmp/kemiri-cdp-');
	const path = dir + '/pipe';
	const clients = new Set<Socket>();
	const server = createServer((socket) => {
		onConnect();
		clients.add(socket);
		socket.on('error', () => socket.destroy()).on('close', () => clients.delete(socket));
		try {
			if (host !== allowsHostTools()) throw Error('Tool isolation changed. Retry the command.');
			const current = browsers.get(chat);
			if (current && current.host !== host) current.stop();
			(browsers.get(chat) ?? launch(chat, host)).connect(socket);
		} catch (error) {
			refuse(socket, error instanceof Error ? error.message : 'Cannot launch the fenced browser.');
		}
	});
	try {
		await new Promise<void>((resolve, reject) =>
			server.once('error', reject).listen(path, resolve)
		);
		return await run({ path, host });
	} finally {
		server.close();
		for (const client of clients) client.destroy();
		rmSync(dir, { recursive: true, force: true });
	}
}
