<script lang="ts">
	import { resolve } from '$app/paths';
	import { FilePenLine, FilePlus, FileText } from '@lucide/svelte';
	import { encodeNotePath } from '#lib/notes/paths';
	import type { NoteAction, TouchedNote } from '#lib/notes/touched';
	import { m } from '#lib/paraglide/messages.js';

	/** The notes a turn's tool calls wrote, edited or read, each a link to it. */
	let { notes }: { notes: TouchedNote[] } = $props();

	const icons = { written: FilePlus, edited: FilePenLine, read: FileText };
	const labels: Record<NoteAction, () => string> = {
		written: m.note_written,
		edited: m.note_edited_by_turn,
		read: m.note_read
	};
</script>

<ul class="my-2 flex flex-wrap gap-1.5" aria-label={m.notes_touched()}>
	{#each notes as note (note.path)}
		{@const Icon = icons[note.action]}
		<li class="min-w-0">
			<a
				href={resolve('/(chat)/notes/[...path]', { path: encodeNotePath(note.path) })}
				class="note flex h-7 max-w-full items-center gap-1.5 rounded-full px-2.5 text-xs"
				class:changed={note.action !== 'read'}
				title={note.path}
			>
				<Icon class="size-3.5 shrink-0" />
				<span class="truncate font-medium">{note.path.slice(note.path.lastIndexOf('/') + 1)}</span>
				<span class="action shrink-0">{labels[note.action]()}</span>
			</a>
		</li>
	{/each}
</ul>

<style>
	.note {
		border: 1px solid var(--border);
		background: color-mix(in oklab, var(--surface) 60%, transparent);
		color: var(--fg-muted);
		transition:
			background 0.15s,
			color 0.15s;
	}
	.note:hover {
		background: var(--surface-2);
		color: var(--fg);
	}
	.note.changed {
		border-color: color-mix(in oklab, var(--color-accent-2) 30%, transparent);
		background: color-mix(in oklab, var(--color-accent-2) 8%, transparent);
		color: var(--color-accent-2);
	}
	.note.changed:hover {
		background: color-mix(in oklab, var(--color-accent-2) 14%, transparent);
	}
	.action {
		color: var(--fg-subtle);
	}
</style>
