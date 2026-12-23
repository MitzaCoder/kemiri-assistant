<script lang="ts">
	import type { Snippet } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { MediaQuery } from 'svelte/reactivity';
	import { portal } from '#lib/actions/portal';

	let {
		open = $bindable(false),
		trigger,
		children,
		title,
		align = 'start',
		side = 'above',
		width = 'w-80',
		class: className = ''
	}: {
		open?: boolean;
		trigger: Snippet<[{ toggle: () => void; open: boolean }]>;
		children: Snippet<[{ close: () => void }]>;
		/** Heading shown in the mobile bottom sheet. */
		title?: string;
		align?: 'start' | 'end';
		/** Where the menu opens on wider screens; phones get a bottom sheet. */
		side?: 'above' | 'below';
		width?: string;
		/** Classes for the wrapper, e.g. `min-w-0` to let the trigger shrink in a flex row. */
		class?: string;
	} = $props();

	const mobile = new MediaQuery('max-width: 639px');
	let root = $state<HTMLElement>();

	const close = () => (open = false);
	const toggle = () => (open = !open);

	function onPointerDown(event: PointerEvent) {
		if (open && !mobile.current && root && !root.contains(event.target as Node)) close();
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (open && e.key === 'Escape') {
			e.stopPropagation();
			close();
		}
	}}
	onpointerdown={onPointerDown}
/>

<div class="relative {className}" bind:this={root}>
	{@render trigger({ toggle, open })}

	{#if open}
		{#if mobile.current}
			<div
				use:portal
				class="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]"
				transition:fade={{ duration: 150 }}
				onclick={close}
				role="presentation"
			></div>
			<div
				use:portal
				class="fixed inset-x-0 bottom-0 z-50 flex max-h-[80dvh] flex-col rounded-t-3xl border-t border-(--border) pb-[env(safe-area-inset-bottom)] shadow-(--shadow-lg) glass"
				transition:fly={{ y: 400, duration: 260, opacity: 1 }}
				role="dialog"
				aria-modal="true"
				aria-label={title}
			>
				<div class="mx-auto mt-2.5 mb-1 h-1 w-10 shrink-0 rounded-full bg-(--border-strong)"></div>
				{#if title}
					<p class="px-5 pt-1 pb-2 text-sm font-semibold">{title}</p>
				{/if}
				<div class="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
					{@render children({ close })}
				</div>
			</div>
		{:else}
			<div
				class="absolute z-50 flex max-h-[min(32rem,70dvh)] flex-col overflow-hidden rounded-2xl border border-(--border) bg-(--bg) shadow-(--shadow-lg) {width} {align ===
				'end'
					? 'right-0'
					: 'left-0'} {side === 'below' ? 'top-full mt-2' : 'bottom-full mb-2'}"
				transition:fly={{ y: side === 'below' ? -6 : 6, duration: 160 }}
				role="dialog"
				aria-label={title}
			>
				{@render children({ close })}
			</div>
		{/if}
	{/if}
</div>
