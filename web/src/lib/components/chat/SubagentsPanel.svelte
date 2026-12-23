<script lang="ts">
	import { untrack } from 'svelte';
	import { ChevronRight, NotebookText } from '@lucide/svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { subagentViews } from '#lib/chat/subagents';
	import type { SubagentInfo, SubagentStatus } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';
	import ChildTranscript from './ChildTranscript.svelte';
	import SubagentStatusIcon from './SubagentStatusIcon.svelte';

	let {
		subagents,
		waiting = new Set<string>(),
		modelName,
		chat,
		online,
		cwd,
		notes = [],
		initialExpanded
	}: {
		subagents: SubagentInfo[];
		/** Child ids a guard question waits on, so the panel marks them. */
		waiting?: ReadonlySet<string>;
		modelName: (provider: string, id: string) => string;
		/** The parent chat, to fetch a child's transcript. */
		chat?: string;
		online: boolean;
		cwd?: string;
		notes?: string[];
		/** The child to show expanded, for a first render or a test. */
		initialExpanded?: string;
	} = $props();

	const views = $derived(subagentViews(subagents, waiting));
	const statusLabel: Record<SubagentStatus, () => string> = {
		running: m.tool_running,
		done: m.tool_done,
		failed: m.tool_failed,
		stopped: m.stopped,
		interrupted: m.subagent_interrupted
	};
	// The prop is only the starting state; the user opens and closes children from here on.
	let expandedId = $state<string | undefined>(untrack(() => initialExpanded));
	let transcriptId = $state<string>();
	const transcript = $derived(views.find((view) => view.id === transcriptId));

	/** `provider/model` shortened through the catalog's name. */
	function model(ref: string): string {
		const at = ref.indexOf('/');
		return at === -1 ? ref : modelName(ref.slice(0, at), ref.slice(at + 1));
	}
</script>

{#if views.length}
	<div
		class="subagents my-2 overflow-hidden rounded-2xl border border-(--border) bg-(--surface)/50"
	>
		<p class="section-label">{m.subagents()}</p>
		<ul>
			{#each views as child (child.id)}
				<li data-status={child.status} data-waiting={child.waiting}>
					<button
						type="button"
						class="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-(--surface-2)/60"
						onclick={() => (expandedId = expandedId === child.id ? undefined : child.id)}
						aria-expanded={expandedId === child.id}
					>
						<SubagentStatusIcon
							status={child.status}
							waiting={child.waiting}
							label={statusLabel[child.status]()}
						/>
						<span class="hidden shrink-0 text-xs text-(--fg-subtle) sm:inline"
							>{statusLabel[child.status]()}</span
						>
						<span class="flex min-w-0 flex-1 items-baseline gap-2">
							<span class="shrink-0 font-mono text-xs text-(--fg-subtle)">{child.id}</span>
							<span class="truncate text-[0.8125rem] font-semibold">{child.title}</span>
						</span>
						{#if child.currentTool}
							<span class="hidden shrink-0 font-mono text-xs text-(--fg-muted) sm:inline"
								>{child.currentTool}</span
							>
						{/if}
						{#if child.waiting}
							<span class="shrink-0 text-xs font-medium text-(--warning)"
								>{m.subagent_waiting()}</span
							>
						{/if}
						<span class="shrink-0 text-xs text-(--fg-subtle)">{child.workingTime}</span>
						<span class="hidden shrink-0 text-xs text-(--fg-subtle) md:inline"
							>{model(child.model)}/{child.thinking}</span
						>
						<ChevronRight
							class="size-3.5 shrink-0 text-(--fg-subtle) transition-transform {expandedId ===
							child.id
								? 'rotate-90'
								: ''}"
						/>
					</button>

					{#if expandedId === child.id}
						<div class="border-t border-(--border) bg-(--bg)/30 px-3.5 py-3">
							<p class="section-label">{m.subagent_task()}</p>
							<p class="mb-2 text-sm break-words whitespace-pre-wrap">{child.task}</p>

							<p class="section-label">{m.subagent_activity()}</p>
							<pre class="activity">{child.activity.join('\n') || '…'}</pre>

							{#if child.error}
								<p class="section-label">{m.tool_error()}</p>
								<p class="mb-2 text-sm break-words text-(--danger)">{child.error}</p>
							{/if}

							{#if child.result}
								<p class="section-label">{m.subagent_result()}</p>
								<div class="result"><Markdown source={child.result} /></div>
							{/if}

							{#if chat && online && child.status !== 'interrupted'}
								<button
									type="button"
									class="mt-2 flex items-center gap-1.5 text-xs font-medium text-(--color-accent-2)"
									onclick={() => (transcriptId = child.id)}
								>
									<NotebookText class="size-3.5" />
									{m.subagent_transcript()}
								</button>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
{/if}

{#if chat && transcript}
	<ChildTranscript
		{chat}
		child={transcript}
		{cwd}
		{notes}
		{modelName}
		onclose={() => (transcriptId = undefined)}
	/>
{/if}

<style>
	.section-label {
		padding: 0.375rem 0 0.125rem;
		font-size: 0.6875rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.subagents > .section-label {
		padding: 0.375rem 0.875rem 0;
	}
	.activity {
		max-height: 14rem;
		overflow: auto;
		margin: 0 0 0.5rem;
		font-family: var(--font-mono);
		font-size: 0.75rem;
		line-height: 1.6;
		white-space: pre-wrap;
		word-break: break-word;
		color: var(--fg-muted);
	}
	.result :global(.md) {
		font-size: 0.8125rem;
	}
	[data-status='failed'] .section-label:first-of-type {
		color: var(--danger);
	}
</style>
