import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildExport, buildFrame, type ArtifactBuildResult } from './index';

const made: string[] = [];

async function scratch(files: Record<string, string>): Promise<string> {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'kemiri-assistant-artifact-spec-'));
	made.push(dir);
	for (const [name, body] of Object.entries(files)) {
		const full = path.join(dir, name);
		await mkdir(path.dirname(full), { recursive: true });
		await writeFile(full, body, 'utf8');
	}
	return dir;
}

afterEach(async () => {
	await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const APP = `<script>
	import { connection, persisted } from '$assistant';
	const count = persisted('count', 0);
</script>

<div class="bg-surface p-4 text-fg">
	<button onclick={() => count.value++}>count {count.value}</button>
	<span>{connection.theme}</span>
</div>
`;

function failures(result: ArtifactBuildResult): string {
	return result.diagnostics.map((entry) => `${entry.message} @ ${entry.file ?? '?'}`).join('\n');
}

const KIT_APP = `<script>
	import Sun from '@lucide/svelte/icons/sun';
	import {
		Badge,
		Budget,
		Button,
		Card,
		Checklist,
		Chip,
		Comments,
		DayPlan,
		Drawer,
		Empty,
		Favorite,
		FlipGrid,
		Link,
		Map,
		Page,
		Place,
		ResultCard,
		SearchInput,
		Section,
		Select,
		Stat,
		Weather
	} from '$kit';

	const days = [
		{ id: 'd1', label: 'Mon 3 May', activities: [{ id: 'a1', title: 'Arrive', time: '11:00' }] },
		{ id: 'd2', label: 'Tue 4 May', activities: [{ id: 'a2', title: 'Castle' }] }
	];
	const checks = [{ id: 'c1', label: 'Passport', group: 'Documents' }];
	const budget = [{ id: 'b1', label: 'Hotel', amount: 1200, currency: 'CZK', kind: 'stay' }];
	const markers = [{ id: 'm1', lat: 50.08, lon: 14.42, title: 'Centre' }];
	const listings = [{ id: 'l1', title: 'ThinkPad T450' }];
	const places = [{ id: 'p1', name: 'Café', kind: 'food', lat: 50.08, lon: 14.42 }];
	let typing = '';
</script>

<Page title="Kit" subtitle="every piece">
	<Section title="Stats">
		<div class="grid grid-cols-2 gap-2">
			<Stat label="Temp" value="12" unit="°C" />
			<Sun size={16} />
			<Badge tone="accent">new</Badge>
			<Chip active={true} onclick={() => {}}>filter</Chip>
			<Button variant="primary" onclick={() => {}}>Go</Button>
		</div>
	</Section>
	<Section title="Plan"><DayPlan {days} /></Section>
	<Section title="Pack"><Checklist items={checks} /></Section>
	<Section title="Budget">
		<Budget items={budget} currencies={['CZK', 'EUR']} rates={{ EUR: 1, CZK: 24.5 }} />
	</Section>
	<Section title="Weather"><Weather latitude={50.08} longitude={14.42} /></Section>
	<Section title="Map"><Map {markers} /></Section>
	<Section title="Places"><Place place={places[0]} /></Section>
	<Section title="Compare">
		<FlipGrid items={listings} key={(item) => item.id}>
			{#snippet children(item)}
				<ResultCard title={item.title} onopen={() => {}}>
					{#snippet actions()}<Favorite id={item.id} />{/snippet}
				</ResultCard>
			{/snippet}
		</FlipGrid>
	</Section>
	<Section title="Notes"><Comments itemId="l1" /></Section>
	<Section title="Tools">
		<SearchInput bind:value={typing} />
		<Select
			value="a"
			options={[
				{ value: 'a', label: 'A' },
				{ value: 'b', label: 'B' }
			]}
		/>
		<Link href="https://example.com">Example</Link>
	</Section>
	<Empty title="Nothing here" hint="Yet." />
	<Drawer open={false} onclose={() => {}} title="Details"><Card>body</Card></Drawer>
</Page>
`;

describe('artifact build', () => {
	it('builds App.svelte with the runtime into one self-contained page', async () => {
		const dir = await scratch({ 'App.svelte': APP, 'artifact.json': '{"title":"Scratch"}' });
		const result = await buildFrame({ artifactDir: dir });
		expect(failures(result)).toBe('');
		expect(result.ok).toBe(true);
		expect(result.html).toBeTruthy();
		expect(result.html).toContain('<title>Scratch</title>');
		expect(result.html).toContain("connect-src 'none'");
		expect(result.html).toContain('sandbox allow-scripts allow-forms');
		expect(result.html).toContain('data-theme');
		// The runtime is bundled (its method names survive minification).
		expect(result.html).toContain('state.getAll');
		expect(result.html).toContain('--color-surface:var(--surface)');
		expect(result.html).not.toContain('src="assets/');
	}, 120_000);

	it('inlines data, state and public files for an export', async () => {
		const dir = await scratch({
			'App.svelte': APP,
			'data/places.json': '[{"name":"Prague"}]',
			'state/done.json': '{"ticked":true}',
			'public/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>'
		});
		const result = await buildExport({ artifactDir: dir });
		expect(failures(result)).toBe('');
		expect(result.ok).toBe(true);
		expect(result.html).toContain('__KEMIRI_ASSISTANT_EXPORT__');
		expect(result.html).toContain('Prague');
		expect(result.html).toContain('data:image/svg+xml;base64');
		// A standalone page is not sandboxed, so its state can live in localStorage.
		const meta =
			(result.html ?? '').match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1] ??
			'';
		expect(meta).toContain("connect-src 'none'");
		expect(meta).not.toContain('sandbox');
		// An export has no proxy, so remote images load directly (https only).
		expect(meta).toContain("img-src 'self' data: blob: https:");
	}, 120_000);

	it('builds a page that uses every kit component', async () => {
		const dir = await scratch({ 'App.svelte': KIT_APP, 'artifact.json': '{"title":"Kit"}' });
		const result = await buildFrame({ artifactDir: dir });
		expect(failures(result)).toBe('');
		expect(result.ok).toBe(true);
		expect(result.html).toBeTruthy();
		// A class only the kit uses, so `@source` really scanned the kit too.
		expect(result.html).toContain('rounded-t-3xl');
	}, 120_000);

	it('builds the scaffold template that `artifact_create` copies', async () => {
		const template = path.resolve(
			import.meta.dirname,
			'../../../../../../..',
			'agent/skills/artifacts/template'
		);
		const result = await buildFrame({ artifactDir: template });
		expect(failures(result)).toBe('');
		expect(result.ok).toBe(true);
	}, 120_000);

	it('never loads a config file from the artifact folder', async () => {
		const dir = await scratch({
			'App.svelte': `<script>const secret = import.meta.env?.VITE_SECRET ?? 'none';</script><p>{secret}</p>`,
			'vite.config.ts': `throw new Error('the artifact vite config must not load');`,
			'postcss.config.js': `throw new Error('the artifact postcss config must not load');`,
			'tailwind.config.js': `throw new Error('the artifact tailwind config must not load');`,
			'tsconfig.json': `{ "compilerOptions": { "jsx": "react-jsx" } }`,
			'.env': 'VITE_SECRET=leaked-from-env\n'
		});
		const result = await buildFrame({ artifactDir: dir });
		expect(failures(result)).toBe('');
		expect(result.ok).toBe(true);
		expect(result.html).not.toContain('leaked-from-env');
	}, 120_000);

	it('rejects importing outside the artifact, the kit and the allowed packages', async () => {
		const dir = await scratch({
			'App.svelte': `<script>import fs from 'node:fs';</script><p>hi</p>`
		});
		const result = await buildFrame({ artifactDir: dir });
		expect(result.ok).toBe(false);
		expect(failures(result)).toMatch(/may only use svelte/);
	}, 120_000);

	it('points a lucide-svelte import at @lucide/svelte/icons', async () => {
		const dir = await scratch({
			'App.svelte': `<script>import { Plane } from 'lucide-svelte';</script><Plane />`
		});
		const result = await buildFrame({ artifactDir: dir });
		expect(result.ok).toBe(false);
		expect(failures(result)).toMatch(/@lucide\/svelte\/icons\/<name>/);
	}, 120_000);

	it('points a $assistant subpath import at the $assistant barrel', async () => {
		const dir = await scratch({
			'App.svelte': `<script>import { data } from '$assistant/runtime';</script><p>{data}</p>`
		});
		const result = await buildFrame({ artifactDir: dir });
		expect(result.ok).toBe(false);
		expect(failures(result)).toMatch(/Import from '\$assistant'/);
	}, 120_000);

	it('rejects ?raw and the other asset queries', async () => {
		const dir = await scratch({
			'App.svelte': `<script>import secret from './secret.txt?raw';</script>{secret}`,
			'secret.txt': 'do not inline me'
		});
		const result = await buildFrame({ artifactDir: dir });
		expect(result.ok).toBe(false);
		expect(failures(result)).toMatch(/not allowed in an artifact/);
	}, 120_000);

	it('rejects a relative import that escapes the artifact', async () => {
		const dir = await scratch({});
		const outside = path.relative(dir, '/etc/hostname');
		await writeFile(
			path.join(dir, 'App.svelte'),
			`<script>import outside from ${JSON.stringify(outside)};</script>{outside}`
		);
		const result = await buildFrame({ artifactDir: dir });
		expect(result.ok).toBe(false);
		expect(failures(result)).toMatch(/only the artifact's own files/);
	}, 120_000);

	it('rejects a symlink that points outside the artifact', async () => {
		const dir = await scratch({
			'App.svelte': `<script>import secret from './link';</script>{secret}`
		});
		await symlink('/etc/hostname', path.join(dir, 'link.ts'));
		const result = await buildFrame({ artifactDir: dir });
		expect(result.ok).toBe(false);
		expect(failures(result)).toMatch(/only the artifact's own files|cannot read/i);
	}, 120_000);

	it('rejects import.meta.glob, which would read files outside the graph', async () => {
		const dir = await scratch({
			'App.svelte': `<script>const files = import.meta.glob('../../../../etc/*');</script><p>{Object.keys(files).length}</p>`
		});
		const result = await buildFrame({ artifactDir: dir });
		expect(result.ok).toBe(false);
		expect(failures(result)).toMatch(/import.meta.glob is not allowed/);
	}, 120_000);

	it('rejects @import and @source in the artifact CSS', async () => {
		const dir = await scratch({
			'App.svelte': `<p>hi</p><style>@import './outside.css';</style>`
		});
		const result = await buildFrame({ artifactDir: dir });
		expect(result.ok).toBe(false);
		expect(failures(result)).toMatch(/not allowed in an artifact's CSS/);
	}, 120_000);
});
