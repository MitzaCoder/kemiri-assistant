<script lang="ts" generics="T">
	import { flip } from 'svelte/animate';
	import type { Snippet } from 'svelte';

	interface Props {
		items: T[];
		/** A stable id per item, so a re-sort animates instead of redrawing. */
		key: (item: T) => string;
		columns?: 1 | 2 | 3;
		class?: string;
		children: Snippet<[T]>;
	}

	let { items, key, columns = 2, class: className = '', children }: Props = $props();

	const grids: Record<1 | 2 | 3, string> = {
		1: 'grid-cols-1',
		2: 'grid-cols-1 sm:grid-cols-2',
		3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
	};
</script>

<div class="grid gap-2 {grids[columns]} {className}">
	{#each items as item (key(item))}
		<div animate:flip={{ duration: 220 }}>{@render children(item)}</div>
	{/each}
</div>
