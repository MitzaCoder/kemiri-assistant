<script lang="ts">
	import { changeId } from '#lib/offline/changes';
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { resolve } from '$app/paths';
	import { ArrowRight } from '@lucide/svelte';
	import type { TriageState } from '#lib/apps/notifications/types';
	import { fullTime } from '#lib/chat/time';
	import { errorText } from '#lib/errors';
	import { getTriageState } from '#lib/notifications.remote';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime';
	import { formatRunTime } from '#lib/tasks/schedule';

	/** Whether the assistant reads new notifications to suggest reminders, and how its last run went. */
	let { onsaved }: { onsaved: () => void } = $props();

	const remoteTriage = getTriageState();
	// Shown from the browser's copy when the server is out of reach, with the change waiting to be sent.
	const triage = offlineQuery(remoteTriage, () => offline.triage);
	/** The last state that came, kept while the next one loads. */
	let shown = $state<TriageState>();
	$effect(() => {
		if (triage.current) shown = triage.current;
	});

	let busy = $state(false);
	let error = $state<string>();

	async function toggle() {
		if (!shown) return;
		busy = true;
		error = undefined;
		try {
			// Offline too: switched when the network is back, shown meanwhile.
			const now = shown;
			const outcome = await offline.submit({
				kind: 'triage',
				id: changeId(),
				madeAt: Date.now(),
				enabled: !now.enabled,
				base: now.enabled
			});
			if (outcome.kind === 'refused') throw new Error(outcome.message);
			if (outcome.kind === 'needs-you') throw new Error(m.needs_you_toast());
			if (outcome.kind === 'sent') {
				shown = outcome.result as TriageState;
				remoteTriage.set(shown);
			} else shown = { ...now, enabled: !now.enabled };
			void offline.pull('settings');
			onsaved();
		} catch (err) {
			error = m.settings_save_failed({ error: errorText(err) });
		} finally {
			busy = false;
		}
	}
</script>

<section class="flex flex-col gap-1">
	<h2 class="settings-heading">{m.settings_tab_reminders()}</h2>
	<div class="settings-card">
		<div class="settings-row">
			<div class="min-w-0 flex-1">
				<p class="font-medium">{m.settings_triage()}</p>
				<p class="text-xs text-(--fg-subtle)">
					{m.settings_triage_hint({ assistant: offline.assistantName })}
				</p>
				{#if shown?.enabled && shown.lastError}
					<p class="mt-1 text-xs text-(--danger)">
						{m.settings_triage_failed({ error: shown.lastError })}
					</p>
				{:else if shown?.enabled && shown.lastRunAt}
					<p class="mt-1 text-xs text-(--fg-subtle)" title={fullTime(shown.lastRunAt)}>
						{m.settings_triage_last({ time: formatRunTime(shown.lastRunAt, getLocale()) })}
					</p>
				{/if}
			</div>
			<button
				type="button"
				role="switch"
				class="switch"
				aria-checked={shown?.enabled ?? false}
				aria-label={m.settings_triage()}
				disabled={!shown || busy}
				onclick={toggle}
			></button>
		</div>
		<a
			class="settings-row link"
			href={resolve('/(chat)/settings/[[section]]', { section: 'models' })}
			data-sveltekit-noscroll
			data-sveltekit-replacestate
		>
			<span class="min-w-0 flex-1 text-(--fg-muted)">{m.settings_triage_model()}</span>
			<ArrowRight class="size-4 shrink-0 text-(--fg-subtle)" />
		</a>
	</div>
	{#if error}
		<p class="px-1 text-xs text-(--danger)" role="alert">{error}</p>
	{/if}
</section>

<style>
	.link {
		transition: background 0.15s;
	}
	.link:hover {
		background: var(--surface-2);
	}
</style>
