// Prints what a web session loads from the Kemiri Assistant box: context files, skills,
// extensions, system prompt additions and models. Run it after changing the
// box or upgrading pi:  bun run box  [agent dir]  [cwd]
import path from 'node:path';

const agentDir = path.resolve(
	process.argv[2] ??
		process.env.KEMIRI_ASSISTANT_AGENT_DIR ??
		path.join(import.meta.dirname, '../../agent')
);
const cwd = path.resolve(process.argv[3] ?? process.env.PI_CWD ?? path.join(agentDir, 'workspace'));
// Before the SDK loads: parts of it read the agent dir at import time.
process.env.PI_CODING_AGENT_DIR = agentDir;

const { DefaultResourceLoader, ModelRuntime, SettingsManager, getAgentDir } =
	await import('@earendil-works/pi-coding-agent');
const { allowedModels, boxFences } = await import('../src/lib/server/pi/fences.ts');
const { createBoxFiles } = await import('../src/lib/server/pi/box-files.ts');

createBoxFiles(agentDir);

const settingsManager = SettingsManager.create(cwd, agentDir);
const loader = new DefaultResourceLoader({
	cwd,
	agentDir,
	settingsManager,
	...boxFences(agentDir)
});
await loader.reload();
const runtime = await ModelRuntime.create({
	authPath: path.join(agentDir, 'auth.json'),
	modelsPath: path.join(agentDir, 'models.json')
});
const models = await allowedModels(runtime, settingsManager.getEnabledModels());

const section = (title: string, lines: string[]) =>
	console.log(`\n${title} (${lines.length})\n${lines.map((x) => `  ${x}`).join('\n') || '  -'}`);

console.log(`agent dir  ${agentDir}\ncwd        ${cwd}`);
console.log(`sdk sees   ${getAgentDir()}`);
section(
	'context files',
	loader.getAgentsFiles().agentsFiles.map((x) => x.path)
);
section(
	'skills',
	loader.getSkills().skills.map((x) => `${x.name}  ${x.filePath}`)
);
section(
	'extensions',
	loader.getExtensions().extensions.map((x) => x.path)
);
section('system prompt', [
	...(loader.getSystemPromptSource()?.path
		? [`replaced by ${loader.getSystemPromptSource()!.path}`]
		: []),
	...loader.getAppendSystemPrompt().map((x) => `appended: ${x.slice(0, 60).replace(/\s+/g, ' ')}…`)
]);
section(
	'models',
	models.map((x) => `${x.provider}/${x.id}`)
);
