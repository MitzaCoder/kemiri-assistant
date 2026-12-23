<script lang="ts">
	import { fade, scale } from 'svelte/transition';
	import { History, RotateCcw } from '@lucide/svelte';
	import { portal } from '#lib/actions/portal';
	import { artifactApi } from '#lib/apps/artifacts/api';
	import type { ArtifactDetail, ArtifactVersion } from '#lib/apps/artifacts/types';
	import { clockTime, fullTime } from '#lib/chat/time';
	import { errorText } from '#lib/errors';
	import { m } from '#lib/paraglide/messages.js';

	/** Every build kept in the folder's git, newest first; restoring makes a new version. */
	let {
		id,
		onclose,
		onrestored
	}: {
		id: string;
		onclose: () => void;
		onrestored: (detail: ArtifactDetail) => void;
	} = $props();

	let versions = $state<ArtifactVersion[]>();
	let error = $state<string>();
	let busy = $state<string>();

	$effect(() => {
		let stale = false;
		void artifactApi
			.versions(id)
			.then(({ versions: list }) => {
				if (!stale) versions = list;
			})
			.catch((err) => {
				if (!stale) error = errorText(err);
			});
		return () => {
			stale = true;
		};
	});

	async function restore(version: ArtifactVersion) {
		busy = version.id;
		error = undefined;
		try {
			await artifactApi.restore(id, version.id);
			const { artifact } = await artifactApi.detail(id);
			onrestored(artifact);
		} catch (err) {
			error = errorText(err);
		} finally {
			busy = undefined;
		}
	}
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />

<div
	use:portal
	class="fixed inset-0 z-50 grid place-items-end bg-black/45 p-3 backdrop-blur-sm sm:place-items-center"
	onclick={(e) => e.target === e.currentTarget && onclose()}
	role="presentation"
	transition:fade={{ duration: 150 }}
>
	<div
		class="mb-[env(safe-area-inset-bottom)] flex max-h-[85dvh] w-full max-w-lg flex-col rounded-3xl border border-(--border) bg-(--bg) p-5 shadow-(--shadow-lg)"
		transition:scale={{ start: 0.96, duration: 180 }}
		role="dialog"
		aria-modal="true"
		aria-labelledby="artifact-versions-title"
	>
		<h2 id="artifact-versions-title" class="flex items-center gap-2 text-lg font-semibold">
			<History class="size-4.5 text-(--color-accent-2)" />
			{m.artifact_versions_title()}
		</h2>
		<p class="mt-1 text-sm text-(--fg-muted)">{m.artifact_versions_intro()}</p>

		<div class="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
			{#if versions}
				{#each versions as version (version.id)}
					<div class="row">
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-medium">
								{version.message || m.artifact_version_untitled()}
							</p>
							<time
								class="text-xs text-(--fg-subtle)"
								datetime={new Date(version.at).toISOString()}
								title={fullTime(version.at)}>{clockTime(version.at)}</time
							>
						</div>
						<button
							type="button"
							class="chip h-8 shrink-0 gap-1.5 px-2.5 text-xs"
							disabled={busy !== undefined}
							onclick={() => restore(version)}
						>
							<RotateCcw class="size-3.5" />
							{m.artifact_restore()}
						</button>
					</div>
				{:else}
					<p class="py-8 text-center text-sm text-(--fg-subtle)">{m.artifact_versions_empty()}</p>
				{/each}
			{:else if !error}
				<p class="shimmer-text py-8 text-center text-sm">{m.artifact_loading()}</p>
			{/if}
		</div>

		{#if error}
			<p class="mt-3 text-sm text-(--danger)" role="alert">{error}</p>
		{/if}
		<div class="mt-4 flex justify-end">
			<button type="button" class="btn" onclick={onclose}>{m.close()}</button>
		</div>
	</div>
</div>

<style>
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	.row:last-child {
		border-bottom: 0;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		border: 1px solid var(--border);
		border-radius: 999px;
	}
	.chip:hover {
		background: var(--surface-2);
	}
	.btn {
		height: 2.5rem;
		padding: 0 1.1rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		font-size: 0.875rem;
		font-weight: 550;
	}
	.btn:hover {
		background: var(--surface-2);
	}
</style>
