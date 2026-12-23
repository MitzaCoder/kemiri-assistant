<script lang="ts">
	import { fade } from 'svelte/transition';
	import { ChevronLeft, ChevronRight, X } from '@lucide/svelte';
	import QrCode from '#lib/components/QrCode.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { TicketCode } from './train';

	/**
	 * A ticket's codes for the conductor: one at a time, as large as the
	 * screen allows, on white, with the screen kept on while it shows.
	 */
	let {
		codes,
		start = 0,
		route,
		onclose
	}: { codes: TicketCode[]; start?: number; route: string; onclose: () => void } = $props();

	// svelte-ignore state_referenced_locally
	let index = $state(Math.min(start, codes.length - 1));
	const code = $derived(codes[index]);
	const go = (step: number) => (index = (index + step + codes.length) % codes.length);

	$effect(() => {
		// Keeps the screen on, where the browser can; nothing lost where it cannot.
		let lock: WakeLockSentinel | undefined;
		navigator.wakeLock
			?.request('screen')
			.then((l) => (lock = l))
			.catch(() => {});
		return () => void lock?.release().catch(() => {});
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') onclose();
		else if (e.key === 'ArrowRight') go(1);
		else if (e.key === 'ArrowLeft') go(-1);
	}}
/>

<div
	class="codes"
	role="dialog"
	aria-modal="true"
	aria-label={m.t_codes_show()}
	transition:fade={{ duration: 150 }}
>
	<button type="button" class="close" onclick={onclose} aria-label={m.close()} title={m.close()}>
		<X class="size-6" />
	</button>
	<p class="route">{route}</p>
	<QrCode value={code.qr} label={code.title} class="qr" />
	<p class="title">{code.title}</p>
	<p class="detail">{code.detail}</p>
	{#if codes.length > 1}
		<div class="pager">
			<button type="button" onclick={() => go(-1)} aria-label={m.t_codes_prev()}>
				<ChevronLeft class="size-6" />
			</button>
			<span>{m.t_codes_count({ n: index + 1, total: codes.length })}</span>
			<button type="button" onclick={() => go(1)} aria-label={m.t_codes_next()}>
				<ChevronRight class="size-6" />
			</button>
		</div>
	{/if}
</div>

<style>
	/* Black on white whatever the theme: scanners read it best. */
	.codes {
		position: fixed;
		inset: 0;
		z-index: 60;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.6rem;
		padding: 1.5rem;
		background: #fff;
		color: #111;
	}
	.codes :global(.qr) {
		width: min(88vw, 62vh, 32rem);
		height: auto;
	}
	.close {
		position: absolute;
		top: max(1rem, env(safe-area-inset-top));
		right: 1rem;
		padding: 0.5rem;
		border-radius: 999px;
		color: #333;
	}
	.route {
		font-size: 0.9rem;
		font-weight: 600;
		color: #555;
	}
	.title {
		font-size: 1.35rem;
		font-weight: 700;
	}
	.detail {
		font-size: 1rem;
		color: #444;
		font-variant-numeric: tabular-nums;
	}
	.pager {
		display: flex;
		align-items: center;
		gap: 1.25rem;
		margin-top: 0.5rem;
		font-size: 0.95rem;
		color: #444;
	}
	.pager button {
		padding: 0.6rem;
		border-radius: 999px;
		background: #f1f1f4;
		color: #222;
	}
</style>
