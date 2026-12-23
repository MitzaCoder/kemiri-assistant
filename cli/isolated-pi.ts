import { closeChatBrowser, withBrowserSocket } from '../web/src/lib/server/pi/chat-browser';
import { allowsHostTools } from '../web/src/lib/server/pi/isolation-setting';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fencedCommand } from '../web/src/lib/server/pi/tool-fence';

// Terminal pi can also run commands outside the tool registry (e.g. !).
// Start the entire CLI inside the namespace, with its own local pi profile.
const root = path.dirname(import.meta.dirname);
const agent = path.join(root, 'agent');
const web = path.join(root, 'web');
const workspace = path.join(agent, 'workspace');
mkdirSync(workspace, { recursive: true });
process.env.PI_CODING_AGENT_DIR = agent;
if (allowsHostTools(agent))
	console.error('Tool isolation is off. Commands can access the server account.');
try {
	await withBrowserSocket(
		'terminal',
		() => {},
		async (socket) => {
			const job = fencedCommand(
				{
					workspace,
					web,
					skills: path.join(agent, 'skills'),
					location: path.join(agent, 'location'),
					artifacts: path.join(agent, 'artifacts'),
					notes: path.resolve(process.env.KEMIRI_ASSISTANT_NOTES || path.join(homedir(), 'Notes'))
				},
				'node',
				[
					path.join(web, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js'),
					...process.argv.slice(2)
				],
				workspace,
				'tools',
				socket
			);
			delete job.env.KEMIRI_ASSISTANT_WIDGETS;
			delete job.env.KEMIRI_ASSISTANT_UNTRUSTED;
			job.env.PI_CODING_AGENT_DIR = agent;
			job.env.TERM = process.env.TERM || 'xterm';
			const child = Bun.spawn([job.command, ...job.args], {
				cwd: job.cwd,
				env: job.env,
				stdio: ['inherit', 'inherit', 'inherit']
			});
			process.exitCode = await child.exited;
		}
	);
} catch (error) {
	console.error(String(error));
	process.exitCode = 1;
} finally {
	closeChatBrowser('terminal');
}
