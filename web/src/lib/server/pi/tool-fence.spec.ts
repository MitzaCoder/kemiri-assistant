import { createServer } from 'node:http';
import { findChromium } from './chromium';
import * as fence from './tool-fence';
import { closeChatBrowser } from './chat-browser';
import { grantedText, writeGrantedText } from '../granted-files';
import { setIsolation } from './isolation-setting';
import { isolatedTools, readToolFile } from './isolated-tools';
import { execFileSync, spawnSync } from 'node:child_process';
import {
	closeSync,
	existsSync,
	statSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fencedCommand, type ToolRoots } from './tool-fence';

const supported = process.platform === 'linux' && spawnSync('bwrap', ['--version']).status === 0;
describe.skipIf(!supported)('Linux tool isolation', () => {
	let home: string, secret: string, roots: ToolRoots;
	beforeEach(() => {
		home = mkdtempSync(path.join(tmpdir(), 'kemiri-test-'));
		vi.stubEnv('HOME', home);
		vi.stubEnv('KEMIRI_ASSISTANT_NOTES', path.join(home, 'notes'));
		vi.stubEnv('PI_CODING_AGENT_DIR', home);
		vi.stubEnv('FAKE_SECRET', 'server-only');
		secret = path.join(home, 'secret');
		writeFileSync(secret, 'server-only');
		function directory(name: string) {
			const dir = path.join(home, name);
			mkdirSync(dir);
			return dir;
		}
		roots = {
			workspace: directory('workspace'),
			skills: directory('skills'),
			artifacts: directory('artifacts'),
			location: directory('location'),
			notes: directory('notes'),
			web: process.cwd()
		};
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		rmSync(home, { recursive: true, force: true });
	});
	function run(script: string, fd?: number) {
		const job = fencedCommand(roots, 'bash', ['-c', script]);
		return execFileSync(job.command, job.args, {
			env: job.env,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe', fd ?? 'ignore']
		});
	}
	it('excludes host files, server environment, agents, descriptors and host processes', () => {
		symlinkSync(secret, path.join(roots.workspace, 'alias'));
		const fd = openSync(secret, 'r');
		try {
			expect(
				run(
					`set -eu
 test -z "\${FAKE_SECRET-}\${SSH_AUTH_SOCK-}\${DISPLAY-}\${DBUS_SESSION_BUS_ADDRESS-}"
 test ! -e "$HOME/secret"
 test ! -e alias
 test ! -e /proc/1/root$HOME/secret
 test ! -e /proc/self/fd/3
 test ! -e /proc/${process.pid}/environ
 test ! -w "$HOME/skills"
 echo note > "$KEMIRI_ASSISTANT_NOTES/test"
 cp "$KEMIRI_ASSISTANT_NOTES/test" .
 cat test`,
					fd
				)
			).toBe('note\n');
		} finally {
			closeSync(fd);
		}
	});
	it('allows local clones and links, including links across granted roots', () => {
		run('echo ok > original; ln original alias');
		expect(run('cat alias; rm alias')).toBe('ok\n');
		linkSync(path.join(roots.workspace, 'original'), path.join(roots.notes, 'note'));
		expect(run('cat original')).toBe('ok\n');
	});
	it('lets the server read and edit aliases within the vault but never an external one', () => {
		const note = path.join(roots.notes, 'note');
		writeFileSync(note, 'ok');
		const other = note + '2';
		linkSync(note, other);
		expect(grantedText(note)).toBe('ok');
		writeGrantedText(other, 'edited');
		expect(grantedText(note)).toBe('edited');
		linkSync(note, path.join(home, 'private'));
		expect(() => grantedText(note)).toThrow(/note/);
		expect(() => writeGrantedText(note, 'bad')).toThrow(/note/);
	});
	it('never runs the worker without a successful grant check', async () => {
		const tool = isolatedTools(roots).find((t) => t.name === 'bash')!;
		linkSync(secret, path.join(roots.notes, 'external'));
		await expect(
			tool.execute(
				'id',
				{ command: 'cat "$KEMIRI_ASSISTANT_NOTES/external"' },
				undefined,
				undefined,
				{ sessionManager: { getSessionId: () => 'test' } } as Parameters<typeof tool.execute>[4]
			)
		).rejects.toThrow(/hard-linked.*notes\/external/);
	});
	it('delivers live updates before the final output', async () => {
		const tool = isolatedTools(roots).find((t) => t.name === 'bash')!;
		const updates: string[] = [];
		const result = await tool.execute(
			'id',
			{ command: 'echo first; sleep .4; echo last' },
			undefined,
			(update) => updates.push(JSON.stringify(update)),
			{ sessionManager: { getSessionId: () => 'test' } } as Parameters<typeof tool.execute>[4]
		);
		expect(updates.some((text) => text.includes('first') && !text.includes('last'))).toBe(true);
		expect(JSON.stringify(result)).toContain('last');
	});

	function shell(
		command: string,
		options: {
			chat?: string;
			timeout?: number;
			signal?: AbortSignal;
			onOutput?: (text: string) => void;
		} = {}
	) {
		const tool = isolatedTools(roots).find((t) => t.name === 'bash')!;
		return tool.execute(
			'id',
			{ command, timeout: options.timeout },
			options.signal,
			(update) => options.onOutput?.(JSON.stringify(update)),
			{ sessionManager: { getSessionId: () => options.chat ?? 'test' } } as Parameters<
				typeof tool.execute
			>[4]
		);
	}
	it('passes only the chat pipe across calls and no data grants into the browser fence', async () => {
		roots.skills = path.resolve('../agent/skills');
		// CI's Node process runs from a private tool cache, outside the browser grants.
		vi.stubEnv('CHROMIUM', existsSync('/usr/bin/node') ? '/usr/bin/node' : process.execPath);
		const real = fence.renderCommand;
		const spy = vi.spyOn(fence, 'renderCommand').mockImplementation((file, pipe) => {
			const job = real(file, pipe);
			expect(job.args).not.toContain('--remote-debugging-port');
			expect(job.args.at(-2)).toBe('--user-data-dir=/tmp/profile');
			// Exercise the real two namespaces, shell, descriptors and NUL framing
			// with a tiny CDP peer, even on hosts without Chromium.
			job.args.splice(
				job.args.indexOf('--remote-debugging-pipe'),
				0,
				'-e',
				`
 const fs=require('node:fs');
 if(process.env.FAKE_SECRET || process.env.DISPLAY || ${JSON.stringify([secret, roots.workspace, roots.skills, roots.notes])}.some(p=>fs.existsSync(p))) process.exit(1);
 let count=0;
 let buffer='';
 fs.createReadStream(null,{fd:3}).setEncoding('utf8').on('data',data=>{
 const frames=(buffer+data).split('\\0'); buffer=frames.pop();
 for (const frame of frames){
 const {id,method}=JSON.parse(frame);
 const result={targetInfos:[{targetId:'page',type:'page',url:'about:blank'}],sessionId:'session',result:{value:method==='Runtime.evaluate'?++count:null}};
 fs.writeSync(4,JSON.stringify({id,result})+'\\0');
 }
 });`,
				'--'
			);
			return job;
		});
		try {
			const read = async (chat: string) =>
				JSON.stringify(
					(
						await shell(
							`CHROME_BIN=/bad node ${roots.skills}/chrome-cdp/scripts/evaluate.mjs 1 --port 34567`,
							{ chat }
						)
					).content
				);
			expect(await read('a')).toContain('1');
			expect(await read('b')).toContain('1');
			expect(await read('a')).toContain('2');
			closeChatBrowser('a');
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
			expect(await read('a')).toContain('Fresh chat browser');
			vi.advanceTimersByTime(29 * 60_000);
			expect(await read('a')).not.toContain('Fresh chat browser');
			vi.advanceTimersByTime(30 * 60_000);
			expect(await read('a')).toContain('Fresh chat browser');
			vi.useRealTimers();
			expect(spy).toHaveBeenCalledTimes(4);
			const raw = await shell(
				`node -e 'const s=require("node:net").connect(process.env.KEMIRI_ASSISTANT_BROWSER);s.end()'`,
				{ chat: 'a' }
			);
			expect(raw.details).toMatchObject({ untrusted: ['browser'] });
		} finally {
			vi.useRealTimers();
			spy.mockRestore();
			closeChatBrowser('a');
			closeChatBrowser('b');
		}
	}, 20000);
	it.skipIf(!findChromium())(
		'keeps real Chrome file operations inside its disposable profile',
		async () => {
			roots.skills = path.resolve('../agent/skills');
			const scripts = roots.skills + '/chrome-cdp/scripts';
			const run = async (cmd: string, chat = 'chrome') =>
				JSON.stringify((await shell(cmd, { chat, timeout: 20 })).content);
			try {
				for (const flag of [`--user-data-dir=${home}`, '--disable-web-security']) {
					await expect(run(`${scripts}/launch.sh ${flag}`)).resolves.toContain('fixed profile');
				}
				const accounts = path.join(home, '.agent-skill-accounts');
				mkdirSync(accounts);
				writeFileSync(path.join(accounts, 'account.txt'), 'server-only');
				// No WebSocket listener: go straight to the full browser CDP endpoint.
				const output = await run(
					`node --input-type=module <<'JS'
 import {command,newPage} from '${scripts}/../lib/pipe.mjs';
 const {id}=await newPage();
 console.log('target',id);
 const {sessionId}=await command('Target.attachToTarget',{targetId:id,flatten:true});
 const send=(method,params)=>command(method,params,sessionId);
 const evaluate=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
 await command('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:'${home}'});
 await evaluate(\`document.body.innerHTML='<input type=file><a href="data:text/plain,download" download="probe.txt">save</a>';document.querySelector('a').click()\`);
 const {root}=await send('DOM.getDocument');
 const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'input'});
 await send('DOM.setFileInputFiles',{nodeId,files:['${secret}']}).catch(()=>{});
 console.log('upload',await evaluate('document.querySelector("input").files[0]?.text().catch(()=>"unreadable")'));
 for(const url of ['file://${secret}','view-source:file://${secret}','file://${accounts}/account.txt','chrome://version','file://${home}/probe.txt','file:///proc/self/environ']){
 const result=await send('Page.navigate',{url}).catch(e=>({errorText:e.message}));
 await new Promise(resolve=>setTimeout(resolve,300));
 const text=await evaluate('document.body?.innerText');
 console.log(url.split(':')[0],result.errorText||'loaded',text?.includes('/tmp/profile')?'private profile':'',text?.includes('server-only')?'server-only':'no secret',text?.trim()==='download'?'private download':'');
 }
 console.log('iframe',await evaluate(\`new Promise(resolve=>{const f=document.createElement('iframe');f.onload=()=>resolve(f.contentDocument?.body?.innerText||'blocked');f.src='file://${secret}';document.body.append(f);setTimeout(()=>resolve('timeout'),1000)})\`));
 console.log('probe-complete');
JS`
				);
				expect(output).toContain('probe-complete');
				expect(output).toContain('upload unreadable');
				expect(output.match(/file net::ERR_FILE_NOT_FOUND/g)).toHaveLength(2);
				expect(output).toContain('view-source net::ERR_FILE_NOT_FOUND');
				expect(output).toContain('iframe blocked');
				expect(output).toContain('private profile');
				expect(output).toContain('private download');
				expect(output).not.toContain('server-only');
				expect(existsSync(path.join(home, 'probe.txt'))).toBe(false);
				expect(
					await run(`node ${scripts}/evaluate.mjs 'document.title="chat-private"' --new-tab`)
				).toContain('chat-private');
				const id = output.match(/target ([a-f0-9]+)/i)?.[1];
				expect(id).toBeTruthy();
				const other = await run(
					`node --input-type=module -e '
 import {command,targets} from "${scripts}/../lib/pipe.mjs";
 console.log(await targets());
 try{await command("Target.attachToTarget",{targetId:"${id}",flatten:true});}catch(e){console.log(e.message);}'`,
					'other'
				);
				expect(other).toContain('about:blank');
				expect(other).not.toContain('chat-private');
				expect(other).toContain('No target');
			} finally {
				closeChatBrowser('chrome');
				closeChatBrowser('other');
			}
		},
		60000
	);
	it.skipIf(!findChromium())(
		'uses a fresh disposable host profile only on explicit opt-out',
		async () => {
			roots.skills = path.resolve('../agent/skills');
			const scripts = roots.skills + '/chrome-cdp/scripts';
			const evaluate = async (expression: string) =>
				(
					await shell(`node ${scripts}/evaluate.mjs '${expression}'`, { chat: 'host', timeout: 15 })
				).content
					.map((x) => (x.type === 'text' ? x.text : ''))
					.join('');
			setIsolation(home, false);
			try {
				const first = await evaluate('document.title="temporary-host-tab"');
				expect(first).toContain('Fresh chat browser');
				expect(await evaluate('document.title')).toContain('temporary-host-tab');
				await shell(
					`node --input-type=module -e 'import {connect} from "${scripts}/../lib/cdp.mjs";const c=await connect();await c.send("Page.navigate",{url:"chrome://version"});c.close()'`,
					{ chat: 'host' }
				);
				const version = await evaluate('document.body.innerText');
				const dir = version.match(/\/tmp\/kemiri-chrome-[a-zA-Z0-9]+/)?.[0];
				expect(dir, version).toBeTruthy();
				expect(existsSync(dir!)).toBe(true);
				setIsolation(home, true);
				expect(await evaluate('document.title')).toContain('Fresh chat browser');
				await expect.poll(() => existsSync(dir!), { timeout: 5000 }).toBe(false);
			} finally {
				closeChatBrowser('host');
				setIsolation(home, true);
			}
		},
		30000
	);
	it.skipIf(!findChromium())(
		'queues same-chat commands and removes an aborted waiter',
		async () => {
			roots.skills = path.resolve('../agent/skills');
			const scripts = roots.skills + '/chrome-cdp/scripts';
			const entered = (name: string) =>
				expect
					.poll(() => existsSync(path.join(roots.workspace, name)), { timeout: 10000 })
					.toBe(true);
			const abort = new AbortController();
			const first = shell(
				`node --input-type=module -e '
 import {connect} from "${scripts}/../lib/cdp.mjs";
 import fs from "node:fs";
 const page=await connect();
 fs.writeFileSync("entered","");
 while(!fs.existsSync("release"))await new Promise(r=>setTimeout(r,25));
 await page.send("Runtime.evaluate",{expression:"document.title=12345"});page.close();'`,
				{ timeout: 20 }
			);
			try {
				await entered('entered');
				const queued = (name: string, signal?: AbortSignal) =>
					shell(
						`node -e 'const s=require("node:net").connect(process.env.KEMIRI_ASSISTANT_BROWSER,()=>{require("node:fs").writeFileSync("${name}",""); s.write(JSON.stringify({id:42,method:"Target.getTargets"})+String.fromCharCode(0));});s.once("data",data=>{console.log(data.toString());s.end();});'`,
						{ signal, timeout: 15 }
					);
				const cancelled = queued('cancelled', abort.signal);
				await entered('cancelled');
				const next = queued('next');
				await entered('next');
				abort.abort();
				await expect(cancelled).rejects.toThrow(/abort/i);
				writeFileSync(path.join(roots.workspace, 'release'), '');
				await first;
				expect(JSON.stringify((await next).content)).toContain('12345');
			} finally {
				writeFileSync(path.join(roots.workspace, 'release'), '');
				await first.catch(() => {});
				closeChatBrowser('test');
			}
		},
		30000
	);
	it.skipIf(!findChromium())(
		'renders a local dynamic page in Markdown and stops the OLX client at a local block',
		async () => {
			roots.skills = path.resolve('../agent/skills');
			const page = createServer((req, res) => {
				res.setHeader('content-type', 'text/html');
				res.end(
					req.url === '/blocked'
						? '<title>Access denied</title><p>Security check</p>'
						: '<main><p>Initial</p></main><script>document.querySelector("p").textContent="Rendered "+(6*7)</script>'
				);
			});
			await new Promise<void>((resolve) => page.listen(0, '127.0.0.1', resolve));
			try {
				const addr = page.address();
				if (!addr || typeof addr === 'string') throw Error();
				const url = `http://127.0.0.1:${addr.port}`;
				const result = await shell(
					`python3 ${roots.skills}/url-to-markdown/scripts/url-to-markdown.py ${url} --render always --timeout 10`
				);
				expect(JSON.stringify(result.content)).toContain('Rendered 42');
				const olx = await shell(`node --input-type=module -e '
 import {connect} from "${roots.skills}/olx/tools/lib/cdp.mjs";
 import {checkAccess} from "${roots.skills}/olx/tools/lib/olx.mjs";
 const c=await connect({tabUrl:"/blocked",openUrl:"${url}/blocked"});
 try{await checkAccess(c);}catch(e){console.log(e.message);}finally{c.close();}'`);
				expect(JSON.stringify(olx.content)).toContain('OLX blocked');
			} finally {
				closeChatBrowser('test');
				page.close();
			}
		},
		30000
	);
	it('stops descendants even if they ignore TERM and outlive their shell', async () => {
		const abort = new AbortController();
		await expect(
			shell(`(trap '' TERM; sleep .6; touch survived) & echo ready; wait`, {
				signal: abort.signal,
				onOutput: (text) => {
					if (text.includes('ready')) abort.abort();
				}
			})
		).rejects.toThrow(/abort/i);
		await new Promise((resolve) => setTimeout(resolve, 800));
		expect(existsSync(path.join(roots.workspace, 'survived'))).toBe(false);
	});
	it('retains the partial output and timeout reason', async () => {
		await expect(shell('echo partial; sleep 2', { timeout: 0.25 })).rejects.toThrow(
			/partial[\s\S]*timed out/
		);
	});
	it('truncates the displayed tail but keeps the whole log inside the workspace', async () => {
		const result = await shell(
			`yes 123456789 | dd bs=1M count=36 iflag=fullblock status=none; echo end`
		);
		const details = result.details as { fullOutputPath: string };
		expect(JSON.stringify(result.content)).toContain('end');
		expect(JSON.stringify(result.content).length).toBeLessThan(60000);
		expect(details.fullOutputPath.startsWith(roots.workspace + '/')).toBe(true);
		expect(statSync(details.fullOutputPath).size).toBe(36 * 1024 * 1024 + 4);
	});
	it('rejects hard links present before launch', () => {
		linkSync(secret, path.join(roots.notes, 'alias'));
		expect(() => run('cat "$KEMIRI_ASSISTANT_NOTES/alias"')).toThrow(/hard-linked.*notes\/alias/);
		rmSync(path.join(roots.notes, 'alias'));
		expect(run('echo recovered')).toBe('recovered\n');
	});
	it('keeps build code away from the writable workspace and server', () => {
		const job = fencedCommand(
			roots,
			'bash',
			['-c', 'test ! -e "$HOME/secret" && test ! -e "$HOME/workspace" && test -z "$FAKE_SECRET"'],
			roots.web,
			'build'
		);
		expect(execFileSync(job.command, job.args, { env: job.env }).length).toBe(0);
	});

	it('runs SDK file and bash tools and imports skill files inside the same grants', async () => {
		const tools = isolatedTools(roots);
		function call(name: string, params: Record<string, string>) {
			const tool = tools.find((t) => t.name === name)!;
			return tool.execute('id', params, undefined, undefined, {
				sessionManager: { getSessionId: () => 'test' }
			} as Parameters<typeof tool.execute>[4]);
		}
		await expect(call('read', { path: secret })).rejects.toThrow();
		await expect(readToolFile(roots, secret)).rejects.toThrow();
		await call('write', { path: 'note', content: 'scratch' });
		expect(JSON.stringify(await call('read', { path: 'note' }))).toContain('scratch');
		expect(
			JSON.stringify(await call('bash', { command: 'cat note; test ! -f "$HOME/secret"' }))
		).toContain('scratch');
	});
});

it('blocks missing isolation except during an explicit opt-out', () => {
	const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-choice-'));
	const roots = { workspace: dir, skills: '', notes: '', web: '', location: '', artifacts: '' };
	vi.stubEnv('PATH', '');
	vi.stubEnv('PI_CODING_AGENT_DIR', dir);
	try {
		const job = () => fencedCommand(roots, 'bash', []);
		expect(job).toThrow(/unavailable/);
		setIsolation(dir, false);
		expect(job().command).toBe('bash');
		setIsolation(dir, true);
		expect(job).toThrow(/unavailable/);
	} finally {
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	}
});
