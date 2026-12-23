<script lang="ts">
	import { TriangleAlert } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { artifactIcon } from '#lib/components/artifacts/icons';
	import type { ArtifactCardData } from './artifact';

	/** The folded artifact card: its icon and title, and whether it builds. */
	let { data }: { data: ArtifactCardData } = $props();

	const Icon = $derived(artifactIcon(data.icon));
</script>

<span class="widget-tile artifact-tile">
	<span class="icon" class:bad={data.build && !data.build.ok}>
		<Icon class="size-5" />
	</span>
	<span class="min-w-0 flex-1">
		<span class="block truncate text-sm font-semibold">{data.title}</span>
		<span class="flex items-center gap-1 text-xs">
			{#if data.build && !data.build.ok}
				<TriangleAlert class="size-3.5 text-(--danger)" />
				<span class="text-(--danger)">{m.artifact_build_failed()}</span>
			{:else if data.build}
				<span class="text-(--success)">{m.artifact_ready()}</span>
			{:else}
				<span class="text-(--fg-subtle)">{m.artifact_building()}</span>
			{/if}
		</span>
	</span>
</span>

<style>
	.artifact-tile {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		padding: 0.75rem 0.875rem;
	}
	.icon {
		display: grid;
		flex-shrink: 0;
		place-items: center;
		width: 2.25rem;
		height: 2.25rem;
		border-radius: 0.75rem;
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 12%, transparent);
	}
	.icon.bad {
		color: var(--danger);
		background: color-mix(in oklab, var(--danger) 12%, transparent);
	}
</style>
