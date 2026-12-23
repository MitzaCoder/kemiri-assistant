<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		icon?: Snippet;
		title: string;
		hint?: string;
		class?: string;
		children?: Snippet;
	}

	let { icon, title, hint, class: className = '', children }: Props = $props();
</script>

<div
	class="kemiri-assistant-card flex flex-col items-center gap-2 px-6 py-10 text-center {className}"
>
	{#if icon}
		<div class="text-subtle">{@render icon()}</div>
	{/if}
	<p class="text-fg text-sm font-medium">{title}</p>
	{#if hint}
		<p class="text-subtle max-w-xs text-xs">{hint}</p>
	{/if}
	{#if children}
		<div class="mt-1">{@render children()}</div>
	{/if}
</div>
