<script lang="ts">
	import { offline } from '#lib/offline/store.svelte';
	import { fade, scale } from 'svelte/transition';
	import { Cpu, Globe, TriangleAlert } from '@lucide/svelte';
	import { portal } from '#lib/actions/portal';
	import { artifactApi } from '#lib/apps/artifacts/api';
	import type { ArtifactDetail } from '#lib/apps/artifacts/types';
	import { errorText } from '#lib/errors';
	import { m } from '#lib/paraglide/messages.js';

	/** What an artifact asks for: outside hosts and the refresh, each approved on its own. */
	let {
		detail,
		onclose,
		onupdate
	}: {
		detail: ArtifactDetail;
		onclose: () => void;
		onupdate: (detail: ArtifactDetail) => void;
	} = $props();

	let busy = $state<string>();
	let error = $state<string>();

	async function decide(change: { host?: string; refresh?: boolean }, approved: boolean) {
		const key = change.host ?? 'refresh';
		busy = key;
		error = undefined;
		try {
			const body =
				change.host !== undefined
					? { connect: [{ host: change.host, approved }] }
					: { refresh: approved };
			const { artifact } = await artifactApi.approve(detail.id, body);
			onupdate(artifact);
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
		aria-labelledby="artifact-approvals-title"
	>
		<h2 id="artifact-approvals-title" class="text-lg font-semibold">
			{m.artifact_approvals_title()}
		</h2>
		<p class="mt-1 text-sm text-(--fg-muted)">
			{m.artifact_approvals_intro({ assistant: offline.assistantName })}
		</p>

		<div class="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
			{#each detail.pending.connect as host (host)}
				<div class="row">
					<div class="min-w-0 flex-1">
						<p class="flex items-center gap-1.5 text-sm font-medium">
							<Globe class="size-3.5 shrink-0 text-(--color-accent-2)" />
							<span class="truncate">{host}</span>
						</p>
						<p class="text-xs text-(--fg-subtle)">{m.artifact_connect_hint()}</p>
					</div>
					<div class="flex shrink-0 gap-1.5">
						<button
							type="button"
							class="chip h-8 px-2.5 text-xs"
							disabled={busy === host}
							onclick={() => decide({ host }, false)}>{m.artifact_deny()}</button
						>
						<button
							type="button"
							class="chip on h-8 px-2.5 text-xs"
							disabled={busy === host}
							onclick={() => decide({ host }, true)}>{m.artifact_allow()}</button
						>
					</div>
				</div>
			{/each}

			{#if detail.pending.refresh && detail.refresh}
				<div class="row flex-col items-stretch">
					<div>
						<p class="flex items-center gap-1.5 text-sm font-medium">
							<Cpu class="size-3.5 shrink-0 text-(--color-accent-3)" />
							{m.artifact_refresh_title()}
						</p>
						<p class="text-xs text-(--fg-subtle)">{m.artifact_refresh_hint()}</p>
						<dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
							<dt class="text-(--fg-subtle)">{m.artifact_refresh_schedule()}</dt>
							<dd class="font-mono">{detail.refresh.schedule}</dd>
							{#if detail.refresh.script}
								<dt class="text-(--fg-subtle)">{m.artifact_refresh_script()}</dt>
								<dd class="font-mono">{detail.refresh.script}</dd>
							{/if}
						</dl>
						{#if detail.refresh.scriptSource !== undefined && detail.refresh.scriptSource !== null}
							<p class="mt-2 text-xs text-(--fg-subtle)">
								{m.artifact_refresh_source()}{detail.refresh.scriptTruncated
									? m.artifact_refresh_source_truncated()
									: ''}
							</p>
							<pre
								class="mt-1 max-h-48 overflow-auto rounded-xl bg-(--surface) px-3 py-2 font-mono text-xs leading-relaxed text-(--fg-muted)">{detail
									.refresh.scriptSource}</pre>
						{/if}
						{#if detail.refresh.prompt}
							<p
								class="mt-2 rounded-xl bg-(--surface) px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-(--fg-muted)"
							>
								{detail.refresh.prompt}
							</p>
						{/if}
					</div>
					<div class="mt-3 flex justify-end gap-1.5">
						<button
							type="button"
							class="chip h-8 px-2.5 text-xs"
							disabled={busy === 'refresh'}
							onclick={() => decide({ refresh: false }, false)}>{m.artifact_deny()}</button
						>
						<button
							type="button"
							class="chip on h-8 px-2.5 text-xs"
							disabled={busy === 'refresh'}
							onclick={() => decide({ refresh: true }, true)}>{m.artifact_allow()}</button
						>
					</div>
				</div>
			{/if}
		</div>

		{#if error}
			<p class="mt-3 flex items-start gap-1.5 text-sm text-(--danger)" role="alert">
				<TriangleAlert class="mt-0.5 size-3.5 shrink-0" />{error}
			</p>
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
		padding: 0.625rem 0;
		border-bottom: 1px solid var(--border);
	}
	.row:last-child {
		border-bottom: 0;
	}
	.chip {
		border: 1px solid var(--border);
		border-radius: 999px;
	}
	.chip:hover {
		background: var(--surface-2);
	}
	.chip.on {
		border-color: color-mix(in oklab, var(--color-accent-2) 60%, transparent);
		background: color-mix(in oklab, var(--color-accent-2) 14%, transparent);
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
