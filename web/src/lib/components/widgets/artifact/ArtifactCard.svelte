<script lang="ts">
	import { LoaderCircle, SquareArrowOutUpRight, TriangleAlert } from '@lucide/svelte';
	import { getShell } from '#lib/chat/shell.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { artifactIcon } from '#lib/components/artifacts/icons';
	import type { ArtifactCardData } from './artifact';

	/**
	 * A page the assistant built or checked. Opening it puts it beside the chat; in
	 * the chat's live turn it opens by itself as soon as it builds.
	 */
	let { data, live = false }: { data: ArtifactCardData; live?: boolean } = $props();

	const shell = getShell();
	const Icon = $derived(artifactIcon(data.icon));

	// Opens once per build, not again when the transcript re-renders.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const opened = new Set<string>();
	$effect(() => {
		if (!live || !data.build?.ok) return;
		const key = `${data.id}:${data.build.id}`;
		if (opened.has(key)) return;
		opened.add(key);
		shell.openArtifact(data.id, data.title);
	});

	function open() {
		shell.openArtifact(data.id, data.title);
	}
</script>

<button type="button" class="artifact-card" onclick={open}>
	<span class="icon">
		<Icon class="size-5" />
	</span>
	<span class="min-w-0 flex-1">
		<span class="block truncate text-sm font-semibold">{data.title}</span>
		{#if data.description}
			<span class="line-clamp-2 block text-xs text-(--fg-muted)">{data.description}</span>
		{/if}
		<span class="mt-1 flex items-center gap-1.5 text-xs">
			{#if !data.build}
				<LoaderCircle class="size-3.5 animate-spin text-(--color-accent-2)" />
				<span class="text-(--fg-subtle)">{m.artifact_building()}</span>
			{:else if data.build.ok}
				<span class="text-(--success)">{m.artifact_ready()}</span>
			{:else}
				<TriangleAlert class="size-3.5 text-(--danger)" />
				<span class="text-(--danger)">
					{data.errors ? m.artifact_errors({ count: data.errors }) : m.artifact_build_failed()}
				</span>
			{/if}
		</span>
	</span>
	<span class="open">
		<SquareArrowOutUpRight class="size-4" />
		{m.artifact_open()}
	</span>
</button>

<style>
	.artifact-card {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		width: 100%;
		border: 1px solid var(--border);
		border-radius: 1.25rem;
		background: var(--surface);
		padding: 0.875rem 1rem;
		text-align: left;
		transition:
			border-color 0.15s,
			background 0.15s;
	}
	.artifact-card:hover {
		border-color: color-mix(in oklab, var(--color-accent-2) 55%, transparent);
		background: var(--surface-2);
	}
	.icon {
		display: grid;
		flex-shrink: 0;
		place-items: center;
		width: 2.5rem;
		height: 2.5rem;
		border-radius: 0.875rem;
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 12%, transparent);
	}
	.open {
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		gap: 0.375rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		padding: 0.375rem 0.75rem;
		font-size: 0.75rem;
		font-weight: 550;
		color: var(--fg-muted);
	}
</style>
