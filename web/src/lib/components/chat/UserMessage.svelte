<script lang="ts">
	import { imageSrc } from '#lib/chat/images';
	import { resolve } from '$app/paths';
	import { CalendarClock, MessageCircleHeart, Sparkles } from '@lucide/svelte';
	import { parseCheckinPrompt } from '#lib/apps/checkins/prompt';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { clockTime, fullTime } from '#lib/chat/time';
	import { parseSkillBlock } from '#lib/chat/transcript';
	import type { ImageContent } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';
	import { parseTaskRun } from '#lib/tasks/run-prompt';

	let {
		text: raw,
		images = [],
		timestamp,
		pending = false
	}: { text: string; images?: ImageContent[]; timestamp?: number; pending?: boolean } = $props();

	const skill = $derived(parseSkillBlock(raw));
	// A scheduled run: its prompt is written like a document, so it is rendered as one.
	const run = $derived(skill ? undefined : parseTaskRun(raw));
	// A check-in: the assistant wrote the message for the model, so only its label shows.
	const checkin = $derived(skill || run ? undefined : parseCheckinPrompt(raw));
	const text = $derived(checkin ? '' : skill ? (skill.userMessage ?? '') : (run?.prompt ?? raw));
	const checkinLabel = $derived(
		checkin?.kind === 'evening'
			? m.checkin_label_evening()
			: checkin?.kind === 'manual'
				? m.checkin_label_manual()
				: m.checkin_label({ time: checkin?.slot ?? '' })
	);
</script>

<div class="group flex animate-rise flex-col items-end gap-1.5" class:opacity-70={pending}>
	{#if skill}
		<span
			class="inline-flex items-center gap-1.5 rounded-full border border-(--user-border) px-3 py-1 text-xs font-medium text-(--fg-muted)"
			title={skill.location}
		>
			<Sparkles class="size-3.5 text-(--color-accent-3)" />
			{m.skill_used({ name: skill.name })}
		</span>
	{/if}
	{#if run}
		<a
			href={resolve('/(chat)/tasks')}
			class="inline-flex max-w-[85%] items-center gap-1.5 rounded-full border border-(--user-border) px-3 py-1 text-xs font-medium text-(--fg-muted) transition-colors hover:text-(--fg)"
			title={run.header}
		>
			<CalendarClock class="size-3.5 shrink-0 text-(--color-accent-3)" />
			<span class="truncate">{m.task_run_label({ title: run.title })}</span>
		</a>
	{/if}
	{#if checkin}
		<a
			href={resolve('/(chat)/settings/[[section]]', { section: 'checkins' })}
			class="inline-flex max-w-[85%] items-center gap-1.5 rounded-full border border-(--user-border) px-3 py-1 text-xs font-medium text-(--fg-muted) transition-colors hover:text-(--fg)"
		>
			<MessageCircleHeart class="size-3.5 shrink-0 text-(--color-accent-3)" />
			<span class="truncate">{checkinLabel}</span>
		</a>
	{/if}
	{#if images.length}
		<div class="flex max-w-[85%] flex-wrap justify-end gap-2">
			{#each images as image, i (i)}
				<a
					href={imageSrc(image)}
					target="_blank"
					rel="noopener noreferrer"
					class="block overflow-hidden rounded-2xl border border-(--user-border)"
				>
					<img src={imageSrc(image)} alt="" class="max-h-56 max-w-full object-cover sm:max-h-64" />
				</a>
			{/each}
		</div>
	{/if}
	{#if text && run}
		<div
			class="bubble max-w-[85%] rounded-3xl rounded-br-lg border border-(--user-border) px-4 py-2.5 sm:max-w-[75%]"
		>
			<Markdown source={text} />
		</div>
	{:else if text}
		<div
			class="bubble max-w-[85%] rounded-3xl rounded-br-lg border border-(--user-border) px-4 py-2.5 text-[0.975rem] leading-relaxed whitespace-pre-wrap sm:max-w-[75%]"
		>
			{text}
		</div>
	{/if}
	{#if text || timestamp}
		<div class="flex items-center gap-1 text-xs text-(--fg-subtle)">
			{#if text}
				<div class="opacity-0 transition-opacity group-hover:opacity-100 max-sm:opacity-100">
					<CopyButton {text} />
				</div>
			{/if}
			{#if timestamp}
				<time datetime={new Date(timestamp).toISOString()} title={fullTime(timestamp)}>
					{clockTime(timestamp)}
				</time>
			{/if}
		</div>
	{/if}
</div>

<style>
	.bubble {
		background: var(--user-bubble);
		overflow-wrap: anywhere;
	}
</style>
