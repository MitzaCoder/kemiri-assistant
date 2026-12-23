// Run with Bun in the service, in the same web directory and PATH as Node.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { withBrowserSocket, closeChatBrowser } from './src/lib/server/pi/chat-browser.ts';
import { artifactCommand, fencedCommand } from './src/lib/server/pi/tool-fence.ts';

const box = process.env.HOME + "/agent";
const roots = {
    web: process.cwd(), workspace: box + '/workspace', skills: box + '/skills',
    artifacts: box + '/artifacts', notes: process.env.KEMIRI_ASSISTANT_NOTES, location: ''
};
async function execute(job) {
    return (await promisify(execFile)(job.command, job.args, { env: job.env, maxBuffer: 64 * 1024 * 1024 })).stdout;
}
const artifactDir = roots.artifacts + '/demo';
mkdirSync(artifactDir + '/data', { recursive: true });
writeFileSync(artifactDir + '/artifact.json', '{"title":"Demo","offline":true}');
writeFileSync(artifactDir + '/App.svelte', '<h1>worker demo</h1>');
const worker = roots.web + '/src/lib/server/apps/artifacts/worker/';
const probe = `import {existsSync} from 'node:fs';
    if (process.env.CHECK_SECRET || existsSync('/var/lib/kemiri-assistant/canary') ||
        existsSync('/var/lib/kemiri-assistant/.agent-skill-accounts')) process.exit(42);`;
const result = await execute(artifactCommand(artifactDir, 'node', [
    '--import', 'data:text/javascript,' + encodeURIComponent(probe), '--import', worker + 'register.mjs',
    worker + 'main.ts', JSON.stringify({ options: { artifactDir } })
], roots.web));
if (!result.includes('worker demo')) throw Error(result.slice(-500));
console.log('Artifact built');
const page = await withBrowserSocket('chat', () => {}, socket => execute(fencedCommand(roots, 'node', [
    roots.skills + '/chrome-cdp/scripts/navigate.mjs', 'data:text/html,<title>VM page</title>'
], roots.workspace, 'tools', socket)));
closeChatBrowser('chat');
if (!page.includes('VM page')) throw Error(page);
console.log('Local page opened in chat browser');
