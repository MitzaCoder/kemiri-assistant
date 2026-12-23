<script lang="ts">
	import { fly } from 'svelte/transition';
	import { flip } from 'svelte/animate';
	import { CircleAlert, Info, TriangleAlert, X } from '@lucide/svelte';
	import type { Toast } from '#lib/chat/chat-state.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { toasts, ondismiss }: { toasts: Toast[]; ondismiss: (id: number) => void } = $props();

	const icons = { info: Info, warning: TriangleAlert, error: CircleAlert };
</script>

<div
	class="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-50 flex flex-col items-center gap-2 px-3"
	aria-live="polite"
>
	{#each toasts as toast (toast.id)}
		{@const Icon = icons[toast.level]}
		<div
			class="pointer-events-auto flex w-full max-w-md items-start gap-2.5 rounded-2xl border border-(--border) px-3.5 py-3 text-sm shadow-(--shadow-lg) glass"
			data-level={toast.level}
			in:fly={{ y: -12, duration: 200 }}
			out:fly={{ y: -12, duration: 150 }}
			animate:flip={{ duration: 200 }}
		>
			<Icon class="mt-0.5 size-4 shrink-0" />
			<p class="min-w-0 flex-1 break-words whitespace-pre-wrap">{toast.message}</p>
			<button
				type="button"
				class="icon-btn -my-1 -mr-1.5"
				onclick={() => ondismiss(toast.id)}
				aria-label={m.dismiss()}
			>
				<X class="size-3.5" />
			</button>
		</div>
	{/each}
</div>

<style>
	[data-level='info'] :global(svg:first-child) {
		color: var(--color-accent-2);
	}
	[data-level='warning'] :global(svg:first-child) {
		color: var(--warning);
	}
	[data-level='error'] :global(svg:first-child) {
		color: var(--danger);
	}
</style>
