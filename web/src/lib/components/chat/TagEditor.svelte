<script lang="ts">
	import { Plus, X } from '@lucide/svelte';
	import { getShell } from '#lib/chat/shell.svelte';
	import { changeId } from '#lib/offline/changes';
	import { offline } from '#lib/offline/store.svelte';
	import { tagLabel } from '#lib/chat/tag-label';
	import { MAX_TAGS, normalizeTag } from '#lib/chat/tags';
	import { errorText } from '#lib/errors';
	import { m } from '#lib/paraglide/messages.js';

	/** A chat's tags: remove one, type a new one, or pick one used on other chats. */
	let {
		sessionId,
		tags,
		known
	}: {
		sessionId: string;
		tags: string[];
		/** Tags other chats have, most used first. */
		known: string[];
	} = $props();

	const shell = getShell();
	let draft = $state('');
	let busy = $state(false);
	let error = $state<string>();
	/** What was saved last, shown until the chat list catches up. */
	let saved = $state<string[]>();
	const current = $derived(saved ?? tags);
	$effect(() => {
		// The list caught up (or another device changed them): show its tags.
		void tags;
		saved = undefined;
	});

	const suggestions = $derived(
		known.filter(
			(t) => !current.includes(t) && (!draft || t.includes(normalizeTag(draft) ?? draft))
		)
	);

	async function save(next: string[]) {
		busy = true;
		error = undefined;
		try {
			// Offline too: saved when the network is back, the server keeping changes made elsewhere.
			const base = current;
			const outcome = await offline.submit({
				kind: 'tags',
				id: changeId(),
				madeAt: Date.now(),
				chat: sessionId,
				tags: next,
				base
			});
			if (outcome.kind === 'refused') throw new Error(outcome.message);
			if (outcome.kind === 'needs-you') throw new Error(m.needs_you_toast());
			saved =
				outcome.kind === 'sent' ? ((outcome.result as { tags: string[] }).tags ?? next) : next;
			shell.refreshSessions();
			void offline.pull('chats');
		} catch (err) {
			error = m.chat_tags_failed({ error: errorText(err) });
		} finally {
			busy = false;
		}
	}

	function add(text: string) {
		const tag = normalizeTag(text);
		draft = '';
		if (!tag || current.includes(tag) || current.length >= MAX_TAGS) return;
		void save([...current, tag]);
	}
</script>

<div class="flex flex-col gap-3 p-3">
	<div class="flex flex-wrap gap-1.5">
		{#each current as tag (tag)}
			<span
				class="tag inline-flex h-7 items-center gap-1 rounded-full pr-1 pl-2.5 text-xs font-medium"
			>
				{tagLabel(tag)}
				<button
					type="button"
					class="grid size-5 place-items-center rounded-full hover:bg-(--surface-2)"
					onclick={() => save(current.filter((t) => t !== tag))}
					disabled={busy}
					aria-label={m.chat_tag_remove({ tag: tagLabel(tag) })}
					title={m.chat_tag_remove({ tag: tagLabel(tag) })}
				>
					<X class="size-3" />
				</button>
			</span>
		{/each}
	</div>
	<form
		class="flex items-center gap-2"
		onsubmit={(e) => {
			e.preventDefault();
			add(draft);
		}}
	>
		<input
			class="field min-w-0 flex-1"
			bind:value={draft}
			placeholder={m.chat_tags_add()}
			aria-label={m.chat_tags_add()}
			maxlength={40}
			disabled={busy || current.length >= MAX_TAGS}
		/>
		<button
			type="submit"
			class="icon-btn size-8"
			disabled={busy || !normalizeTag(draft)}
			aria-label={m.chat_tags_add()}
		>
			<Plus class="size-4" />
		</button>
	</form>
	{#if suggestions.length}
		<div class="flex flex-col gap-1.5">
			<p class="text-[0.6875rem] font-semibold tracking-wide text-(--fg-subtle) uppercase">
				{m.chat_tags_suggested()}
			</p>
			<div class="flex flex-wrap gap-1.5">
				{#each suggestions.slice(0, 12) as tag (tag)}
					<button
						type="button"
						class="chip h-7 border border-dashed border-(--border-strong) px-2.5 text-xs"
						onclick={() => add(tag)}
						disabled={busy}
					>
						{tagLabel(tag)}
					</button>
				{/each}
			</div>
		</div>
	{/if}
	<p class="text-xs text-(--fg-subtle)">{m.chat_tags_hint()}</p>
	{#if error}
		<p class="text-xs text-(--danger)" role="alert">{error}</p>
	{/if}
</div>

<style>
	.tag {
		background: color-mix(in oklab, var(--color-accent-2) 12%, transparent);
		color: var(--fg);
	}
</style>
