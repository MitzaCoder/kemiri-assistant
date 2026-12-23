<script lang="ts">
	import { CloudSun, ShoppingBag, TrainFront, Newspaper } from '@lucide/svelte';
	import Orb from '#lib/components/Orb.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { onpick }: { onpick: (text: string) => void } = $props();

	const greeting = $derived.by(() => {
		const hour = new Date().getHours();
		return hour < 5
			? m.greeting_night()
			: hour < 12
				? m.greeting_morning()
				: hour < 18
					? m.greeting_afternoon()
					: m.greeting_evening();
	});

	// Prompts that exercise the workspace skills (vremea, cfr-trains, olx, internet-search).
	const suggestions = $derived([
		{ icon: CloudSun, text: m.suggestion_weather() },
		{ icon: TrainFront, text: m.suggestion_trains() },
		{ icon: ShoppingBag, text: m.suggestion_olx() },
		{ icon: Newspaper, text: m.suggestion_news() }
	]);
</script>

<div class="flex flex-1 flex-col items-center justify-center py-10 text-center">
	<div class="relative mb-6">
		<div class="aura absolute -inset-10 -z-10 rounded-full blur-3xl"></div>
		<Orb size={64} />
	</div>
	<h2 class="text-3xl font-semibold tracking-tight sm:text-4xl">
		<span class="text-gradient">{greeting}</span>
	</h2>
	<p class="mt-2 text-(--fg-muted)">{m.empty_subtitle()}</p>

	<div class="mt-8 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
		{#each suggestions as suggestion (suggestion.text)}
			{@const Icon = suggestion.icon}
			<button
				type="button"
				class="group flex items-center gap-3 rounded-2xl border border-(--border) bg-(--surface)/50 px-4 py-3 text-left text-sm text-(--fg-muted) transition-all hover:-translate-y-0.5 hover:border-(--border-strong) hover:bg-(--surface) hover:text-(--fg)"
				onclick={() => onpick(suggestion.text)}
			>
				<Icon
					class="size-4 shrink-0 text-(--color-accent-2) transition-colors group-hover:text-(--color-accent-3)"
				/>
				<span>{suggestion.text}</span>
			</button>
		{/each}
	</div>
</div>

<style>
	.aura {
		background: conic-gradient(
			from 90deg,
			color-mix(in oklab, var(--color-accent-1) 35%, transparent),
			color-mix(in oklab, var(--color-accent-3) 30%, transparent),
			color-mix(in oklab, var(--color-accent-4) 25%, transparent),
			color-mix(in oklab, var(--color-accent-1) 35%, transparent)
		);
	}
</style>
