<script lang="ts">
	// A starting point for an artifact. Rewrite this page for the task; it is
	// not a framework. `$assistant` (runtime) and `$kit` (components) are already
	// part of the build — nothing to install or configure, and no other
	// packages. Icons come from `@lucide/svelte/icons/<name>` (there is no
	// `lucide-svelte`, and no `$assistant/runtime`).
	//
	// The tools run in <agentDir>/workspace, so use the absolute folder path
	// `artifact_create` gave you for `App.svelte`, `data/`, `public/`, `state/`.
	//
	// - `data(name)` reads data/<name>.json and reloads when the assistant changes it
	//   (`{ lazy: true }` waits for the first read, for big data). Read `.value`.
	// - `persisted(key, initial)` keeps what the user does, on every device.
	// - `fetchLive(name, url)` and `image(url)` reach an approved host through
	//   the server; add the host to artifact.json's `connect`.
	// - `ask(text)` messages the assistant; `open(url)` opens a link after a confirm.
	//   `open(asset('ticket.pdf'))` opens a file in `public/`.
	import Wrench from '@lucide/svelte/icons/wrench';
	import { Card, Checklist, Page, Section, Stat } from '$kit';
	import { data, persisted } from '$assistant';

	const places = data<{ id: string; name: string }[]>('places');
	const clicks = persisted('clicks', { count: 0 });
	const packing = [
		{ id: 'p1', label: 'Passport', group: 'Documents' },
		{ id: 'p2', label: 'Charger', group: 'Bag' }
	];
</script>

<Page title="New artifact" subtitle="A starter page — replace it with the task">
	{#snippet actions()}
		<Wrench size={16} />
	{/snippet}

	<Section title="State" hint="Clicks are kept by the host, shared with every device">
		<div class="grid grid-cols-2 gap-2">
			<Stat label="Clicks" value={clicks.value.count} tone="accent" />
			<Stat label="Places in data/" value={places.value?.length ?? 0} note="data/places.json" />
		</div>
		<button
			type="button"
			class="bg-accent-2 mt-2 h-9 rounded-xl px-3 text-sm font-medium text-white"
			onclick={() => (clicks.value = { count: clicks.value.count + 1 })}
		>
			Click me
		</button>
	</Section>

	<Section title="Pack" hint="Ticks persist through the runtime">
		<Checklist items={packing} />
	</Section>

	<Section title="Where things go">
		<Card>
			<p class="text-muted text-sm">
				Use the absolute folder path <code>artifact_create</code> gave you:
				<code>App.svelte</code> is the page, <code>data/</code> is what __ASSISTANT_NAME__ writes,
				<code>state/</code> is what the user does, <code>public/</code> holds files the page
				shows. Edit and the page rebuilds and reloads on its own.
			</p>
		</Card>
	</Section>
</Page>
