<script lang="ts">
	import Widgets from '#lib/components/widgets/Widgets.svelte';
	import SkyIcon from '#lib/components/widgets/weather/SkyIcon.svelte';
	import type { Sky } from '#lib/components/widgets/weather/weather';
	import type { WidgetData } from '#lib/widgets/protocol';
	import captured from './captured.json';
	import capturedTrains from './captured-trains.json';
	import { synthetic } from './synthetic';
	import { syntheticTrains } from './synthetic-trains';

	const skies: Sky[] = [
		'clear',
		'partly',
		'cloudy',
		'overcast',
		'fog',
		'drizzle',
		'rain',
		'showers',
		'sleet',
		'snow',
		'storm',
		''
	];
	type Set = 'captured' | 'synthetic' | 'scenes' | 'trains';
	let set = $state<Set>('captured');
	let collapsed = $state(true);
	/** Each card on its own, as when a tool call prints just one. */
	let single = $state(false);
	const trains = [...(capturedTrains as WidgetData[]), ...syntheticTrains];

	// Every sky, day and night, on the current-conditions card.
	const base = synthetic[0] as WidgetData & { hourly: unknown[] };
	const scenes: WidgetData[] = skies.flatMap((sky) =>
		[true, false].map((day) => ({
			...base,
			sky,
			is_day: day,
			condition: `${sky || 'unknown'} · ${day ? 'day' : 'night'}`,
			hourly: []
		}))
	);
	const widgets = $derived(
		set === 'captured'
			? (captured as WidgetData[])
			: set === 'synthetic'
				? synthetic
				: set === 'trains'
					? trains
					: scenes
	);
</script>

<main class="mx-auto max-w-3xl px-4 py-8">
	<div class="mb-6 flex flex-wrap gap-2">
		{#each ['captured', 'synthetic', 'scenes', 'trains'] as const as name (name)}
			<button
				class="chip border border-(--border)"
				class:bg-(--surface-2)={set === name}
				onclick={() => (set = name)}>{name}</button
			>
		{/each}
		<label class="chip ml-auto border border-(--border)">
			<input type="checkbox" bind:checked={collapsed} />collapsed
		</label>
		<label class="chip border border-(--border)">
			<input type="checkbox" bind:checked={single} />one per call
		</label>
	</div>

	<section
		class="mb-8 grid grid-cols-6 gap-3 rounded-3xl border border-(--border) bg-(--surface) p-4 sm:grid-cols-12"
	>
		{#each skies as sky (sky)}
			{#each [true, false] as day (day)}
				<div
					class="grid place-items-center rounded-2xl p-1"
					class:bg-slate-800={!day}
					title="{sky} {day ? 'day' : 'night'}"
				>
					<SkyIcon {sky} {day} size={44} />
				</div>
			{/each}
		{/each}
	</section>

	<!-- Remounted on change: `collapsed` only sets the starting state. -->
	{#key [collapsed, single]}
		{#if single}
			{#each widgets as widget, i (i)}
				<Widgets {collapsed} widgets={[widget]} />
			{/each}
		{:else}
			<Widgets {collapsed} {widgets} />
		{/if}
	{/key}
</main>
