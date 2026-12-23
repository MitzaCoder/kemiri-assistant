<script lang="ts">
	import ModelError from './ModelError.svelte';
	import { CircleAlert, CircleStop, Scissors } from '@lucide/svelte';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import Orb from '#lib/components/Orb.svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import Widgets from '#lib/components/widgets/Widgets.svelte';
	import { clockTime, duration, fullTime } from '#lib/chat/time';
	import { assistantText } from '#lib/chat/transcript';
	import { historyNestedCalls, liveNestedCalls } from '#lib/chat/nested';
	import { touchedNotes } from '#lib/notes/touched';
	import type { AssistantMessage, NestedCall, RunningTool, ToolResultMessage } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';
	import { widgetsOf } from '#lib/widgets/protocol';
	import NestedCalls from './NestedCalls.svelte';
	import ThinkingBlock from './ThinkingBlock.svelte';
	import SpeakButton from './SpeakButton.svelte';
	import ToolCard from './ToolCard.svelte';
	import TurnNotes from './TurnNotes.svelte';

	let {
		messages,
		streaming,
		results,
		runningTools,
		nestedCalls = {},
		waiting = new Set<string>(),
		cwd,
		notes = [],
		modelName,
		latest = true,
		live = false,
		chat,
		speechEnabled = false,
		title
	}: {
		messages: AssistantMessage[];
		streaming: boolean;
		results: Map<string, ToolResultMessage>;
		runningTools: Record<string, RunningTool>;
		/** Nested calls of a running codemode script, by id (`NestedCall`). */
		nestedCalls?: Record<string, NestedCall>;
		/** Nested calls a guard question is about, so they show they wait for the user. */
		waiting?: ReadonlySet<string>;
		cwd?: string;
		/** The notes vault's names, to link the notes the turn's tool calls used. */
		notes?: string[];
		modelName: (provider: string, id: string) => string;
		/** The chat's last turn: its cards open unfolded, older ones as tiles. */
		latest?: boolean;
		/** The run is going: an artifact's card opens its page when it appears, not on a reload. */
		live?: boolean;
		/** The chat's id, to read the reply aloud; none for a chat not on the server yet. */
		chat?: string;
		/** The chat's name, for the lock screen and media keys while it is read. */
		speechEnabled?: boolean;
		title?: string;
	} = $props();

	const last = $derived(messages.at(-1));
	const usage = $derived(
		messages.reduce(
			(acc, msg) => ({
				input: acc.input + (msg.usage?.input ?? 0) + (msg.usage?.cacheRead ?? 0),
				output: acc.output + (msg.usage?.output ?? 0),
				cost: acc.cost + (msg.usage?.cost?.total ?? 0)
			}),
			{ input: 0, output: 0, cost: 0 }
		)
	);
	const models = $derived([...new Set(messages.map((msg) => modelName(msg.provider, msg.model)))]);
	const text = $derived(assistantText(messages));
	const touched = $derived(touchedNotes(messages, results, notes));
	const endedAt = $derived(last?.endedAt);
	const elapsed = $derived(endedAt ? endedAt - messages[0].timestamp : undefined);
	const compact = new Intl.NumberFormat(undefined, {
		notation: 'compact',
		maximumFractionDigits: 1
	});
</script>

<div class="flex animate-rise gap-3 sm:gap-4">
	<div class="hidden pt-0.5 sm:block">
		<Orb size={26} active={streaming} />
	</div>
	<div class="min-w-0 flex-1">
		{#each messages as message, mi (mi)}
			{@const lastMessage = streaming && mi === messages.length - 1}
			{#each message.content as block, bi (bi)}
				{@const liveBlock = lastMessage && bi === message.content.length - 1}
				{#if block.type === 'thinking'}
					<ThinkingBlock {block} active={liveBlock} />
				{:else if block.type === 'text'}
					{#if block.text}
						<Markdown source={block.text} streaming={liveBlock} class="my-2" />
					{/if}
				{:else if block.type === 'toolCall'}
					{@const result = results.get(block.id)}
					{@const widgets = widgetsOf(result?.details)}
					{@const nested = result?.nestedCalls
						? historyNestedCalls(result.nestedCalls, block.id, cwd)
						: liveNestedCalls(Object.values(nestedCalls), block.id, cwd, waiting)}
					<ToolCard
						call={block}
						{result}
						running={runningTools[block.id]}
						streaming={lastMessage}
						{cwd}
						{notes}
					/>
					{#if nested.length}
						<NestedCalls calls={nested} />
					{/if}
					{#if widgets.length}
						<Widgets {widgets} collapsed={!latest} {live} />
					{/if}
				{/if}
			{/each}

			{#if message.stopReason === 'error'}
				<div
					class="my-2 flex items-start gap-2 rounded-2xl border border-(--danger)/30 bg-(--danger)/8 px-3.5 py-2.5 text-sm text-(--danger)"
				>
					<CircleAlert class="mt-0.5 size-4 shrink-0" />
					{#if message.contextOverflow}
						{m.context_overflow()}
					{:else}
						<ModelError error={message.errorMessage} />
					{/if}
				</div>
			{:else if message.stopReason === 'aborted'}
				<p class="my-2 flex items-center gap-1.5 text-sm text-(--fg-subtle)">
					<CircleStop class="size-3.5" />
					{m.stopped()}
				</p>
			{:else if message.stopReason === 'length'}
				<p class="my-2 flex items-center gap-1.5 text-sm text-(--warning)">
					<Scissors class="size-3.5" />
					{m.truncated_length()}
				</p>
			{/if}
		{/each}

		{#if touched.length}
			<TurnNotes notes={touched} />
		{/if}

		{#if streaming && last && last.content.length === 0}
			<p class="my-2 shimmer-text text-sm font-medium">{m.working()}</p>
		{/if}

		{#if streaming && chat}
			<!-- Read while it is written: the audio keeps up with the reply. -->
			<div class="mt-1 flex items-center text-xs text-(--fg-subtle)">
				{#if speechEnabled}<SpeakButton
						{chat}
						turn={messages[0].timestamp}
						{title}
						class="-ml-1.5"
					/>{/if}
			</div>
		{:else if !streaming}
			<div
				class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--fg-subtle) opacity-80 transition-opacity hover:opacity-100"
			>
				{#if text}
					<span class="-ml-1.5 inline-flex items-center">
						<CopyButton {text} />
						{#if chat}
							{#if speechEnabled}<SpeakButton {chat} turn={messages[0].timestamp} {title} />{/if}
						{/if}
					</span>
				{/if}
				{#if endedAt}
					<time datetime={new Date(endedAt).toISOString()} title={fullTime(endedAt)}>
						{clockTime(endedAt)}
					</time>
				{/if}
				{#if elapsed !== undefined}
					<span title={m.response_time()}>{duration(elapsed)}</span>
				{/if}
				<span>{models.join(' → ')}</span>
				{#if usage.output}
					<span title={m.tokens_title({ input: usage.input, output: usage.output })}>
						↑{compact.format(usage.input)} ↓{compact.format(usage.output)}
					</span>
				{/if}
				{#if usage.cost > 0}
					<span>${usage.cost < 0.01 ? usage.cost.toFixed(4) : usage.cost.toFixed(2)}</span>
				{/if}
			</div>
		{/if}
	</div>
</div>
