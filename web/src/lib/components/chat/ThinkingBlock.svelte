<script lang="ts">
	import { slide } from 'svelte/transition';
	import { Brain, ChevronRight } from '@lucide/svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import type { ThinkingContent } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';

	let { block, active = false }: { block: ThinkingContent; active?: boolean } = $props();

	let open = $state(false);
	const text = $derived(block.thinking.trim());
	/** While collapsed and thinking, show the tail of the reasoning as a live preview. */
	const preview = $derived(text.split('\n').filter(Boolean).slice(-2).join(' '));
</script>

<div class="my-1.5">
	<button
		type="button"
		class="group flex max-w-full items-center gap-1.5 rounded-full py-1 pr-2 text-[0.8125rem] text-(--fg-subtle) transition-colors hover:text-(--fg)"
		onclick={() => (open = !open)}
		aria-expanded={open}
		disabled={!text && !block.redacted}
	>
		<Brain class="size-3.5 shrink-0 {active ? 'text-(--color-accent-3)' : ''}" />
		{#if active}
			<span class="shimmer-text font-medium">{m.thinking()}</span>
		{:else}
			<span class="font-medium">{block.redacted ? m.thinking_redacted() : m.thought()}</span>
		{/if}
		{#if text}
			<ChevronRight class="size-3.5 shrink-0 transition-transform {open ? 'rotate-90' : ''}" />
		{/if}
	</button>

	{#if open && text}
		<div
			class="mt-1 ml-1.5 border-l-2 border-(--border) pl-4 text-(--fg-muted)"
			transition:slide={{ duration: 180 }}
		>
			<Markdown source={text} streaming={active} class="text-[0.9rem]" />
		</div>
	{:else if active && preview}
		<p
			class="mt-0.5 ml-5 line-clamp-2 text-[0.8125rem] leading-relaxed text-(--fg-subtle)/80 italic"
		>
			{preview}
		</p>
	{/if}
</div>
