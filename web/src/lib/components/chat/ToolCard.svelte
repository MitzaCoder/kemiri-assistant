<script lang="ts">
	import { imageSrc } from '#lib/chat/images';
	import { slide } from 'svelte/transition';
	import { resolve } from '$app/paths';
	import {
		Check,
		ChevronRight,
		LoaderCircle,
		NotebookText,
		ShieldCheck,
		X,
		CircleStop
	} from '@lucide/svelte';
	import { guardNoteOf } from '#lib/chat/guard';
	import CodeBlock from '#lib/components/markdown/CodeBlock.svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import {
		langFromPath,
		resultImages,
		resultText,
		shortPath,
		splitNotice,
		TASK_EDIT_TOOLS,
		toolIcon,
		toolSummary
	} from '#lib/chat/tools';
	import { encodeNotePath, notePathOf } from '#lib/notes/paths';
	import type { RunningTool, ToolCall, ToolResultMessage } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';
	import { stripWidgetLines } from '#lib/widgets/protocol';
	import DiffView from './DiffView.svelte';

	let {
		call,
		result,
		running,
		streaming = false,
		cwd,
		notes = []
	}: {
		call: ToolCall;
		result?: ToolResultMessage;
		running?: RunningTool;
		/** The assistant message is still streaming (arguments may be incomplete). */
		streaming?: boolean;
		cwd?: string;
		/** The notes vault's names: reads and edits of a note link to it. */
		notes?: string[];
	} = $props();

	const NOTE_TOOLS = new Set(['read', 'edit', 'write']);

	type Status = 'preparing' | 'running' | 'done' | 'error' | 'interrupted';

	const status: Status = $derived(
		result
			? result.isError
				? 'error'
				: 'done'
			: running
				? 'running'
				: streaming
					? 'preparing'
					: 'interrupted'
	);

	let open = $state(false);
	let touched = false;
	// Failed calls open by default, until the user decides otherwise.
	$effect(() => {
		if (status === 'error' && !touched) open = true;
	});

	const args = $derived(call.arguments ?? {});
	const Icon = $derived(toolIcon(call.name));
	const summary = $derived(toolSummary(call.name, args, cwd));
	const content = $derived(result?.content ?? running?.partialResult?.content);
	// Widget lines only reach the browser in partial output; finished results no longer have them.
	const output = $derived(splitNotice(stripWidgetLines(resultText(content))));
	const images = $derived(resultImages(content));
	const path = $derived(typeof args.path === 'string' ? args.path : undefined);
	const note = $derived(
		NOTE_TOOLS.has(call.name) && path && status !== 'error' && status !== 'preparing'
			? notePathOf(path, notes)
			: undefined
	);
	const diff = $derived(
		(result?.details as { diff?: unknown } | undefined)?.diff as string | undefined
	);
	// What the command checker said the call does, before it ran.
	const guard = $derived(guardNoteOf(result?.details));
	const edits = $derived(
		Array.isArray(args.edits) ? (args.edits as { oldText?: string; newText?: string }[]) : []
	);

	/** The settings a schedule_task/update_task call sets, besides the prompt. */
	const taskFields = $derived.by(() => {
		if (!TASK_EDIT_TOOLS.has(call.name)) return [];
		const fields: [string, string][] = [];
		if (typeof args.title === 'string') fields.push([m.task_title(), args.title]);
		if (typeof args.at === 'string') fields.push([m.task_once(), args.at]);
		if (typeof args.cron === 'string') fields.push([m.task_cron(), args.cron]);
		if (args.chat === 'this' || args.chat === 'new')
			fields.push([
				m.task_chat(),
				args.chat === 'this' ? m.task_runs_in_chat() : m.task_runs_new_chat()
			]);
		if (typeof args.enabled === 'boolean')
			fields.push([m.task_enabled(), args.enabled ? m.yes() : m.no()]);
		if (typeof args.id === 'string') fields.push(['ID', args.id]);
		return fields;
	});

	const label: Record<Status, () => string> = {
		preparing: m.tool_preparing,
		running: m.tool_running,
		done: m.tool_done,
		error: m.tool_failed,
		interrupted: m.tool_interrupted
	};
</script>

<div
	class="tool my-2 overflow-hidden rounded-2xl border border-(--border) bg-(--surface)/60"
	data-status={status}
>
	<div class="flex items-center">
		<button
			type="button"
			class="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-(--surface-2)/60"
			onclick={() => {
				touched = true;
				open = !open;
			}}
			aria-expanded={open}
		>
			<span class="tool-icon grid size-7 shrink-0 place-items-center rounded-lg">
				<Icon class="size-3.5" />
			</span>
			<span class="flex min-w-0 flex-1 items-baseline gap-2">
				<span class="shrink-0 text-[0.8125rem] font-semibold">{call.name || '…'}</span>
				<span class="truncate font-mono text-xs text-(--fg-muted)">{summary}</span>
			</span>
			<span
				class="flex shrink-0 items-center gap-1.5 text-xs text-(--fg-subtle)"
				title={label[status]()}
			>
				{#if status === 'preparing' || status === 'running'}
					<LoaderCircle class="size-3.5 animate-spin text-(--color-accent-2)" />
				{:else if status === 'done'}
					<Check class="size-3.5 text-(--success)" />
				{:else if status === 'error'}
					<X class="size-3.5 text-(--danger)" />
				{:else}
					<CircleStop class="size-3.5" />
				{/if}
				<span class="hidden sm:inline">{label[status]()}</span>
				<ChevronRight class="size-3.5 transition-transform {open ? 'rotate-90' : ''}" />
			</span>
		</button>
		{#if note}
			<a
				href={resolve('/(chat)/notes/[...path]', { path: encodeNotePath(note) })}
				class="icon-btn mr-2 shrink-0"
				aria-label={m.note_open()}
				title={m.note_open()}
			>
				<NotebookText class="size-3.5" />
			</a>
		{/if}
	</div>
	{#if guard}
		<p
			class="flex items-start gap-1.5 px-3.5 pb-2 text-xs text-(--fg-muted)"
			title={guard.asked ? m.guard_checked_asked() : m.guard_checked()}
		>
			<ShieldCheck class="mt-px size-3.5 shrink-0 text-(--color-accent-2)" />
			<span class="min-w-0 wrap-anywhere" class:line-clamp-2={!open}>{guard.explanation}</span>
		</p>
	{/if}

	{#if open}
		<div class="border-t border-(--border) bg-(--bg)/40" transition:slide={{ duration: 180 }}>
			{#if call.name === 'bash'}
				<div class="section-label">
					<span>{m.tool_command()}</span>
					<CopyButton text={String(args.command ?? '')} />
				</div>
				<CodeBlock
					code={String(args.command ?? '')}
					lang="bash"
					bare
					streaming={status === 'preparing'}
				/>
			{:else if call.name === 'edit'}
				{#if diff}
					<DiffView {diff} />
				{:else}
					{#each edits as edit, i (i)}
						<div class="section-label"><span>{m.tool_edit_n({ n: i + 1 })}</span></div>
						<DiffView
							diff={[
								...(edit.oldText ?? '').split('\n').map((l) => `- ${l}`),
								...(edit.newText ?? '').split('\n').map((l) => `+ ${l}`)
							].join('\n')}
						/>
					{/each}
				{/if}
			{:else if call.name === 'write'}
				<div class="section-label">
					<span>{shortPath(path ?? '', cwd)}</span>
					<CopyButton text={String(args.content ?? '')} />
				</div>
				<div class="max-h-96 overflow-auto">
					<CodeBlock
						code={String(args.content ?? '')}
						lang={langFromPath(path)}
						bare
						streaming={status === 'preparing'}
					/>
				</div>
			{:else if TASK_EDIT_TOOLS.has(call.name)}
				{#if taskFields.length}
					<dl class="task-fields">
						{#each taskFields as [name, value] (name)}
							<dt>{name}</dt>
							<dd>{value}</dd>
						{/each}
					</dl>
				{/if}
				{#if typeof args.prompt === 'string'}
					<div class="section-label">
						<span>{m.task_prompt()}</span>
						<CopyButton text={args.prompt} />
					</div>
					<div class="task-prompt max-h-96 overflow-auto px-3.5 pb-3">
						<Markdown source={args.prompt} streaming={status === 'preparing'} />
					</div>
				{/if}
			{:else if call.name !== 'read'}
				<div class="section-label"><span>{m.tool_arguments()}</span></div>
				<CodeBlock code={JSON.stringify(args, null, 2)} lang="json" bare />
			{/if}

			{#if content && call.name !== 'write' && (call.name !== 'edit' || status === 'error')}
				{#if output.body}
					<div class="section-label">
						<span>{status === 'error' ? m.tool_error() : m.tool_output()}</span>
						<CopyButton text={output.body} />
					</div>
					<div class="max-h-96 overflow-auto" class:error={status === 'error'}>
						{#if call.name === 'read' && status !== 'error'}
							<CodeBlock code={output.body} lang={langFromPath(path)} bare />
						{:else}
							<pre class="output">{output.body}</pre>
						{/if}
					</div>
				{/if}
				{#each images as image, i (i)}
					<img
						class="m-3 max-h-80 rounded-xl border border-(--border)"
						src={imageSrc(image)}
						alt=""
					/>
				{/each}
				{#if output.notice}
					<p class="px-3.5 pb-2.5 text-xs text-(--fg-subtle) italic">{output.notice}</p>
				{/if}
			{:else if status === 'running'}
				<p class="shimmer-text px-3.5 py-2.5 text-xs">{m.tool_running()}…</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	.tool-icon {
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 12%, transparent);
	}
	[data-status='error'] .tool-icon {
		color: var(--danger);
		background: color-mix(in oklab, var(--danger) 12%, transparent);
	}
	.section-label {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.375rem 0.375rem 0 0.875rem;
		font-size: 0.6875rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.task-fields {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.25rem 0.875rem;
		padding: 0.625rem 0.875rem 0.25rem;
		font-size: 0.8125rem;
	}
	.task-fields dt {
		color: var(--fg-subtle);
	}
	.task-fields dd {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.task-prompt :global(.md) {
		font-size: 0.875rem;
		line-height: 1.65;
	}
	.task-prompt :global(.md :is(h1, h2, h3, h4)) {
		margin: 0.5em 0 0.25em;
		font-size: 0.9375rem;
	}
	.output {
		margin: 0;
		padding: 0.5rem 0.875rem 0.875rem;
		font-family: var(--font-mono);
		font-size: 0.78rem;
		line-height: 1.6;
		white-space: pre-wrap;
		word-break: break-word;
		color: var(--fg-muted);
	}
	.error .output {
		color: var(--danger);
	}
</style>
