<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		active?: boolean;
		disabled?: boolean;
		title?: string;
		onclick?: () => void;
		class?: string;
		children: Snippet;
	}

	let {
		active = false,
		disabled = false,
		title,
		onclick,
		class: className = '',
		children
	}: Props = $props();
</script>

<button
	type="button"
	class="kemiri-assistant-chip {className}"
	aria-pressed={active}
	{disabled}
	{title}
	{onclick}
>
	{@render children()}
</button>
