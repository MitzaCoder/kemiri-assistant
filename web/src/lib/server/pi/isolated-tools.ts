import { withUntrusted, UNTRUSTED_PREFIX } from './untrusted';
import { withBrowserSocket } from './chat-browser';
import { accountCommand } from './account-command';
import { useAccount } from './skill-accounts';
import type { MediaStore } from '../media';
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	createReadToolDefinition,
	createWriteToolDefinition,
	createEditToolDefinition,
	createBashToolDefinition,
	createPowerShellToolDefinition,
	createGrepToolDefinition,
	createFindToolDefinition,
	createLsToolDefinition,
	type ToolDefinition
} from '@earendil-works/pi-coding-agent';
import { fencedCommand, type ToolRoots, type BrowserSocket } from './tool-fence';

// Import only the tool implementation, not the SDK's session and plugin loader.
// Arguments arrive over stdin, never as source or command line switches.
const worker = `
import {readFileSync,closeSync,mkdirSync} from 'node:fs';
const controller=new AbortController();
process.once('SIGTERM',()=>controller.abort());
const {moduleUrl, factory, params, sessionId, input,workspace} = JSON.parse(readFileSync(0,'utf8'));
const tools=await import(moduleUrl);
if(process.argv[1]==='wait-for-grants'){
 if(readFileSync(3,'utf8')!=='ready\\n') process.exit(126);
 closeSync(3);
 process.chdir(workspace);
 mkdirSync(process.env.TMPDIR,{recursive:true});
}
const tool=tools[factory](process.cwd());
const ctx={sessionManager:{getSessionId:()=>sessionId,getSessionFile:()=>undefined},model:input?{input}:undefined};
const send=frame=>process.stdout.write(JSON.stringify(frame)+'\\n');
try {
 const result=await tool.execute('tool',params,controller.signal,update=>send({update}),ctx);
 send({result});
} catch(error){send({error:error.message});}
`;

type Execute = ToolDefinition['execute'];
type Result = Awaited<ReturnType<Execute>>;
type Update = Parameters<Execute>[3];
const MAX_FRAME = 32 * 1024 * 1024;

// SDK updates are complete snapshots, not deltas. Forward one frame at a
// time and wait for EOF before settling, including on an SDK timeout.
function runTool(
	roots: ToolRoots,
	input: string,
	signal: AbortSignal | undefined,
	onUpdate: Update,
	browserSocket?: BrowserSocket
) {
	signal?.throwIfAborted();
	const job = fencedCommand(
		roots,
		'node',
		['--input-type=module', '-e', worker],
		roots.workspace,
		'sdk',
		browserSocket
	);
	return new Promise<Result>((resolve, reject) => {
		// Killing bwrap tears down the whole PID namespace, even detached
		// grandchildren. With isolation explicitly off, let pi handle SIGTERM.
		const child = spawn(job.command, job.args, {
			cwd: job.cwd,
			env: job.env,
			signal,
			killSignal: job.cwd ? 'SIGTERM' : 'SIGKILL'
		});
		let result: Result | undefined, failure: Error | undefined;
		let pending = '',
			diagnostic = '';
		child.on('error', (error) => {
			failure = error;
		});
		child.stdin.on('error', (error) => {
			if ((error as NodeJS.ErrnoException).code !== 'EPIPE') failure = error;
		});
		child.stderr.setEncoding('utf8').on('data', (text: string) => {
			diagnostic = (diagnostic + text).slice(-MAX_FRAME);
		});
		child.stdout.setEncoding('utf8').on('data', (text: string) => {
			if (failure) return;
			try {
				const lines = (pending + text).split('\n');
				pending = lines.pop()!;
				if (pending.length > MAX_FRAME) throw Error('Oversized tool result.');
				for (const line of lines) {
					const frame = JSON.parse(line);
					if (frame.update) onUpdate?.(frame.update);
					else if (frame.result) result = frame.result;
					else failure = Error(frame.error || 'Invalid tool result.');
				}
			} catch (error) {
				failure = error as Error;
				child.kill('SIGKILL');
			}
		});
		child.on('close', (code) => {
			if (failure) reject(failure);
			else if (code !== 0 || pending || !result)
				reject(Error(diagnostic.trim() || 'Isolated tool could not run.'));
			else resolve(result);
		});
		child.stdin.end(input);
	});
}

/** A widget or a guard check must not open the path again in the server. */
export function readToolFile(roots: ToolRoots, file: string) {
	const job = fencedCommand(roots, 'bash', [
		'-c',
		'test -f "$1" && cat -- "$1"',
		'read-file',
		file
	]);
	return new Promise<Buffer>((resolve, reject) => {
		execFile(
			job.command,
			job.args,
			{ encoding: 'buffer', cwd: job.cwd, env: job.env, maxBuffer: MAX_FRAME },
			(error, stdout, stderr) => {
				if (error) reject(Error(stderr.toString().trim() || 'Isolated file could not be read.'));
				else resolve(stdout);
			}
		).stdin?.end();
	});
}

export function isolatedTools(
	roots: ToolRoots,
	media?: () => Pick<MediaStore, 'addBytes'>
): ToolDefinition[] {
	const factories = {
		createReadToolDefinition,
		createWriteToolDefinition,
		createEditToolDefinition,
		createBashToolDefinition,
		createPowerShellToolDefinition,
		createGrepToolDefinition,
		createFindToolDefinition,
		createLsToolDefinition
	};
	return Object.entries(factories).map(([factory, create]): ToolDefinition => {
		const definition = create(roots.workspace) as ToolDefinition;
		const moduleUrl = pathToFileURL(
			path.join(
				roots.web,
				'node_modules/@earendil-works/pi-coding-agent/dist/core/tools',
				definition.name + '.js'
			)
		).href;
		return {
			...definition,
			async execute(_id, params, signal, onUpdate, ctx) {
				if (
					definition.name === 'bash' &&
					typeof params === 'object' &&
					params !== null &&
					'command' in params &&
					typeof params.command === 'string'
				) {
					const operation = accountCommand(params.command, roots.workspace, roots.skills);
					if (operation)
						return {
							content: [
								{
									type: 'text',
									text: await useAccount(
										roots,
										operation,
										signal,
										media
											? (pdf, name) =>
													media().addBytes(pdf, `chat:${ctx.sessionManager.getSessionId()}`, {
														kinds: 'any',
														name
													})
											: undefined
									)
								}
							],
							details: {}
						};
				}
				const input = JSON.stringify({
					moduleUrl,
					workspace: roots.workspace,
					factory,
					params,
					sessionId: ctx.sessionManager.getSessionId(),
					input: ctx.model?.input
				});
				if (definition.name !== 'bash' && definition.name !== 'powershell')
					return runTool(roots, input, signal, onUpdate);
				// A raw pipe client can omit every skill name and strip CLI markers.
				let browser = false;
				try {
					const result = await withBrowserSocket(
						ctx.sessionManager.getSessionId(),
						() => {
							browser = true;
						},
						(socket) => runTool(roots, input, signal, onUpdate, socket)
					);
					return browser
						? { ...result, details: withUntrusted(result.details, ['browser']) }
						: result;
				} catch (error) {
					if (!browser || signal?.aborted) throw error;
					throw Error(
						UNTRUSTED_PREFIX +
							'{"source":"browser"}\n' +
							(error instanceof Error ? error.message : String(error)),
						{ cause: error }
					);
				}
			}
		};
	});
}

export function isolatedMedia(roots: ToolRoots, store: MediaStore): Pick<MediaStore, 'add'> {
	return {
		async add(file, owner, opts) {
			const bytes = await readToolFile(roots, file);
			return store.addBytes(bytes, owner, { ...opts, name: opts?.name ?? path.basename(file) });
		}
	};
}
