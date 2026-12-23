<script lang="ts">
	import { LoaderCircle, Pause, Play, Square, Volume2 } from '@lucide/svelte';
	import { speech } from '#lib/chat/speech.svelte';
	import { offline } from '#lib/offline/store.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		chat,
		turn,
		title,
		class: className = ''
	}: {
		chat: string;
		/** When the reply's first message started: what names it on the server. */
		turn: number;
		/** The chat's name, for the lock screen and media keys. */
		title?: string;
		class?: string;
	} = $props();

	const mine = $derived(speech.is(chat, turn));
	const status = $derived(mine ? speech.status : 'idle');
	const active = $derived(status === 'loading' || status === 'playing' || status === 'paused');
	// Offline, only what was kept can play.
	const unavailable = $derived(!offline.reachable && !speech.isKept(chat, turn));
	const label = $derived(
		unavailable
			? m.speech_unkept()
			: status === 'error'
				? m.speech_failed()
				: status === 'playing' || status === 'loading'
					? m.speech_pause()
					: status === 'paused'
						? m.speech_resume()
						: m.speech_play()
	);
	const speed = $derived(`${speech.rate}×`);
</script>

<span class="inline-flex items-center {className}">
	<button
		type="button"
		class="icon-btn {status === 'error' ? 'text-(--danger)' : ''}"
		disabled={unavailable && !active}
		onclick={() => speech.toggle(chat, turn, title)}
		aria-label={label}
		title={label}
	>
		{#if status === 'loading'}
			<LoaderCircle class="size-3.5 animate-spin" />
		{:else if status === 'playing'}
			<Pause class="size-3.5" />
		{:else if status === 'paused'}
			<Play class="size-3.5" />
		{:else}
			<Volume2 class="size-3.5" />
		{/if}
	</button>
	{#if active}
		<button
			type="button"
			class="icon-btn"
			onclick={() => speech.stop()}
			aria-label={m.speech_stop()}
			title={m.speech_stop()}
		>
			<Square class="size-3" />
		</button>
		<button
			type="button"
			class="icon-btn w-auto px-1.5 text-xs tabular-nums"
			onclick={() => speech.nextRate()}
			aria-label={m.speech_speed({ speed })}
			title={m.speech_speed({ speed })}
		>
			{speed}
		</button>
	{/if}
</span>
