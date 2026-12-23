<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { deviceName } from '#lib/auth/device-name';
	import { safeRedirect } from '#lib/auth/redirect';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * The page a pairing link opens (AUTH.md): the token is in the fragment, so
	 * it never reaches a server log. The page exchanges it for a session and
	 * strips it from the address bar before it does anything else.
	 */

	type State = 'pairing' | 'done' | 'failed' | 'missing';

	let phase = $state<State>('pairing');
	let error = $state<string>();

	const target = $derived(safeRedirect(page.url.searchParams.get('redirect')));

	$effect(() => {
		document.title = `${m.pair_title()} · Kemiri Assistant`;
	});

	onMount(() => {
		void pair();
	});

	async function pair() {
		const token = new URLSearchParams(location.hash.slice(1)).get('token');
		if (!token) {
			phase = 'missing';
			return;
		}
		// Out of the address bar, and out of the browser's history.
		history.replaceState(history.state, '', location.pathname + location.search);

		try {
			const response = await fetch('/api/auth/pair', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					token,
					deviceName: deviceName(navigator.userAgent) ?? 'Browser'
				})
			});
			if (!response.ok) {
				error = response.status === 429 ? m.pair_rate_limited() : m.pair_failed();
				phase = 'failed';
				return;
			}
			phase = 'done';
			location.replace(target);
		} catch (err) {
			error = m.pair_failed_error({ error: err instanceof Error ? err.message : String(err) });
			phase = 'failed';
		}
	}
</script>

<svelte:head><meta name="robots" content="noindex" /></svelte:head>

<main class="grid min-h-dvh place-items-center px-4 py-10">
	<div class="w-full max-w-sm">
		<div class="mb-6 flex flex-col items-center gap-2 text-center">
			<span class="logo" aria-hidden="true"></span>
			<h1 class="text-xl font-semibold tracking-tight">{m.pair_title()}</h1>
		</div>

		{#if phase === 'pairing'}
			<p class="text-center text-sm text-(--fg-muted)">{m.pair_pairing()}</p>
		{:else if phase === 'done'}
			<p class="text-center text-sm text-(--fg-muted)">{m.pair_done()}</p>
		{:else if phase === 'failed'}
			<div class="rounded-2xl border border-(--color-accent-2)/40 bg-(--surface)/70 p-4 text-sm">
				<p class="font-medium" role="alert">{error}</p>
				<p class="mt-1 text-(--fg-muted)">{m.pair_failed_hint()}</p>
			</div>
		{:else}
			<div class="rounded-2xl border border-(--color-accent-2)/40 bg-(--surface)/70 p-4 text-sm">
				<p class="font-medium">{m.pair_missing()}</p>
				<p class="mt-1 text-(--fg-muted)">{m.pair_missing_hint()}</p>
			</div>
		{/if}
	</div>
</main>

<style>
	.logo {
		width: 2.5rem;
		height: 2.5rem;
		border-radius: 0.9rem;
		background: var(--grad);
		box-shadow: 0 8px 24px color-mix(in oklab, var(--color-accent-2) 35%, transparent);
	}
</style>
