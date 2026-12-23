<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		/** Tighter padding for a list of rows. */
		dense?: boolean;
		/** A hoverable card (a comparison result, a place). */
		interactive?: boolean;
		as?: 'div' | 'article' | 'li';
		class?: string;
		children: Snippet;
	}

	let {
		dense = false,
		interactive = false,
		as = 'div',
		class: className = '',
		children
	}: Props = $props();
</script>

<svelte:element
	this={as}
	class="kemiri-assistant-card overflow-hidden {dense ? 'p-2.5' : 'p-3.5'} {interactive
		? 'transition-shadow hover:shadow-[var(--shadow-lg)]'
		: ''} {className}"
>
	{@render children()}
</svelte:element>
