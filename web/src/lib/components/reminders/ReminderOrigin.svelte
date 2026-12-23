<script lang="ts">
	import { offline } from '#lib/offline/store.svelte';
	import { resolve } from '$app/paths';
	import { MessageSquare, Smartphone, Sparkles, UserRound } from '@lucide/svelte';
	import { whoOf } from '#lib/apps/notifications/types';
	import type { Reminder } from '#lib/apps/reminders/types';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * Where a reminder came from, on one line: the notification it is about
	 * (a link to it while it is kept), the chat it was set in (a link to
	 * it), or the user. `compact` is the chips a closed row shows, without
	 * the link; the details show it whole. `onnavigate` runs before a link
	 * opens.
	 */
	let {
		reminder,
		onnavigate,
		compact = false
	}: { reminder: Reminder; onnavigate?: () => void; compact?: boolean } = $props();

	// The newest: what the reminder is most about.
	const first = $derived(reminder.notifications.at(-1));
	const more = $derived(reminder.notifications.length - 1);
</script>

{#if first}
	{@const who = whoOf(first)}
	{@const label = who === first.app ? first.app : `${first.app} · ${who}`}
	{@const hint = [
		reminder.by === 'triage'
			? m.reminder_origin_suggested({ assistant: offline.assistantName })
			: m.reminder_origin_notification(),
		first.kept ? m.reminder_open_notification() : m.reminder_origin_gone()
	].join(' · ')}
	{#if compact}
		<span class="origin compact" title={hint}>
			{#if reminder.by === 'triage'}<Sparkles class="size-3" />{:else}<Smartphone
					class="size-3"
				/>{/if}
			<span class="truncate">{label}</span>
			{#if more > 0}<span class="shrink-0">+{more}</span>{/if}
		</span>
	{:else if first.kept}
		<a
			class="origin link"
			href={`${resolve('/(chat)/notifications')}?n=${first.id}`}
			title={hint}
			onclick={onnavigate}
		>
			{#if reminder.by === 'triage'}<Sparkles class="size-3" />{:else}<Smartphone
					class="size-3"
				/>{/if}
			<span class="truncate">{label}</span>
			{#if more > 0}<span class="shrink-0">+{more}</span>{/if}
		</a>
	{:else}
		<span class="origin" title={hint}>
			{#if reminder.by === 'triage'}<Sparkles class="size-3" />{:else}<Smartphone
					class="size-3"
				/>{/if}
			<span class="truncate">{label}</span>
			{#if more > 0}<span class="shrink-0">+{more}</span>{/if}
		</span>
	{/if}
{:else if reminder.chat}
	{@const title = reminder.chat.title ?? m.reminder_origin_chat()}
	{#if compact}
		<span
			class="origin compact"
			title={m.reminder_origin_set_in_chat({ assistant: offline.assistantName })}
		>
			<MessageSquare class="size-3" />
			<span class="truncate">{title}</span>
		</span>
	{:else if reminder.chat.kept}
		<a
			class="origin link"
			href={resolve('/(chat)/c/[id]', { id: reminder.chat.id })}
			title={`${m.reminder_origin_set_in_chat({ assistant: offline.assistantName })} · ${m.reminder_open_chat()}`}
			onclick={onnavigate}
		>
			<MessageSquare class="size-3" />
			<span class="truncate">{title}</span>
		</a>
	{:else}
		<span
			class="origin"
			title={m.reminder_origin_set_in_chat({ assistant: offline.assistantName })}
		>
			<MessageSquare class="size-3" />
			<span class="truncate">{title}</span>
		</span>
	{/if}
{:else}
	<span class="origin" class:compact>
		<UserRound class="size-3" />
		<span class="truncate">{m.reminder_origin_you()}</span>
	</span>
{/if}

<style>
	.origin {
		display: inline-flex;
		min-width: 0;
		max-width: 100%;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.75rem;
		color: var(--fg-subtle);
	}
	/* A chip on a closed row, where the details carry the link. */
	.origin.compact {
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		font-size: 0.6875rem;
		background: var(--surface-2);
	}
	.origin :global(svg) {
		flex-shrink: 0;
	}
	.link {
		border-radius: 0.375rem;
		transition: color 0.15s;
	}
	.link:hover {
		color: var(--color-accent-2);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
</style>
