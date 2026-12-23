<script lang="ts">
	import { fade, scale } from 'svelte/transition';
	import { CircleAlert, TriangleAlert, X } from '@lucide/svelte';
	import { portal } from '#lib/actions/portal';
	import { clockTime } from '#lib/chat/time';
	import { getLocale } from '#lib/paraglide/runtime';
	import { formatRunTime } from '#lib/tasks/schedule';
	import type { NeedsYou } from '#lib/offline/changes';
	import { offline } from '#lib/offline/store.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * What the user decides about (`docs/OFFLINE.md`; the Android app's
	 * `NeedsYouSheet`): changes made offline that met others made elsewhere,
	 * changes to what was deleted elsewhere, and changes the server refused.
	 */

	const open = $derived(offline.needsYouOpen && offline.needsYou.length > 0);
	const close = () => (offline.needsYouOpen = false);

	const fullTime = (ms: number) => formatRunTime(ms, getLocale());
	const chatTitle = (id: string) => offline.chats?.find((c) => c.id === id)?.title ?? '';
	const str = (o: unknown, key: string) => {
		const v = (o as Record<string, unknown> | undefined)?.[key];
		return typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;
	};

	function what(entry: NeedsYou): string {
		const c = entry.change;
		switch (c.kind) {
			case 'reminder': {
				const known = offline.reminders?.find((r) => r.id === c.reminder);
				return m.needs_you_reminder({
					text: c.text ?? known?.text ?? str(entry.current, 'text') ?? ''
				});
			}
			case 'message': {
				const chat = chatTitle(c.chat);
				return chat ? m.needs_you_message({ chat }) : m.needs_you_message_deleted();
			}
			case 'chat':
				return m.needs_you_new_chat();
			case 'task': {
				const known = offline.tasks?.find((t) => t.id === c.task);
				return m.needs_you_task({
					title: c.input?.title ?? known?.title ?? str(entry.current, 'title') ?? ''
				});
			}
			case 'settings':
				return m.needs_you_settings_models();
			case 'checkins':
				return m.needs_you_settings_checkins();
			case 'triage':
				return m.needs_you_settings_triage();
			default:
				return m.needs_you_chat({ chat: chatTitle(c.chat) });
		}
	}

	function did(entry: NeedsYou): string {
		const c = entry.change;
		if (c.kind === 'message') return `“${c.text.slice(0, 200)}”`;
		if (c.kind === 'delete-chat') return m.needs_you_did_deleted();
		if (c.kind === 'task')
			return c.action === 'delete'
				? m.needs_you_did_deleted()
				: c.action === 'enabled'
					? c.enabled
						? m.needs_you_did_resumed()
						: m.needs_you_did_paused()
					: m.needs_you_did_changed();
		if (c.kind !== 'reminder') return m.needs_you_did_changed();
		switch (c.action) {
			case 'create':
				return m.needs_you_did_set({ time: fullTime(c.at ?? 0) });
			case 'set':
				return c.at ? m.needs_you_did_moved({ time: fullTime(c.at) }) : m.needs_you_did_accepted();
			case 'done':
				return m.needs_you_did_done();
			case 'cancel':
				return m.needs_you_did_cancelled();
			case 'delete':
				return m.needs_you_did_deleted();
		}
	}

	function happened(entry: NeedsYou): string {
		if (entry.kind === 'gone') return m.needs_you_now_gone();
		if (entry.kind === 'refused') return m.needs_you_now_refused({ error: entry.message });
		const c = entry.change;
		if (c.kind === 'reminder' && entry.current) {
			const status = str(entry.current, 'status');
			const label =
				status === 'fired'
					? m.reminder_status_fired()
					: status === 'done'
						? m.reminder_status_done()
						: status === 'dismissed'
							? m.reminder_status_dismissed()
							: status === 'cancelled'
								? m.reminder_status_cancelled()
								: status === 'suggested'
									? m.needs_you_status_suggested()
									: m.needs_you_status_set();
			const at = Number(str(entry.current, 'at'));
			return m.needs_you_now_reminder({ status: label, time: at ? fullTime(at) : '' });
		}
		if (c.kind === 'delete-chat') return m.needs_you_now_chat_changed();
		if (entry.fields?.length) return m.needs_you_now_fields({ fields: entry.fields.join(', ') });
		return m.needs_you_now_changed();
	}

	function keepLabel(entry: NeedsYou): string {
		if (entry.kind === 'conflict') return m.needs_you_keep_mine();
		if (entry.kind === 'refused') return m.needs_you_try_again();
		if (entry.change.kind === 'message') return m.needs_you_new_chat_send();
		return m.needs_you_set_again();
	}
</script>

<svelte:window onkeydown={(e) => open && e.key === 'Escape' && close()} />

{#if open}
	<div
		use:portal
		class="fixed inset-0 z-50 grid place-items-end bg-black/45 p-3 backdrop-blur-sm sm:place-items-center"
		transition:fade={{ duration: 150 }}
		onclick={(e) => e.target === e.currentTarget && close()}
		role="presentation"
	>
		<div
			class="mb-[env(safe-area-inset-bottom)] flex max-h-[85dvh] w-full max-w-lg flex-col rounded-3xl border border-(--border) bg-(--bg) shadow-(--shadow-lg)"
			transition:scale={{ start: 0.96, duration: 180 }}
			role="dialog"
			aria-modal="true"
			aria-labelledby="needs-you-title"
		>
			<div class="flex items-center gap-2 px-5 pt-5">
				<h2 id="needs-you-title" class="flex-1 text-lg font-semibold">{m.needs_you_title()}</h2>
				<button type="button" class="icon-btn" onclick={close} aria-label={m.close()}>
					<X class="size-4" />
				</button>
			</div>
			<p class="px-5 pt-1 text-sm text-(--fg-muted)">{m.needs_you_intro()}</p>
			<div class="flex min-h-0 flex-col gap-3 overflow-y-auto p-5">
				{#each offline.needsYou as entry (entry.change.id)}
					<div
						class="flex flex-col gap-1 rounded-2xl border border-(--border) bg-(--surface)/60 p-3.5"
					>
						<p class="flex items-center gap-1.5 text-sm font-semibold">
							{#if entry.kind === 'refused'}
								<CircleAlert class="size-3.5 shrink-0 text-(--warning)" />
							{:else}
								<TriangleAlert class="size-3.5 shrink-0 text-(--warning)" />
							{/if}
							<span class="min-w-0 break-words">{what(entry)}</span>
						</p>
						<p class="text-sm">
							{m.needs_you_yours({ time: clockTime(entry.change.madeAt), what: did(entry) })}
						</p>
						<p class="text-sm text-(--fg-muted)">{happened(entry)}</p>
						<div class="mt-1.5 flex justify-end gap-2">
							<button type="button" class="btn" onclick={() => offline.letGo(entry)}>
								{entry.kind === 'conflict' ? m.needs_you_keep_theirs() : m.needs_you_let_go()}
							</button>
							{#if offline.canKeep(entry)}
								<button type="button" class="btn primary" onclick={() => offline.keepMine(entry)}>
									{keepLabel(entry)}
								</button>
							{/if}
						</div>
					</div>
				{/each}
			</div>
		</div>
	</div>
{/if}

<style>
	.btn {
		height: 2.25rem;
		padding: 0 1rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		font-size: 0.875rem;
		font-weight: 550;
		transition: background 0.15s;
	}
	.btn:hover {
		background: var(--surface-2);
	}
	.btn.primary {
		border: 0;
		color: white;
		background: var(--grad);
	}
</style>
