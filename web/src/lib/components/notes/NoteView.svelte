<script lang="ts">
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ArrowLeft, FileText, Link2 } from '@lucide/svelte';
	import { clockTime, fullTime } from '#lib/chat/time';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import Orb from '#lib/components/Orb.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import { errorText } from '#lib/errors';
	import { getNote } from '#lib/notes.remote';
	import { encodeNotePath } from '#lib/notes/paths';
	import { m } from '#lib/paraglide/messages.js';

	let { path }: { path: string } = $props();

	const note = $derived(
		offlineQuery(getNote(path), () => offline.notes?.find((n) => n.path === path))
	);
	const title = $derived(path.slice(path.lastIndexOf('/') + 1));
	const missing = $derived((note.error as { status?: number } | undefined)?.status === 404);

	/** Reached from another page of the app, such as the chat that named the note: back returns there. */
	let inApp = $state(false);
	afterNavigate(({ from }) => {
		inApp = !!from;
	});

	$effect(() => {
		document.title = `${title} · Kemiri Assistant`;
	});

	$effect(() => {
		// the assistant may edit the note while you read it; poll while the page is on screen.
		const query = note;
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void query.refresh();
		}, 10_000);
		return () => clearInterval(timer);
	});
</script>

<div class="flex h-full min-w-0 flex-col">
	<PageHeader {title}>
		{#snippet leading()}
			<a
				href={resolve('/(chat)/notes')}
				onclick={(e) => {
					if (!inApp || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
					e.preventDefault();
					history.back();
				}}
				class="icon-btn size-9"
				aria-label={inApp ? m.back() : m.notes_back()}
				title={inApp ? m.back() : m.notes_back()}
			>
				<ArrowLeft class="size-4.5" />
			</a>
		{/snippet}
	</PageHeader>

	{#key path}
		<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
			<article class="mx-auto flex w-full max-w-3xl flex-col px-4 pt-2 pb-16 sm:px-6">
				{#if note.current}
					{@const current = note.current}
					<p class="flex gap-1.5 text-xs text-(--fg-subtle)">
						{#if current.folder}
							<span class="truncate">{current.folder}</span>
							<span aria-hidden="true">·</span>
						{/if}
						<time
							class="shrink-0"
							datetime={new Date(current.modified).toISOString()}
							title={fullTime(current.modified)}
							>{m.note_edited({ time: clockTime(current.modified) })}</time
						>
					</p>
					<h1 class="mt-1 text-gradient text-[1.75rem] leading-tight font-bold tracking-tight">
						{current.title}
					</h1>

					{#if current.properties.length}
						<dl class="props mt-4 grid gap-x-4 gap-y-1.5 rounded-xl px-4 py-3 text-sm">
							{#each current.properties as property (property.key)}
								<dt class="text-(--fg-subtle)">{property.key}</dt>
								<dd class="flex min-w-0 flex-wrap gap-1 text-(--fg-muted)">
									{#if property.key === 'tags' || property.key === 'aliases'}
										{#each property.values as value (value)}
											<span class="tag">{property.key === 'tags' ? `#${value}` : value}</span>
										{/each}
									{:else}
										<span class="min-w-0 break-words">{property.values.join(', ')}</span>
									{/if}
								</dd>
							{/each}
						</dl>
					{/if}

					<Markdown source={current.body} class="mt-5" />

					{#if current.backlinks.length}
						<section class="mt-10 border-t border-(--border) pt-4">
							<h2
								class="flex items-center gap-1.5 text-[0.6875rem] font-semibold tracking-wide text-(--fg-subtle) uppercase"
							>
								<Link2 class="size-3.5" />
								{m.note_backlinks()}
							</h2>
							<ul class="mt-2 flex flex-col">
								{#each current.backlinks as link (link.path)}
									<li>
										<a
											href={resolve('/(chat)/notes/[...path]', {
												path: encodeNotePath(link.path)
											})}
											class="backlink -mx-2 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm"
										>
											<FileText class="size-3.5 shrink-0 text-(--fg-subtle)" />
											<span class="truncate">{link.title}</span>
											{#if link.folder}
												<span class="truncate text-xs text-(--fg-subtle)">{link.folder}</span>
											{/if}
										</a>
									</li>
								{/each}
							</ul>
						</section>
					{/if}
				{:else if missing}
					<div class="flex flex-col items-center gap-3 py-12 text-center text-(--fg-subtle)">
						<FileText class="size-8" />
						<p class="text-sm">{m.note_not_found()}</p>
						<a href={resolve('/(chat)/notes')} class="chip border border-(--border)">
							<ArrowLeft class="size-4" />
							{m.notes_back()}
						</a>
					</div>
				{:else if note.error}
					<p class="text-sm text-(--danger)" role="alert">
						{m.note_error({ error: errorText(note.error) })}
					</p>
				{:else}
					<div class="flex justify-center py-12"><Orb size={32} active /></div>
				{/if}
			</article>
		</div>
	{/key}
</div>

<style>
	.props {
		grid-template-columns: max-content minmax(0, 1fr);
		border: 1px solid var(--border);
		background: color-mix(in oklab, var(--surface) 60%, transparent);
	}
	.tag {
		border-radius: 999px;
		background: color-mix(in oklab, var(--color-accent-2) 12%, transparent);
		padding: 0.05rem 0.55rem;
		font-size: 0.8125rem;
		color: var(--color-accent-2);
	}
	.backlink {
		color: var(--fg-muted);
	}
	.backlink:hover {
		background: var(--surface-2);
		color: var(--fg);
	}
</style>
