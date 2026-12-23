<script lang="ts">
	import type { Snippet } from 'svelte';
	import { image as imageSrc } from '../runtime/index';

	interface Props {
		title: string;
		subtitle?: string;
		/** A `public/` path or a remote URL; a remote one goes through `image()`. */
		image?: string;
		price?: string;
		badges?: Snippet;
		/** Definition-list rows, e.g. CPU, RAM, storage. */
		rows?: Snippet;
		/** Favourite, comment count, open. */
		actions?: Snippet;
		onopen?: () => void;
		class?: string;
	}

	let {
		title,
		subtitle,
		image,
		price,
		badges,
		rows,
		actions,
		onopen,
		class: className = ''
	}: Props = $props();
</script>

<article class="kemiri-assistant-card flex gap-2.5 p-2.5 {className}">
	{#if image}
		<img
			src={imageSrc(image)}
			alt=""
			loading="lazy"
			class="border-line h-20 w-24 shrink-0 rounded-lg border object-cover"
		/>
	{/if}
	<div class="min-w-0 flex-1">
		<button type="button" class="block w-full text-left" onclick={onopen}>
			<span class="text-fg line-clamp-2 text-[0.8125rem] leading-snug font-medium">{title}</span>
			{#if subtitle}
				<span class="text-subtle mt-0.5 block truncate text-xs">{subtitle}</span>
			{/if}
		</button>
		{#if price}
			<p class="kemiri-assistant-num mt-1 text-base leading-none font-semibold text-accent-2">
				{price}
			</p>
		{/if}
		{#if badges}
			<div class="mt-1 flex flex-wrap gap-1">{@render badges()}</div>
		{/if}
		{#if rows}
			<dl class="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[0.6875rem]">{@render rows()}</dl>
		{/if}
	</div>
	{#if actions}
		<div class="flex shrink-0 flex-col items-center gap-1">{@render actions()}</div>
	{/if}
</article>
