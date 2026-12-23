<script lang="ts">
	import { Check, CircleStop, LoaderCircle, ShieldAlert, X } from '@lucide/svelte';
	import type { NestedCallView } from '#lib/chat/nested';
	import { toolIcon } from '#lib/chat/tools';
	import { duration } from '#lib/chat/time';
	import { m } from '#lib/paraglide/messages.js';

	let { calls }: { calls: NestedCallView[] } = $props();

	const label: Record<NestedCallView['status'], () => string> = {
		running: m.tool_running,
		done: m.tool_done,
		error: m.tool_failed,
		waiting: m.nested_waiting,
		unfinished: m.nested_unfinished
	};
</script>

{#if calls.length}
	<div class="nested my-2 overflow-hidden rounded-2xl border border-(--border) bg-(--surface)/40">
		<p class="section-label">{m.nested_calls()}</p>
		<ul>
			{#each calls as call (call.id)}
				{@const Icon = toolIcon(call.name)}
				<li
					class="nested-row"
					data-status={call.status}
					style="padding-left: calc(0.75rem + {call.depth} * 1rem)"
				>
					<Icon class="size-3.5 shrink-0 text-(--fg-subtle)" />
					<span class="shrink-0 font-mono text-xs font-semibold">{call.name}</span>
					{#if call.summary}
						<span class="min-w-0 flex-1 truncate font-mono text-xs text-(--fg-muted)"
							>{call.summary}</span
						>
					{:else}
						<span class="min-w-0 flex-1"></span>
					{/if}
					{#if call.durationMs !== undefined && call.status !== 'running' && call.status !== 'waiting'}
						<span class="shrink-0 text-[0.6875rem] text-(--fg-subtle)"
							>{duration(call.durationMs)}</span
						>
					{/if}
					<span class="flex shrink-0 items-center gap-1 text-xs" title={label[call.status]()}>
						{#if call.status === 'running'}
							<LoaderCircle class="size-3.5 animate-spin text-(--color-accent-2)" />
						{:else if call.status === 'waiting'}
							<ShieldAlert class="size-3.5 text-(--warning)" />
						{:else if call.status === 'done'}
							<Check class="size-3.5 text-(--success)" />
						{:else if call.status === 'error'}
							<X class="size-3.5 text-(--danger)" />
						{:else}
							<CircleStop class="size-3.5 text-(--fg-subtle)" />
						{/if}
						{#if call.status === 'waiting'}
							<span class="hidden text-(--warning) sm:inline">{m.nested_waiting()}</span>
						{/if}
					</span>
				</li>
				{#if call.error}
					<p class="nested-error" style="margin-left: calc(2.25rem + {call.depth} * 1rem)">
						{call.error}
					</p>
				{/if}
			{/each}
		</ul>
	</div>
{/if}

<style>
	.section-label {
		padding: 0.375rem 0.75rem 0;
		font-size: 0.6875rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.nested-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding-top: 0.25rem;
		padding-bottom: 0.25rem;
		padding-right: 0.75rem;
	}
	.nested-row[data-status='waiting'] {
		background: color-mix(in oklab, var(--warning) 8%, transparent);
	}
	.nested-error {
		padding-right: 0.75rem;
		padding-bottom: 0.25rem;
		font-size: 0.75rem;
		color: var(--danger);
		overflow-wrap: anywhere;
	}
</style>
