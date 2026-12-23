<script lang="ts">
	import { resolve } from '$app/paths';
	import { ArrowRight, Boxes, Clock, ShieldAlert, TriangleAlert } from '@lucide/svelte';
	import { artifactApi } from '#lib/apps/artifacts/api';
	import { primeArtifactFrames } from '#lib/apps/artifacts/offline';
	import type { ArtifactSummary } from '#lib/apps/artifacts/types';
	import { clockTime } from '#lib/chat/time';
	import Orb from '#lib/components/Orb.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import { errorText } from '#lib/errors';
	import { offline } from '#lib/offline/store.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { artifactIcon } from './icons';

	/** The pages the assistant built, newest first; the server's list, or the browser's copy offline. */
	let list = $state<ArtifactSummary[]>();
	let error = $state<string>();

	async function load() {
		try {
			const artifacts = (await artifactApi.list()).artifacts;
			list = artifacts;
			error = undefined;
			// Keep each artifact's built page for read-only offline.
			void primeArtifactFrames(artifacts);
		} catch (err) {
			if (!list) list = offline.artifacts;
			error = errorText(err);
		}
	}

	$effect(() => {
		void load();
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void load();
		}, 30_000);
		return () => clearInterval(timer);
	});

	$effect(() => {
		document.title = `${m.artifacts()} · Kemiri Assistant`;
	});

	const pending = (a: ArtifactSummary) => a.pending.connect.length + (a.pending.refresh ? 1 : 0);
</script>

<div class="flex h-full min-w-0 flex-col">
	<PageHeader title={m.artifacts()} />

	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-2 pb-8 sm:px-6">
			<p class="text-sm text-(--fg-muted)">
				{m.artifacts_intro({ assistant: offline.assistantName })}
			</p>
			{#if list}
				{#each list as artifact (artifact.id)}
					{@const Icon = artifactIcon(artifact.icon)}
					<a
						class="artifact"
						href={resolve('/(chat)/artifacts/[id]', { id: artifact.id })}
						title={artifact.title}
					>
						<span class="icon">
							<Icon class="size-5" />
						</span>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-sm font-semibold">{artifact.title}</span>
							{#if artifact.description}
								<span class="line-clamp-2 block text-xs text-(--fg-muted)"
									>{artifact.description}</span
								>
							{/if}
							<span class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
								<span class="flex items-center gap-1 text-(--fg-subtle)">
									<Clock class="size-3" />{clockTime(artifact.updatedAt)}
								</span>
								{#if artifact.build && !artifact.build.ok}
									<span class="flex items-center gap-1 text-(--danger)">
										<TriangleAlert class="size-3" />{m.artifact_build_failed()}
									</span>
								{:else if artifact.build}
									<span class="text-(--success)">{m.artifact_ready()}</span>
								{:else}
									<span class="text-(--fg-subtle)">{m.artifact_not_built()}</span>
								{/if}
								{#if pending(artifact) > 0}
									<span class="flex items-center gap-1 text-(--warning)">
										<ShieldAlert class="size-3" />{m.artifact_pending({ count: pending(artifact) })}
									</span>
								{/if}
							</span>
						</span>
						<ArrowRight class="size-4 shrink-0 text-(--fg-subtle)" />
					</a>
				{:else}
					<div class="flex flex-col items-center gap-3 py-12 text-center text-(--fg-subtle)">
						<Boxes class="size-8" />
						<p class="text-sm">{m.artifacts_empty({ assistant: offline.assistantName })}</p>
					</div>
				{/each}
			{:else if error && offline.artifacts === undefined}
				<p class="text-sm text-(--danger)" role="alert">
					{m.artifacts_failed({ error })}
				</p>
			{:else}
				<div class="flex justify-center py-12"><Orb size={32} active /></div>
			{/if}
		</div>
	</div>
</div>

<style>
	.artifact {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		border: 1px solid var(--border);
		border-radius: 1.25rem;
		background: var(--surface);
		padding: 0.875rem 1rem;
		transition:
			border-color 0.15s,
			background 0.15s;
	}
	.artifact:hover {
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
</style>
