<script lang="ts">
	import { fade, scale } from 'svelte/transition';
	import { portal } from '#lib/actions/portal';
	import { m } from '#lib/paraglide/messages.js';

	/** A yes-or-no question in the app's dialog style; `danger` for what cannot be undone. */
	let {
		title,
		message,
		confirm,
		danger = false,
		busy = false,
		onconfirm,
		oncancel
	}: {
		title: string;
		message?: string;
		confirm: string;
		danger?: boolean;
		busy?: boolean;
		onconfirm: () => void;
		oncancel: () => void;
	} = $props();
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			e.stopPropagation();
			oncancel();
		}
	}}
/>

<div
	use:portal
	class="fixed inset-0 z-50 grid place-items-end bg-black/45 p-3 backdrop-blur-sm sm:place-items-center"
	transition:fade={{ duration: 150 }}
	onclick={(e) => e.target === e.currentTarget && oncancel()}
	role="presentation"
>
	<div
		class="mb-[env(safe-area-inset-bottom)] w-full max-w-md rounded-3xl border border-(--border) bg-(--bg) p-5 shadow-(--shadow-lg)"
		transition:scale={{ start: 0.96, duration: 180 }}
		role="alertdialog"
		aria-modal="true"
		aria-labelledby="confirm-dialog-title"
		aria-describedby={message ? 'confirm-dialog-message' : undefined}
	>
		<h2 id="confirm-dialog-title" class="text-lg font-semibold break-words">{title}</h2>
		{#if message}
			<p id="confirm-dialog-message" class="mt-2 text-sm text-(--fg-muted)">{message}</p>
		{/if}
		<div class="mt-5 flex justify-end gap-2">
			<!-- Cancel takes the focus, so Enter does not delete by reflex. -->
			<!-- svelte-ignore a11y_autofocus -->
			<button type="button" class="btn" autofocus onclick={oncancel}>{m.cancel()}</button>
			<button type="button" class="btn primary" class:danger disabled={busy} onclick={onconfirm}
				>{confirm}</button
			>
		</div>
	</div>
</div>

<style>
	.btn {
		height: 2.5rem;
		padding: 0 1.1rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		font-size: 0.875rem;
		font-weight: 550;
		transition:
			background 0.15s,
			opacity 0.15s;
	}
	.btn:hover {
		background: var(--surface-2);
	}
	.btn.primary {
		border: 0;
		color: white;
		background: var(--grad);
	}
	.btn.danger {
		background: var(--danger);
	}
	.btn:disabled {
		opacity: 0.6;
	}
</style>
