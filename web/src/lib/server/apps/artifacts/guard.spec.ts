import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
	artifactContained,
	assessCommand,
	assessFile,
	assistantPaths,
	type RuleContext
} from '#lib/server/pi/command-rules';
import { sourcesOfCall } from '#lib/server/pi/untrusted';

let agentDir: string;
let cwd: string;
let context: RuleContext;

beforeAll(() => {
	agentDir = path.join(
		mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-artifact-guard-')),
		'agent'
	);
	cwd = path.join(agentDir, 'workspace');
	mkdirSync(cwd, { recursive: true });
	const artifact = path.join(agentDir, 'artifacts', 'trip');
	for (const sub of ['data', 'state', 'scripts', 'public'])
		mkdirSync(path.join(artifact, sub), { recursive: true });
	writeFileSync(path.join(artifact, 'App.svelte'), '<h1>trip</h1>');
	writeFileSync(path.join(artifact, 'data', 'places.json'), '[]');
	writeFileSync(path.join(artifact, 'state', 'state.json'), '{}');
	writeFileSync(path.join(artifact, 'scripts', 'refresh.py'), 'print(1)');
	// Symlinks inside the artifact that lead out, or to the excluded directories, must not widen it.
	const outside = path.join(agentDir, 'outside');
	mkdirSync(outside, { recursive: true });
	symlinkSync(outside, path.join(artifact, 'escape'));
	symlinkSync('scripts', path.join(artifact, 'foo'));
	context = {
		cwd,
		agentDir,
		protectedPaths: assistantPaths(agentDir),
		namedHosts: new Set(),
		written: new Set()
	};
});

describe('artifact writes are contained', () => {
	it('lets a page and its data be written without asking', () => {
		for (const file of ['App.svelte', 'data/places.json', 'public/x.png', 'state/state.json'])
			expect(assessFile('write', path.join(agentDir, 'artifacts', 'trip', file), context)).toEqual({
				free: true,
				rules: []
			});
	});

	it('sends scripts and .git through the checks, not free', () => {
		for (const file of ['scripts/refresh.py', '.git/hooks/pre-commit']) {
			const assessment = assessFile(
				'write',
				path.join(agentDir, 'artifacts', 'trip', file),
				context
			);
			expect(assessment.free, file).toBe(false);
			expect(assessment.rules, file).toEqual([]);
			expect(assessment.scope?.length, file).toBeGreaterThan(0);
		}
	});

	it('does not follow a symlink out of the artifact folder', () => {
		expect(
			artifactContained(agentDir, path.join(agentDir, 'artifacts', 'trip', 'escape', 'evil'))
		).toBe(false);
		expect(
			assessFile('write', path.join(agentDir, 'artifacts', 'trip', 'escape', 'evil'), context).free
		).toBe(false);
	});

	it('decides scripts/ and .git/ on the real path, not the lexical one', () => {
		// `foo` is a symlink to `scripts`: writing `foo/refresh.py` is writing a script.
		const through = path.join(agentDir, 'artifacts', 'trip', 'foo', 'refresh.py');
		expect(artifactContained(agentDir, through)).toBe(false);
		const assessment = assessFile('write', through, context);
		expect(assessment.free).toBe(false);
		expect(assessment.scope?.length).toBeGreaterThan(0);
	});

	it('does not treat an artifact folder name outside the id alphabet as contained', () => {
		expect(
			artifactContained(agentDir, path.join(agentDir, 'artifacts', '..', 'x', 'App.svelte'))
		).toBe(false);
	});

	it('judges bash writes the same way: data free, scripts and .git checked', async () => {
		const root = path.join(agentDir, 'artifacts', 'trip');
		expect(
			await assessCommand(`echo '{}' > ${path.join(root, 'data', 'x.json')}`, context)
		).toEqual({
			free: true,
			rules: [],
			scope: undefined
		});
		for (const file of [
			path.join(root, 'scripts', 'x.py'),
			path.join(root, '.git', 'config'),
			path.join(root, 'foo', 'x.py')
		]) {
			const assessment = await assessCommand(`echo x > ${file}`, context);
			expect(assessment.free, file).toBe(false);
			expect(assessment.rules, file).toEqual([]);
			expect(assessment.scope?.length, file).toBeGreaterThan(0);
		}
	});
});

describe('reading artifact data taints the chat', () => {
	let policy: Parameters<typeof sourcesOfCall>[2];
	beforeAll(() => {
		// The policy is built once, as a chat's is when it loads; the artifact below is
		// created afterwards, so the taint must be matched by pattern at check time.
		policy = { cwd, agentDir, skills: [], dirs: [] };
	});

	it('marks a read of data/ or state/', () => {
		expect(
			sourcesOfCall(
				'read',
				{ path: path.join(agentDir, 'artifacts', 'trip', 'data', 'places.json') },
				policy
			)
		).toEqual(['artifact']);
		expect(
			sourcesOfCall(
				'read',
				{ path: path.join(agentDir, 'artifacts', 'trip', 'state', 'state.json') },
				policy
			)
		).toEqual(['artifact']);
	});

	it('leaves the page and its manifest trusted', () => {
		expect(
			sourcesOfCall(
				'read',
				{ path: path.join(agentDir, 'artifacts', 'trip', 'App.svelte') },
				policy
			)
		).toEqual([]);
	});

	it('taints only what reads the data, never what writes or edits it', () => {
		const file = path.join(agentDir, 'artifacts', 'trip', 'data', 'places.json');
		expect(sourcesOfCall('write', { path: file, content: '[]' }, policy)).toEqual([]);
		expect(sourcesOfCall('edit', { path: file, edits: [] }, policy)).toEqual([]);
		expect(sourcesOfCall('read', { path: file }, policy)).toEqual(['artifact']);
		expect(sourcesOfCall('grep', { path: file, pattern: 'x' }, policy)).toEqual(['artifact']);
		expect(sourcesOfCall('find', { path: path.dirname(file) }, policy)).toEqual(['artifact']);
	});

	it('taints an artifact created after the policy was built', () => {
		const later = path.join(agentDir, 'artifacts', 'later');
		for (const sub of ['data', 'state']) mkdirSync(path.join(later, sub), { recursive: true });
		writeFileSync(path.join(later, 'data', 'x.json'), '[]');
		expect(sourcesOfCall('read', { path: path.join(later, 'data', 'x.json') }, policy)).toEqual([
			'artifact'
		]);
		expect(sourcesOfCall('read', { path: path.join(later, 'state', 'done.json') }, policy)).toEqual(
			['artifact']
		);
		expect(
			sourcesOfCall('bash', { command: `cat ${path.join(later, 'data', 'x.json')}` }, policy)
		).toEqual(['artifact']);
	});
});
