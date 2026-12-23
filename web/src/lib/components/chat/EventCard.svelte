<script lang="ts">
	import { imageSrc } from '#lib/chat/images';
	import { slide } from 'svelte/transition';
	import {
		Archive,
		ChevronRight,
		GitBranch,
		Puzzle,
		Settings2,
		Terminal,
		Users,
		Wrench
	} from '@lucide/svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import CodeBlock from '#lib/components/markdown/CodeBlock.svelte';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import type { TranscriptItem } from '#lib/chat/transcript';
	import { resultImages, resultText } from '#lib/chat/tools';
	import { SUBAGENT_RESULTS } from '#lib/pi/subagents';
	import { m } from '#lib/paraglide/messages.js';

	type Item = Exclude<TranscriptItem, { kind: 'user' } | { kind: 'turn' }>;
	let { item }: { item: Item } = $props();

	let open = $state(false);

	function contentText(content: string | { type: string; text?: string }[]): string {
		return typeof content === 'string'
			? content
			: content
					.filter((c) => c.type === 'text')
					.map((c) => c.text ?? '')
					.join('\n');
	}

	const compact = new Intl.NumberFormat(undefined, { notation: 'compact' });
</script>

{#snippet header(Icon: typeof Terminal, title: string, detail?: string)}
	<button
		type="button"
		class="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-(--surface-2)/60"
		onclick={() => (open = !open)}
		aria-expanded={open}
	>
		<span
			class="grid size-7 shrink-0 place-items-center rounded-lg bg-(--surface-2) text-(--fg-muted)"
		>
			<Icon class="size-3.5" />
		</span>
		<span class="flex min-w-0 flex-1 items-baseline gap-2">
			<span class="shrink-0 text-[0.8125rem] font-semibold">{title}</span>
			{#if detail}<span class="truncate font-mono text-xs text-(--fg-muted)">{detail}</span>{/if}
		</span>
		<ChevronRight
			class="size-3.5 shrink-0 text-(--fg-subtle) transition-transform {open ? 'rotate-90' : ''}"
		/>
	</button>
{/snippet}

<div
	class="animate-rise overflow-hidden rounded-2xl border border-dashed border-(--border-strong) bg-(--surface)/40"
>
	{#if item.kind === 'bash'}
		{@const msg = item.message}
		{@render header(
			Terminal,
			m.bash_execution(),
			`$ ${msg.command}${msg.exitCode ? ` · exit ${msg.exitCode}` : ''}${msg.cancelled ? ` · ${m.stopped()}` : ''}`
		)}
		{#if open}
			<div class="border-t border-(--border)" transition:slide={{ duration: 180 }}>
				<CodeBlock code={msg.command} lang="bash" bare />
				<div class="flex justify-end px-1.5"><CopyButton text={msg.output} /></div>
				<pre
					class="max-h-96 overflow-auto px-3.5 pb-3 font-mono text-[0.78rem] leading-relaxed whitespace-pre-wrap text-(--fg-muted)">{msg.output}</pre>
				{#if msg.excludeFromContext}
					<p class="px-3.5 pb-2.5 text-xs text-(--fg-subtle) italic">{m.bash_excluded()}</p>
				{/if}
			</div>
		{/if}
	{:else if item.kind === 'custom'}
		{@const msg = item.message}
		{@const subagentResults = msg.customType === SUBAGENT_RESULTS}
		<div class="flex items-center gap-2 px-3.5 pt-2.5 text-xs font-semibold text-(--fg-subtle)">
			{#if subagentResults}
				<Users class="size-3.5 text-(--color-accent-2)" />
				{m.subagent_results()}
			{:else}
				<Puzzle class="size-3.5 text-(--color-accent-3)" />
				{msg.customType}
			{/if}
		</div>
		<div class="px-3.5 pt-1 pb-3">
			<Markdown source={contentText(msg.content)} />
			{#if typeof msg.content !== 'string'}
				{#each resultImages(msg.content) as image, i (i)}
					<img class="mt-2 max-h-80 rounded-xl" src={imageSrc(image)} alt="" />
				{/each}
			{/if}
		</div>
	{:else if item.kind === 'summary'}
		{@const msg = item.message}
		{@render header(
			msg.role === 'compactionSummary' ? Archive : GitBranch,
			msg.role === 'compactionSummary' ? m.compaction_summary() : m.branch_summary(),
			msg.role === 'compactionSummary'
				? m.compaction_tokens({ tokens: compact.format(msg.tokensBefore) })
				: undefined
		)}
		{#if open}
			<div class="border-t border-(--border) px-3.5 py-3" transition:slide={{ duration: 180 }}>
				<Markdown source={msg.summary} />
			</div>
		{/if}
	{:else if item.kind === 'system'}
		{@const msg = item.message}
		{@const added = msg.toolsAdded?.map((t) => t.name) ?? []}
		{@const removed =
			msg.toolsRemoved?.map((t) =>
				typeof t === 'string' ? t : ((t as { name?: string }).name ?? '?')
			) ?? []}
		<div class="flex items-center gap-2 px-3.5 py-2 text-xs text-(--fg-subtle)">
			<Settings2 class="size-3.5" />
			<span>{m.tools_changed()}</span>
			{#each added as name (name)}<span class="font-mono text-(--success)">+{name}</span>{/each}
			{#each removed as name (name)}<span class="font-mono text-(--danger)">−{name}</span>{/each}
		</div>
	{:else if item.kind === 'toolResult'}
		{@const msg = item.message}
		{@render header(Wrench, msg.toolName, resultText(msg.content).split('\n')[0])}
		{#if open}
			<pre
				class="max-h-96 overflow-auto border-t border-(--border) px-3.5 py-3 font-mono text-[0.78rem] whitespace-pre-wrap text-(--fg-muted)"
				transition:slide={{ duration: 180 }}>{resultText(msg.content)}</pre>
		{/if}
	{:else}
		{@render header(Puzzle, item.message.role)}
		{#if open}
			<div class="border-t border-(--border)" transition:slide={{ duration: 180 }}>
				<CodeBlock code={JSON.stringify(item.message, null, 2)} lang="json" bare />
			</div>
		{/if}
	{/if}
</div>
