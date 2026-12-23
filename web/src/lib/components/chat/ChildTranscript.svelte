<script lang="ts">
	import { X } from '@lucide/svelte';
	import { errorText } from '#lib/errors';
	import { buildTranscript, toolResults, userText } from '#lib/chat/transcript';
	import type { SubagentInfo, SubagentTranscript } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';
	import AssistantTurn from './AssistantTurn.svelte';
	import EventCard from './EventCard.svelte';
	import UserMessage from './UserMessage.svelte';

	let {
		chat,
		child,
		cwd,
		notes = [],
		modelName,
		onclose
	}: {
		chat: string;
		child: SubagentInfo;
		cwd?: string;
		notes?: string[];
		modelName: (provider: string, id: string) => string;
		onclose: () => void;
	} = $props();

	let transcript = $state<SubagentTranscript>();
	let failed = $state<string>();
	$effect(() => {
		fetch(`/api/sessions/${chat}/subagents/${child.id}/transcript`)
			.then(async (response) => {
				if (!response.ok) throw new Error(await response.text());
				return (await response.json()) as SubagentTranscript;
			})
			.then((copy) => (transcript = copy))
			.catch((err) => (failed = errorText(err)));
	});

	const items = $derived(transcript ? buildTranscript(transcript.messages, undefined) : []);
	const results = $derived(transcript ? toolResults(transcript.messages) : new Map());
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

<div class="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
	<button
		type="button"
		class="absolute inset-0 bg-black/40"
		aria-label={m.dismiss()}
		onclick={onclose}
	></button>
	<div
		class="relative flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-(--border) bg-(--bg) shadow-(--shadow-lg) sm:rounded-3xl"
	>
		<header class="flex shrink-0 items-center gap-2 border-b border-(--border) px-4 py-3">
			<span class="shrink-0 font-mono text-xs text-(--fg-subtle)">{child.id}</span>
			<h2 class="min-w-0 flex-1 truncate text-sm font-semibold">
				{transcript?.title || child.title}
			</h2>
			<button type="button" class="icon-btn size-8" aria-label={m.dismiss()} onclick={onclose}>
				<X class="size-4" />
			</button>
		</header>
		<div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
			{#if failed}
				<p class="text-sm text-(--danger)">{m.subagent_transcript_failed()}</p>
			{:else if !transcript}
				<p class="shimmer-text text-sm text-(--fg-subtle)">{m.working()}</p>
			{:else}
				<div class="flex flex-col gap-6">
					{#each items as item (item.key)}
						{#if item.kind === 'user'}
							<UserMessage
								text={userText(item.message)}
								timestamp={item.message.timestamp}
								images={typeof item.message.content === 'string'
									? []
									: item.message.content.filter((c) => c.type === 'image')}
							/>
						{:else if item.kind === 'turn'}
							<AssistantTurn
								messages={item.messages}
								streaming={false}
								{results}
								runningTools={{}}
								{cwd}
								{notes}
								{modelName}
								latest={false}
							/>
						{:else}
							<EventCard {item} />
						{/if}
					{/each}
				</div>
			{/if}
		</div>
	</div>
</div>
