<script lang="ts">
	import { getShell } from '#lib/chat/shell.svelte';
	const shell = getShell();
	import { ArrowUp, CornerDownRight, ListOrdered, Paperclip, Square, X } from '@lucide/svelte';
	import { untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { toImageContent } from '#lib/chat/images';
	import { canRecord, MAX_RECORD_SECONDS, VoiceInput } from '#lib/chat/voice.svelte';
	import { offline } from '#lib/offline/store.svelte';
	import type { ImageContent, ModelInfo, ModelRef, ThinkingLevel } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';
	import EffortPicker from './EffortPicker.svelte';
	import ModelPicker from './ModelPicker.svelte';
	import VoiceControl from './VoiceControl.svelte';

	type Behavior = 'steer' | 'followUp';

	let {
		chat,
		models,
		model,
		thinkingLevel,
		thinkingLevels,
		streaming = false,
		disabled = false,
		onModelChange,
		onThinkingChange,
		onsend,
		onstop
	}: {
		/** The chat it writes in, or `new`: dictation kept offline comes back to it. */
		chat: string;
		models: ModelInfo[];
		model: ModelRef | undefined;
		thinkingLevel: ThinkingLevel;
		thinkingLevels: ThinkingLevel[];
		streaming?: boolean;
		disabled?: boolean;
		onModelChange: (model: ModelInfo) => void;
		onThinkingChange: (level: ThinkingLevel) => void;
		/** Resolves false when the message was not accepted (input is kept). */
		onsend: (text: string, images: ImageContent[], behavior: Behavior) => Promise<boolean>;
		onstop: () => void;
	} = $props();

	let text = $state('');
	let images = $state<ImageContent[]>([]);
	let behavior = $state<Behavior>('steer');
	let sending = $state(false);
	let dragging = $state(false);
	let textarea = $state<HTMLTextAreaElement>();
	let fileInput = $state<HTMLInputElement>();
	let notice = $state<{ message: string; level: 'info' | 'error' }>();
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;
	/** Known only in the browser; without it the mic button takes an audio file instead. */
	let recordable = $state(false);

	const voice = new VoiceInput({
		ontext: (value) => insertText(value),
		onempty: () => showNotice(m.voice_no_speech(), 'info'),
		onlimit: () => showNotice(m.voice_limit({ minutes: MAX_RECORD_SECONDS / 60 }), 'info'),
		onerror: (err) =>
			showNotice(
				err instanceof DOMException && err.name === 'NotAllowedError'
					? m.voice_mic_denied()
					: m.voice_failed({ error: err instanceof Error ? err.message : String(err) }),
				'error'
			),
		onoffline: (audio) => {
			void offline.keepVoice(chat, audio);
			showNotice(m.voice_kept(), 'info');
		}
	});

	// Dictation kept offline, written out now: into the composer, for the user to read over; never sent by itself.
	// Rendered by nothing: a plain set.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const taken = new Set<string>();
	$effect(() => {
		for (const note of offline.voiceFor(chat)) {
			if (taken.has(note.id)) continue;
			taken.add(note.id);
			untrack(() => {
				if (note.error) showNotice(m.voice_failed({ error: note.error }), 'error');
				else if (note.text) insertText(note.text);
				else showNotice(m.voice_no_speech(), 'info');
			});
			void offline.voiceTaken(note);
		}
	});

	$effect(() => {
		recordable = canRecord();
		return () => {
			voice.cancel();
			clearTimeout(noticeTimer);
		};
	});

	/** On touch devices Enter inserts a newline; sending is done with the button. */
	const coarse = new MediaQuery('pointer: coarse');
	const current = $derived(
		models.find((x) => x.provider === model?.provider && x.id === model?.id)
	);
	const acceptsImages = $derived(current?.input.includes('image') ?? false);
	const canSend = $derived(!sending && !disabled && (text.trim().length > 0 || images.length > 0));

	export function focus() {
		textarea?.focus();
	}

	export function getText() {
		return text;
	}

	export function setText(value: string) {
		text = value;
		requestAnimationFrame(() => {
			textarea?.focus();
			autosize();
		});
	}

	function showNotice(message: string, level: 'info' | 'error') {
		notice = { message, level };
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => (notice = undefined), level === 'error' ? 8000 : 4000);
	}

	/** Put transcribed speech at the caret for review; never sends it. */
	function insertText(value: string) {
		const start = textarea?.selectionStart ?? text.length;
		const end = textarea?.selectionEnd ?? text.length;
		const before = text.slice(0, start);
		const after = text.slice(end);
		const head = before + (before && !/\s$/.test(before) ? ' ' : '') + value;
		text = head + (after && !/^\s/.test(after) ? ' ' : '') + after;
		requestAnimationFrame(() => {
			autosize();
			// Focusing on phones pops the keyboard over the text being reviewed.
			if (coarse.current || !textarea) return;
			textarea.focus();
			textarea.setSelectionRange(head.length, head.length);
		});
	}

	function autosize() {
		if (!textarea) return;
		textarea.style.height = 'auto';
		textarea.style.height = `${Math.min(textarea.scrollHeight, window.innerHeight * 0.4)}px`;
	}

	async function addFiles(files: Iterable<File>) {
		for (const file of files) {
			// Some phone pickers hand over photos without a MIME type; decoding tells.
			if (file.type && !file.type.startsWith('image/')) continue;
			try {
				images = [...images, await toImageContent(file)];
			} catch (err) {
				console.error('Could not read image', err);
				showNotice(m.image_failed({ name: file.name }), 'error');
			}
		}
	}

	async function send(mode: Behavior = behavior) {
		if (!canSend) return;
		sending = true;
		const payload = { text, images };
		text = '';
		images = [];
		requestAnimationFrame(autosize);
		try {
			const accepted = await onsend(payload.text, payload.images, mode);
			if (!accepted) {
				text = payload.text;
				images = payload.images;
				requestAnimationFrame(autosize);
			}
		} finally {
			sending = false;
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter' || e.isComposing || e.shiftKey || coarse.current) return;
		e.preventDefault();
		send(streaming && e.altKey ? 'followUp' : behavior);
	}
</script>

<form
	class="composer relative rounded-[1.75rem] border shadow-(--shadow-lg) glass transition-colors {dragging
		? 'border-(--color-accent-2)'
		: 'border-(--border)'}"
	onsubmit={(e) => {
		e.preventDefault();
		send();
	}}
	ondragover={(e) => {
		if (!acceptsImages) return;
		e.preventDefault();
		dragging = true;
	}}
	ondragleave={() => (dragging = false)}
	ondrop={(e) => {
		dragging = false;
		if (!acceptsImages || !e.dataTransfer?.files.length) return;
		e.preventDefault();
		addFiles(e.dataTransfer.files);
	}}
>
	{#if notice}
		<p
			class="px-5 pt-3 text-sm {notice.level === 'error' ? 'text-(--danger)' : 'text-(--fg-muted)'}"
			role="status"
		>
			{notice.message}
		</p>
	{/if}

	{#if images.length}
		<div class="flex gap-2 overflow-x-auto px-3 pt-3">
			{#each images as image, i (i)}
				<div class="group relative shrink-0">
					<img
						src="data:{image.mimeType};base64,{image.data}"
						alt=""
						class="size-16 rounded-xl border border-(--border) object-cover"
					/>
					<button
						type="button"
						class="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-(--fg) text-(--bg) shadow"
						onclick={() => (images = images.filter((_, j) => j !== i))}
						aria-label={m.remove_image()}
					>
						<X class="size-3" />
					</button>
				</div>
			{/each}
		</div>
	{/if}

	<textarea
		bind:this={textarea}
		bind:value={text}
		oninput={autosize}
		{onkeydown}
		onpaste={(e) => {
			const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
			if (files.length && acceptsImages) {
				e.preventDefault();
				addFiles(files);
			}
		}}
		rows="1"
		placeholder={voice.status === 'transcribing'
			? m.voice_transcribing()
			: streaming
				? behavior === 'steer'
					? m.placeholder_steer()
					: m.placeholder_follow_up()
				: m.placeholder({ assistant: offline.assistantName })}
		class="block max-h-[40dvh] w-full resize-none bg-transparent px-5 pt-4 pb-2 text-base leading-relaxed outline-none placeholder:text-(--fg-subtle)"
		aria-label={m.message_input()}
		enterkeyhint={coarse.current ? 'enter' : 'send'}></textarea>

	<div class="flex items-center gap-1 px-2 pb-2">
		<!-- Hidden while recording: phones have no room for them next to the recording controls. -->
		{#if voice.status !== 'recording'}
			{#if acceptsImages}
				<button
					type="button"
					class="chip w-8 shrink-0 justify-center px-0"
					onclick={() => fileInput?.click()}
					aria-label={m.attach_image()}
					title={m.attach_image()}
				>
					<Paperclip class="size-4" />
				</button>
				<input
					bind:this={fileInput}
					type="file"
					accept="image/*"
					multiple
					hidden
					onchange={(e) => {
						// Copy first: clearing the value empties the live FileList mid-loop.
						addFiles([...(e.currentTarget.files ?? [])]);
						e.currentTarget.value = '';
					}}
				/>
			{/if}
			<ModelPicker {models} value={model} onchange={onModelChange} />
			<EffortPicker levels={thinkingLevels} value={thinkingLevel} onchange={onThinkingChange} />
		{/if}

		<div class="ml-auto flex shrink-0 items-center gap-1.5">
			{#if shell.catalog.transcription}<VoiceControl {voice} {recordable} />{/if}
			{#if streaming}
				<button
					type="button"
					class="chip max-sm:w-8 max-sm:justify-center max-sm:px-0"
					onclick={() => (behavior = behavior === 'steer' ? 'followUp' : 'steer')}
					title={behavior === 'steer' ? m.steer_hint() : m.follow_up_hint()}
				>
					{#if behavior === 'steer'}
						<CornerDownRight class="size-3.5" />
						<span class="max-sm:hidden">{m.steer()}</span>
					{:else}
						<ListOrdered class="size-3.5" />
						<span class="max-sm:hidden">{m.follow_up()}</span>
					{/if}
				</button>
				<button
					type="button"
					class="grid size-9 place-items-center rounded-full bg-(--fg) text-(--bg) transition-transform active:scale-95"
					onclick={onstop}
					aria-label={m.stop()}
					title={m.stop()}
				>
					<Square class="size-3.5 fill-current" />
				</button>
			{/if}
			{#if voice.status !== 'recording' && (!streaming || canSend)}
				<button
					type="submit"
					class="send grid size-9 place-items-center rounded-full text-white transition-all active:scale-95 disabled:opacity-35 disabled:saturate-0"
					disabled={!canSend}
					aria-label={m.send()}
					title={m.send()}
				>
					<ArrowUp class="size-4.5" strokeWidth={2.5} />
				</button>
			{/if}
		</div>
	</div>
</form>

<style>
	.send {
		background: var(--grad);
		background-size: 150% 150%;
		box-shadow: 0 4px 14px -4px color-mix(in oklab, var(--color-accent-3) 60%, transparent);
	}
	.composer:focus-within {
		border-color: color-mix(in oklab, var(--color-accent-2) 45%, var(--border));
	}
</style>
