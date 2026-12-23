<script lang="ts">
	import { open } from '../runtime/index';
	import type { Snippet } from 'svelte';

	interface Props {
		href: string;
		/** Open without the host in an export; the frame always asks the host. */
		external?: boolean;
		class?: string;
		children: Snippet;
	}

	let { href, external = true, class: className = '', children }: Props = $props();

	function go(event: MouseEvent) {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
		event.preventDefault();
		void open(href);
	}
</script>

<a
	{href}
	onclick={go}
	target="_blank"
	rel="noopener noreferrer"
	class="text-accent-2 underline decoration-accent-2/40 underline-offset-2 hover:decoration-accent-2 {className}"
>
	{@render children()}{#if external}<span aria-hidden="true" class="ml-0.5 text-[0.7em]">↗</span
		>{/if}
</a>
