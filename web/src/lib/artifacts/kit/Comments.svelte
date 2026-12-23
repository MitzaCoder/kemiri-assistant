<script lang="ts">
	import { untrack } from 'svelte';
	import { connection, persisted } from '../runtime/index';
	import { timeAgo } from './format';

	interface Comment {
		id: string;
		text: string;
		at: number;
	}

	interface Props {
		itemId: string;
		/** State key holding `{ [itemId]: Comment[] }`. */
		stateKey?: string;
		placeholder?: string;
		class?: string;
	}

	let {
		itemId,
		stateKey = 'comments',
		placeholder = 'Add a note…',
		class: className = ''
	}: Props = $props();

	const all = persisted<Record<string, Comment[]>>(
		untrack(() => stateKey),
		{}
	);
	const list = $derived(all.value[itemId] ?? []);
	let draft = $state('');

	function add() {
		const text = draft.trim();
		if (!text) return;
		const comment: Comment = {
			id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
			text,
			at: Date.now()
		};
		all.value = { ...all.value, [itemId]: [...list, comment] };
		draft = '';
	}

	function remove(id: string) {
		all.value = { ...all.value, [itemId]: list.filter((comment) => comment.id !== id) };
	}
</script>

<div class="flex flex-col gap-2 {className}">
	{#if list.length}
		<ul class="flex flex-col gap-1.5">
			{#each list as comment (comment.id)}
				<li class="border-line bg-surface rounded-xl border px-2.5 py-2">
					<div class="flex items-start gap-2">
						<p class="text-fg min-w-0 flex-1 text-[0.8125rem] whitespace-pre-wrap">
							{comment.text}
						</p>
						<button
							type="button"
							class="text-subtle hover:text-danger shrink-0 text-[0.6875rem]"
							aria-label="Delete comment"
							disabled={connection.readOnly}
							onclick={() => remove(comment.id)}
						>
							delete
						</button>
					</div>
					<p class="text-subtle mt-0.5 text-[0.6875rem]">{timeAgo(comment.at)}</p>
				</li>
			{/each}
		</ul>
	{/if}
	<form class="flex items-end gap-1.5" onsubmit={(event) => (event.preventDefault(), add())}>
		<textarea
			bind:value={draft}
			{placeholder}
			rows="2"
			disabled={connection.readOnly}
			class="border-line bg-surface text-fg placeholder:text-subtle min-h-9 flex-1 resize-y rounded-xl border px-2.5 py-1.5 text-[0.8125rem] focus-visible:border-accent-2 focus-visible:outline-none"
		></textarea>
		<button
			type="submit"
			class="h-9 rounded-xl bg-accent-2 px-3 text-[0.8125rem] font-medium text-white disabled:opacity-40"
			disabled={connection.readOnly || !draft.trim()}
		>
			Add
		</button>
	</form>
</div>
