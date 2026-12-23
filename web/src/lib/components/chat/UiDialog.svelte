<script lang="ts">
	import { offline as store } from '#lib/offline/store.svelte';
	import { fade, scale } from 'svelte/transition';
	import { ChevronRight, Puzzle, ShieldAlert, TriangleAlert } from '@lucide/svelte';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import { guardTitle, reasonText } from '#lib/chat/guard';
	import { clockTime } from '#lib/chat/time';
	import type { UiRequest, UiResponse } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * An extension asking the user something (pi's select/confirm/input/editor).
	 * A confirmation with `check` is the guard asking about a call: what it
	 * does in plain words, why it asks, and exactly what would run (open by
	 * default, foldable), with "Allow for this chat" when it is offered.
	 * `offline`, the guard's answer waits for the network (`docs/OFFLINE.md`): a
	 * late Allow is what it exists to prevent.
	 */
	let {
		request,
		offline = false,
		onrespond
	}: {
		request: UiRequest;
		offline?: boolean;
		onrespond: (response: UiResponse) => void;
	} = $props();

	const check = $derived(request.method === 'confirm' ? request.check : undefined);

	// Each request gets its own dialog instance (keyed by id), so the initial value is enough.
	// svelte-ignore state_referenced_locally
	let value = $state(request.method === 'editor' ? (request.prefill ?? '') : '');

	const cancel = () => onrespond({ cancelled: true });
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && cancel()} />

<div
	class="fixed inset-0 z-50 grid place-items-end bg-black/45 p-3 backdrop-blur-sm sm:place-items-center"
	transition:fade={{ duration: 150 }}
>
	<div
		class="mb-[env(safe-area-inset-bottom)] w-full max-w-md rounded-3xl border border-(--border) bg-(--bg) p-5 shadow-(--shadow-lg)"
		transition:scale={{ start: 0.96, duration: 180 }}
		role="dialog"
		aria-modal="true"
		aria-labelledby="ui-dialog-title"
	>
		<p class="mb-1 flex items-center gap-1.5 text-xs font-semibold text-(--fg-subtle)">
			{#if check}
				<ShieldAlert class="size-3.5 text-(--warning)" />
				{m.guard_label()}
			{:else}
				<Puzzle class="size-3.5 text-(--color-accent-3)" />
				{m.extension_request()}
			{/if}
		</p>
		<h2 id="ui-dialog-title" class="text-lg font-semibold">
			{check ? guardTitle(check) : request.title}
		</h2>
		{#if check && request.method === 'confirm' && request.toolCallId}
			<p class="mt-1 text-xs text-(--fg-subtle)">{m.guard_in_script()}</p>
		{/if}

		{#if check}
			<!-- Long commands scroll; the buttons stay. -->
			<div class="mt-2 flex max-h-[60dvh] flex-col gap-3 overflow-y-auto">
				{#if check.explanation}
					<p class="text-[0.9375rem] leading-relaxed wrap-anywhere">{check.explanation}</p>
				{/if}
				<div>
					<p class="guard-label">{m.guard_why()}</p>
					<ul class="mt-1 flex flex-col gap-1 text-sm text-(--fg-muted)">
						{#each check.reasons as reason, i (i)}
							<li class="flex items-start gap-1.5 wrap-anywhere">
								<TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-(--warning)" />
								{reasonText(reason)}
							</li>
						{/each}
					</ul>
				</div>
				{#if check.sources.length}
					<p class="text-xs text-(--fg-subtle)">
						{m.guard_sources({ assistant: store.assistantName, sources: check.sources.join(', ') })}
					</p>
				{/if}
				<details open class="action relative rounded-xl border border-(--border) bg-(--surface)">
					<summary class="flex cursor-pointer items-center gap-1 py-2 pr-10 pl-2.5">
						<ChevronRight class="chevron size-3.5 text-(--fg-subtle)" />
						<span class="guard-label">{m.guard_action()}</span>
					</summary>
					<div class="absolute top-1 right-1"><CopyButton text={check.action} /></div>
					<pre
						class="px-3 pb-2.5 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-(--fg-muted)">{check.action}</pre>
				</details>
				{#if check.skipsAt}
					<p class="text-xs text-(--fg-subtle)">
						{m.guard_skips_at({ time: clockTime(check.skipsAt) })}
					</p>
				{/if}
			</div>
			{#if offline}
				<p class="mt-4 text-sm text-(--warning)">{m.guard_offline()}</p>
			{/if}
			<div class="mt-5 flex flex-wrap justify-end gap-2">
				{#if check.scope}
					<button
						type="button"
						class="btn chat max-w-full truncate"
						disabled={offline}
						onclick={() => onrespond({ confirmed: true, forChat: true })}
						>{m.guard_allow_chat({ what: check.scope.join(', ') })}</button
					>
				{/if}
				<button
					type="button"
					class="btn"
					disabled={offline}
					onclick={() => onrespond({ confirmed: false })}>{m.guard_deny()}</button
				>
				<button
					type="button"
					class="btn primary"
					disabled={offline}
					onclick={() => onrespond({ confirmed: true })}>{m.guard_allow()}</button
				>
			</div>
		{:else if request.method === 'confirm'}
			<!-- Long, as when it shows a command to confirm: it scrolls, the buttons stay. -->
			<p
				class="mt-2 max-h-[50dvh] overflow-y-auto text-sm wrap-anywhere whitespace-pre-wrap text-(--fg-muted)"
			>
				{request.message}
			</p>
			<div class="mt-5 flex justify-end gap-2">
				<button type="button" class="btn" onclick={() => onrespond({ confirmed: false })}
					>{m.no()}</button
				>
				<button type="button" class="btn primary" onclick={() => onrespond({ confirmed: true })}
					>{m.yes()}</button
				>
			</div>
		{:else if request.method === 'select'}
			<div class="mt-3 flex max-h-[50dvh] flex-col gap-1 overflow-y-auto">
				{#each request.options as option (option)}
					<button
						type="button"
						class="rounded-xl border border-(--border) px-3.5 py-2.5 text-left text-sm transition-colors hover:border-(--color-accent-2) hover:bg-(--surface)"
						onclick={() => onrespond({ value: option })}
					>
						{option}
					</button>
				{/each}
			</div>
			<div class="mt-4 flex justify-end">
				<button type="button" class="btn" onclick={cancel}>{m.cancel()}</button>
			</div>
		{:else}
			<form
				class="mt-3"
				onsubmit={(e) => {
					e.preventDefault();
					onrespond({ value });
				}}
			>
				{#if request.method === 'editor'}
					<!-- svelte-ignore a11y_autofocus -->
					<textarea
						bind:value
						autofocus
						rows="8"
						class="w-full rounded-xl border border-(--border) bg-(--surface) px-3.5 py-2.5 font-mono text-sm outline-none focus:border-(--color-accent-2)"
					></textarea>
				{:else}
					<!-- svelte-ignore a11y_autofocus -->
					<input
						bind:value
						autofocus
						placeholder={request.placeholder}
						class="w-full rounded-xl border border-(--border) bg-(--surface) px-3.5 py-2.5 text-base outline-none focus:border-(--color-accent-2) sm:text-sm"
					/>
				{/if}
				<div class="mt-4 flex justify-end gap-2">
					<button type="button" class="btn" onclick={cancel}>{m.cancel()}</button>
					<button type="submit" class="btn primary">{m.submit()}</button>
				</div>
			</form>
		{/if}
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
		transition: background 0.15s;
	}
	.btn:hover:not(:disabled) {
		background: var(--surface-2);
	}
	.btn:disabled {
		opacity: 0.6;
	}
	.btn.primary {
		border: 0;
		color: white;
		background: var(--grad);
	}
	.btn.chat {
		margin-right: auto;
	}
	.guard-label {
		font-size: 0.6875rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.action summary {
		list-style: none;
	}
	.action summary::-webkit-details-marker {
		display: none;
	}
	.action :global(.chevron) {
		transition: transform 0.15s;
	}
	.action[open] :global(.chevron) {
		transform: rotate(90deg);
	}
</style>
