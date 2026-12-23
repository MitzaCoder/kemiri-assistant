<script lang="ts">
	import { fly } from 'svelte/transition';
	import type { Snippet } from 'svelte';

	interface Props {
		open: boolean;
		onclose: () => void;
		title?: string;
		/** A sticky footer, e.g. an action button. */
		footer?: Snippet;
		children: Snippet;
	}

	let { open, onclose, title, footer, children }: Props = $props();

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && open) onclose();
	}
</script>

<svelte:window {onkeydown} />

{#if open}
	<div class="fixed inset-0 z-50 flex items-end justify-center sm:items-stretch sm:justify-end">
		<button
			type="button"
			aria-label="Close"
			class="absolute inset-0 bg-black/40 backdrop-blur-sm"
			onclick={onclose}
		></button>
		<section
			class="border-line bg-bg relative z-10 flex max-h-[88vh] w-full flex-col rounded-t-3xl border-t shadow-[var(--shadow-lg)] sm:h-full sm:max-h-none sm:w-[27rem] sm:rounded-none sm:border-t-0 sm:border-l"
			transition:fly={{ y: 48, duration: 220 }}
		>
			<header class="border-line flex items-center gap-2 border-b px-4 py-3">
				<h2 class="min-w-0 flex-1 truncate text-sm font-semibold">{title ?? ''}</h2>
				<button
					type="button"
					class="text-subtle hover:bg-surface-2 hover:text-fg grid h-7 w-7 place-items-center rounded-lg"
					aria-label="Close"
					onclick={onclose}
				>
					✕
				</button>
			</header>
			<div class="min-h-0 flex-1 overflow-y-auto px-4 py-4">{@render children()}</div>
			{#if footer}
				<footer class="border-line border-t px-4 py-3">{@render footer()}</footer>
			{/if}
		</section>
	</div>
{/if}
