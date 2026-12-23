<script lang="ts">
	import { Check, ChevronUp, LoaderCircle, Mic, X } from '@lucide/svelte';
	import Menu from '#lib/components/ui/Menu.svelte';
	import { ENGINES, type EngineId } from '#lib/asr/engines';
	import { saveEngine, savedEngine, type VoiceInput } from '#lib/chat/voice.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/** Holding the button at least this long means push-to-talk; shorter is a tap. */
	const HOLD_MS = 350;

	let { voice, recordable }: { voice: VoiceInput; recordable: boolean } = $props();

	let menuOpen = $state(false);
	let audioInput = $state<HTMLInputElement>();
	let pressedAt = 0;

	const descriptions: Record<EngineId, () => string> = {
		canary: m.voice_engine_canary,
		parakeet: m.voice_engine_parakeet,
		'qwen3-asr': m.voice_engine_qwen,
		'cohere-transcribe': m.voice_engine_cohere
	};

	$effect(() => {
		voice.engine = savedEngine();
	});

	function pick(engine: EngineId) {
		voice.engine = engine;
		saveEngine(engine);
	}

	/** Tap: start, tap again to stop. Hold: record while pressed. */
	function onpointerdown(e: PointerEvent) {
		if (e.button !== 0) return;
		if (voice.status === 'idle') {
			if (!recordable) {
				audioInput?.click();
				return;
			}
			pressedAt = Date.now();
			void voice.start();
		} else if (voice.status === 'recording') {
			pressedAt = 0;
			voice.stop();
		}
	}

	function onpointerup() {
		if (pressedAt && Date.now() - pressedAt >= HOLD_MS) voice.stop();
		pressedAt = 0;
	}

	/** Keyboard activation (Enter/Space on the focused button) arrives as a bare click. */
	function onclick(e: MouseEvent) {
		if (e.detail !== 0) return;
		toggle();
	}

	function toggle() {
		if (voice.status === 'recording') voice.stop();
		else if (voice.status === 'idle') {
			if (recordable) void voice.start();
			else audioInput?.click();
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'm') {
			e.preventDefault();
			toggle();
		} else if (e.key === 'Escape' && voice.status === 'recording' && !menuOpen) {
			e.preventDefault();
			voice.cancel();
		}
	}
</script>

<svelte:window {onkeydown} />

{#if voice.status === 'recording'}
	<span class="flex items-center gap-1.5 px-1 text-sm text-(--fg-muted) tabular-nums">
		<span class="rec-dot size-2 rounded-full bg-(--danger)"></span>
		{Math.floor(voice.elapsed / 60)}:{String(voice.elapsed % 60).padStart(2, '0')}
	</span>
	<button
		type="button"
		class="chip w-8 justify-center px-0"
		onclick={() => voice.cancel()}
		aria-label={m.voice_cancel()}
		title={m.voice_cancel()}
	>
		<X class="size-4" />
	</button>
{:else}
	<Menu bind:open={menuOpen} title={m.voice_engine()} align="end" width="w-72">
		{#snippet trigger({ toggle: toggleMenu })}
			<button
				type="button"
				class="chip w-6 justify-center px-0"
				onclick={toggleMenu}
				disabled={voice.status !== 'idle'}
				aria-haspopup="dialog"
				aria-label={m.voice_engine()}
				title={`${m.voice_engine()}: ${ENGINES.find((e) => e.id === voice.engine)?.label}`}
			>
				<ChevronUp class="size-3.5 opacity-70" />
			</button>
		{/snippet}

		{#snippet children({ close })}
			<div class="p-1.5">
				<p
					class="px-2.5 pt-1.5 pb-1 text-[0.6875rem] font-semibold tracking-wide text-(--fg-subtle) uppercase max-sm:hidden"
				>
					{m.voice_engine()}
				</p>
				{#each ENGINES as engine (engine.id)}
					<button
						type="button"
						class="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm transition-colors hover:bg-(--surface-2) {engine.id ===
						voice.engine
							? 'bg-(--surface-2)'
							: ''}"
						onclick={() => {
							pick(engine.id);
							close();
						}}
					>
						<span class="flex min-w-0 flex-1 flex-col">
							<span class="font-medium">{engine.label}</span>
							<span class="text-xs text-(--fg-subtle)">{descriptions[engine.id]()}</span>
						</span>
						<Check
							class="size-4 shrink-0 {engine.id === voice.engine
								? 'text-(--color-accent-2)'
								: 'invisible'}"
						/>
					</button>
				{/each}
			</div>
		{/snippet}
	</Menu>
{/if}

<button
	type="button"
	class="voice {voice.status === 'recording'
		? 'grid size-9 place-items-center rounded-full bg-(--danger) text-white'
		: 'chip w-8 justify-center px-0'}"
	disabled={voice.status === 'transcribing'}
	{onpointerdown}
	{onpointerup}
	onpointercancel={onpointerup}
	oncontextmenu={(e) => e.preventDefault()}
	{onclick}
	aria-label={voice.status === 'recording'
		? m.voice_stop()
		: voice.status === 'transcribing'
			? m.voice_transcribing()
			: recordable
				? m.voice_record()
				: m.voice_upload()}
	title={voice.status === 'recording'
		? m.voice_stop()
		: recordable
			? m.voice_record()
			: m.voice_upload()}
>
	{#if voice.status === 'recording'}
		<Check class="size-4.5" strokeWidth={2.5} />
	{:else if voice.status === 'transcribing'}
		<LoaderCircle class="size-4 animate-spin" />
	{:else}
		<Mic class="size-4" />
	{/if}
</button>
<input
	bind:this={audioInput}
	type="file"
	accept="audio/*"
	capture
	hidden
	onchange={(e) => {
		const file = e.currentTarget.files?.[0];
		if (file) void voice.transcribeFile(file);
		e.currentTarget.value = '';
	}}
/>

<style>
	/* Holding to talk must not select text or pop the long-press menu on phones. */
	.voice {
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}
	.rec-dot {
		animation: rec 1.2s ease-in-out infinite;
	}
	@keyframes rec {
		50% {
			opacity: 0.25;
		}
	}
</style>
