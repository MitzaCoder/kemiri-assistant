<script lang="ts">
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { resolve } from '$app/paths';
	import { FileText, NotebookText, Search } from '@lucide/svelte';
	import { clockTime, fullTime } from '#lib/chat/time';
	import Orb from '#lib/components/Orb.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import { errorText } from '#lib/errors';
	import { getNotes } from '#lib/notes.remote';
	import { encodeNotePath } from '#lib/notes/paths';
	import { m } from '#lib/paraglide/messages.js';

	const notes = offlineQuery(getNotes(), () =>
		offline.notes?.map(({ path, title, folder, modified }) => ({ path, title, folder, modified }))
	);

	let query = $state('');
	/** A top-level folder, or nothing for all of them. */
	let folder = $state<string>();

	/** Lowercase without diacritics, so "masina" finds "Mașina". */
	const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

	const folders = $derived(
		[...new Set((notes.current ?? []).map((n) => n.folder.split('/')[0]).filter(Boolean))].sort()
	);

	/** Names and what the notes say, folded once per offline copy; the server's list has names only. */
	const haystacks = $derived(
		new Map((offline.notes ?? []).map((n) => [n.path, fold(`${n.path}\n${n.body}`)]))
	);

	const shown = $derived.by(() => {
		const words = fold(query).split(/\s+/).filter(Boolean);
		return (notes.current ?? []).filter(
			(n) =>
				(!folder || n.folder === folder || n.folder.startsWith(`${folder}/`)) &&
				words.every((w) => (haystacks.get(n.path) ?? fold(n.path)).includes(w))
		);
	});

	$effect(() => {
		document.title = `${m.notes()} · Kemiri Assistant`;
	});

	$effect(() => {
		// the assistant writes notes while you read; poll while the page is on screen.
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void notes.refresh();
		}, 10_000);
		return () => clearInterval(timer);
	});
</script>

<div class="flex h-full min-w-0 flex-col">
	<PageHeader title={m.notes()} />

	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-2 pb-8 sm:px-6">
			<p class="text-sm text-(--fg-muted)">{m.notes_intro({ assistant: offline.assistantName })}</p>

			{#if notes.error}
				<p class="text-sm text-(--danger)" role="alert">{errorText(notes.error)}</p>
			{:else if !notes.current}
				<div class="flex justify-center py-12"><Orb size={32} active /></div>
			{:else if notes.current.length === 0}
				<div class="flex flex-col items-center gap-3 py-12 text-center text-(--fg-subtle)">
					<NotebookText class="size-8" />
					<p class="text-sm">{m.notes_empty({ assistant: offline.assistantName })}</p>
				</div>
			{:else}
				<label class="search flex items-center gap-2 rounded-xl px-3.5">
					<Search class="size-4 shrink-0 text-(--fg-subtle)" />
					<input
						type="search"
						bind:value={query}
						placeholder={m.notes_filter()}
						aria-label={m.notes_filter()}
						class="h-10 min-w-0 flex-1 bg-transparent outline-none"
					/>
				</label>

				{#if folders.length > 1}
					<div class="flex flex-wrap gap-1 text-sm" role="radiogroup">
						{#each [undefined, ...folders] as value (value ?? '')}
							<button
								type="button"
								role="radio"
								aria-checked={folder === value}
								class="segment h-8 px-3"
								class:on={folder === value}
								onclick={() => (folder = value)}>{value ?? m.notes_all()}</button
							>
						{/each}
					</div>
				{/if}

				{#if shown.length}
					<ul class="list overflow-hidden rounded-2xl border border-(--border) bg-(--surface)/60">
						{#each shown as note (note.path)}
							<li>
								<a
									href={resolve('/(chat)/notes/[...path]', { path: encodeNotePath(note.path) })}
									class="row flex items-center gap-3 px-4 py-3 transition-colors"
								>
									<FileText class="size-4 shrink-0 text-(--fg-subtle)" />
									<span class="min-w-0 flex-1">
										<span class="block truncate text-[0.9375rem] font-medium">{note.title}</span>
										{#if note.folder}
											<span class="block truncate text-xs text-(--fg-subtle)">{note.folder}</span>
										{/if}
									</span>
									<time
										class="shrink-0 text-xs text-(--fg-subtle) tabular-nums"
										datetime={new Date(note.modified).toISOString()}
										title={fullTime(note.modified)}>{clockTime(note.modified)}</time
									>
								</a>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="py-8 text-center text-sm text-(--fg-subtle)">
						{m.notes_no_match({ query: query.trim() })}
					</p>
				{/if}
			{/if}
		</div>
	</div>
</div>

<style>
	.search {
		border: 1px solid var(--border);
		background: var(--bg);
		transition: border-color 0.15s;
	}
	.search:focus-within {
		border-color: var(--color-accent-2);
	}
	.search input {
		font-size: 1rem;
	}
	@media (min-width: 640px) {
		.search input {
			font-size: 0.875rem;
		}
	}
	.segment {
		border-radius: 999px;
		color: var(--fg-muted);
		font-weight: 500;
		transition:
			background 0.15s,
			color 0.15s;
	}
	.segment:hover {
		color: var(--fg);
	}
	.segment.on {
		background: var(--surface-2);
		color: var(--fg);
	}
	.list li + li {
		border-top: 1px solid var(--border);
	}
	.row:hover {
		background: var(--surface-2);
	}
</style>
