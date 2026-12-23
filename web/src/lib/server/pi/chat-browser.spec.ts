import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { findChromium } from './chromium';

// Only follow direct descendants of this test's server. No profile discovery,
// system-wide process matching, ports or connections to existing browsers.
function descendants(pid: number): number[] {
	const tasks = `/proc/${pid}/task`;
	try {
		return readdirSync(tasks).flatMap((tid) => {
			const children = readFileSync(`${tasks}/${tid}/children`, 'utf8')
				.trim()
				.split(/\s+/)
				.map(Number)
				.filter(Boolean);
			return children.flatMap((child) => [child, ...descendants(child)]);
		});
	} catch {
		return [];
	}
}
function alive(pid: number) {
	try {
		return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'));
	} catch {
		return false;
	}
}

// Use Bun as a separate server process so SIGKILL cannot run exit handlers.
const fixture = `
import {withBrowserSocket, closeChatBrowser} from './src/lib/server/pi/chat-browser.ts';
import {fencedCommand} from './src/lib/server/pi/tool-fence.ts';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
const roots={web:process.cwd(),workspace:process.env.WORK,skills:path.resolve('../agent/skills'),notes:'',location:'',artifacts:''};
for await(const line of console){
 if(line==='dispose'){closeChatBrowser('chat'); console.log('disposed');continue;}
 const start=performance.now();
 const result=await withBrowserSocket('chat',()=>{},async socket=>{
 const script=roots.skills+'/chrome-cdp/scripts/evaluate.mjs';
 const job=fencedCommand(roots,'node',[script,'document.body.innerHTML="<input><button>Local page</button>"'],roots.workspace,'tools',socket);
 return promisify(execFile)(job.command,job.args,{env:job.env});
 });
 console.log(JSON.stringify({ms:Math.round(performance.now()-start),fresh:result.stderr.includes('Fresh chat browser'),ok:result.stdout.includes('Local page')}));
}`;

it.skipIf(
	process.platform !== 'linux' ||
		!findChromium() ||
		spawnSync('bwrap', ['--version']).status !== 0 ||
		spawnSync('bun', ['--version']).status !== 0
)(
	'reaps the browser tree on chat disposal, browser crash and server SIGKILL',
	async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-lifetime-'));
		mkdirSync(dir + '/work');
		const server = spawn('bun', ['--no-env-file', '-e', fixture], {
			env: {
				PATH: process.env.PATH,
				HOME: dir,
				PI_CODING_AGENT_DIR: dir,
				CHROMIUM: findChromium(),
				WORK: dir + '/work'
			}
		});
		const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
		let errors = '';
		server.stderr.on('data', (data) => {
			errors += data;
		});
		async function request(line = 'open') {
			server.stdin.write(line + '\n');
			const reply = await lines.next();
			if (reply.done) throw Error(errors || 'Server exited');
			return reply.value;
		}
		function tree() {
			const pids = descendants(server.pid!);
			expect(pids.length).toBeGreaterThan(3);
			return pids;
		}
		async function gone(pids: number[]) {
			await expect.poll(() => pids.filter(alive), { timeout: 5000 }).toEqual([]);
		}
		try {
			const cold = JSON.parse(await request());
			const warm = JSON.parse(await request());
			expect(cold).toMatchObject({ fresh: true, ok: true });
			expect(warm).toMatchObject({ fresh: false, ok: true });
			const pids = tree();
			const memory = pids.map((pid) => readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'));
			const total = (key: string) =>
				Math.round(
					memory.reduce(
						(sum, text) => sum + Number(text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'))?.[1]),
						0
					) / 1024
				);
			expect(total('Pss')).toBeGreaterThan(0);
			console.log({
				coldMs: cold.ms,
				warmMs: warm.ms,
				processes: pids.length,
				rssMiB: total('Rss'),
				pssMiB: total('Pss')
			});
			expect(await request('dispose')).toBe('disposed');
			await gone(pids);
			expect(JSON.parse(await request()).fresh).toBe(true);
			const second = tree();
			const browser = second.find((pid) => {
				const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
				return (
					cmd.includes('--remote-debugging-pipe') &&
					!cmd.some((arg) => arg.startsWith('--type=')) &&
					!cmd[0].includes('bwrap')
				);
			});
			expect(browser).toBeDefined();
			process.kill(browser!, 'SIGKILL');
			await gone(second);
			expect(JSON.parse(await request()).fresh).toBe(true);
			const last = tree();
			server.kill('SIGKILL');
			await gone(last);
		} finally {
			server.kill('SIGKILL');
			rmSync(dir, { recursive: true, force: true });
		}
	},
	30000
);
