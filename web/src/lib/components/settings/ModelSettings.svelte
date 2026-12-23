<script lang="ts">
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { TriangleAlert } from '@lucide/svelte';
	import { getShell } from '#lib/chat/shell.svelte';
	import EffortPicker from '#lib/components/chat/EffortPicker.svelte';
	import ModelPicker from '#lib/components/chat/ModelPicker.svelte';
	import { errorText } from '#lib/errors';
	import type { ModelInfo, ModelRef, Settings, ThinkingLevel } from '#lib/pi/types';
	import {
		DEFAULT_USE_EFFORT,
		MODEL_USES,
		fitLevel,
		levelsFor,
		patchedSettings,
		type ModelChoice,
		type ModelUse,
		type SettingsPatch
	} from '#lib/pi/uses';
	import { m } from '#lib/paraglide/messages.js';
	import { getSettings } from '#lib/settings.remote';

	let { onsaved }: { onsaved: () => void } = $props();

	const shell = getShell();
	const remoteSettings = getSettings();
	// Shown from the browser's copy when the server is out of reach, with the changes waiting to be sent.
	const settings = offlineQuery(remoteSettings, () => offline.catalog);

	// The shell's catalog carries the settings it was loaded with; shown until the fresh ones come.
	const current = $derived<Settings>(settings.current ?? shell.catalog);
	const find = (ref: ModelRef | null | undefined) =>
		ref
			? shell.catalog.models.find((x) => x.provider === ref.provider && x.id === ref.id)
			: undefined;
	const model = $derived(find(current.defaultModel));

	const USES: Record<ModelUse, { title: () => string; hint: () => string }> = {
		tasks: { title: m.settings_use_tasks, hint: m.settings_use_tasks_hint },
		checkins: {
			title: m.settings_use_checkins,
			hint: () => m.settings_use_checkins_hint({ assistant: offline.assistantName })
		},
		triage: { title: m.settings_use_triage, hint: m.settings_use_triage_hint },
		drafts: {
			title: m.settings_use_drafts,
			hint: () => m.settings_use_drafts_hint({ assistant: offline.assistantName })
		},
		guard: {
			title: m.settings_use_guard,
			hint: () => m.settings_use_guard_hint({ assistant: offline.assistantName })
		},
		speech: {
			title: m.settings_use_speech,
			hint: () => m.settings_use_speech_hint({ assistant: offline.assistantName })
		},
		subagents: { title: m.settings_use_subagents, hint: m.settings_use_subagents_hint }
	};

	/** The model a part follows when none is picked: the chats'. */
	const followed = (s: Settings): ModelRef => s.defaultModel;

	let error = $state<string>();

	/** Saves a change, offline too: shown at once, and from the browser's copy until the server has it. */
	async function save(patch: SettingsPatch) {
		error = undefined;
		const before = current;
		const release = remoteSettings.withOverride((s) =>
			patchedSettings(s, patch, shell.catalog.models)
		);
		try {
			const outcome = await offline.settings(patch, before);
			const saved =
				outcome.kind === 'sent'
					? (outcome.result as Settings)
					: patchedSettings(before, patch, shell.catalog.models);
			if (outcome.kind === 'sent') remoteSettings.set(saved);
			// New chats and the task form read these from the shell.
			shell.catalog = { ...shell.catalog, ...saved };
			onsaved();
		} catch (err) {
			error = m.settings_save_failed({ error: errorText(err) });
		} finally {
			release();
		}
	}

	const onModel = (info: ModelInfo) =>
		save({ defaultModel: { provider: info.provider, id: info.id } });
	const onEffort = (level: ThinkingLevel) => save({ defaultThinkingLevel: level });
	const choose = (use: ModelUse, change: Partial<ModelChoice>) => save({ uses: { [use]: change } });
</script>

<section class="flex flex-col gap-1">
	<h2 class="settings-heading">{m.settings_new_chats()}</h2>
	<p class="px-1 pb-1 text-sm text-(--fg-muted)">{m.settings_new_chats_hint()}</p>

	<div class="settings-card">
		<div class="settings-row">
			<div class="min-w-0 flex-1">
				<p class="font-medium">{m.settings_model()}</p>
				{#if model}
					<p class="truncate font-mono text-[0.6875rem] text-(--fg-subtle)">
						{model.provider}/{model.id}
					</p>
				{/if}
			</div>
			<div class="max-w-44 shrink-0 sm:max-w-none">
				<ModelPicker
					models={shell.catalog.models}
					value={current.defaultModel}
					onchange={onModel}
					align="end"
					side="below"
				/>
			</div>
		</div>
		<div class="settings-row">
			<div class="min-w-0 flex-1">
				<p class="font-medium">{m.settings_effort()}</p>
				<p class="text-xs text-(--fg-subtle)">
					{model?.reasoning === false ? m.settings_effort_none() : m.settings_effort_hint()}
				</p>
			</div>
			<EffortPicker
				levels={model?.thinkingLevels ?? []}
				value={current.defaultThinkingLevel}
				onchange={onEffort}
				align="end"
				side="below"
				labeled
			/>
		</div>
	</div>
	<p class="px-1 pt-1 text-xs text-(--fg-subtle)">
		{m.settings_stored({ assistant: offline.assistantName })}
	</p>
</section>

<section class="flex flex-col gap-1 pt-3">
	<h2 class="settings-heading">{m.settings_uses()}</h2>
	<p class="px-1 pb-1 text-sm text-(--fg-muted)">{m.settings_uses_hint()}</p>

	<div class="settings-card">
		{#each MODEL_USES as use (use)}
			{@const info = current.uses[use]}
			{@const runs = find(info.runs.model)}
			<div class="settings-row flex-wrap">
				<div class="min-w-56 flex-1">
					<p class="font-medium">{USES[use].title()}</p>
					<p class="text-xs text-(--fg-subtle)">{USES[use].hint()}</p>
					{#if info.unavailable && info.model}
						<p class="mt-1 flex items-start gap-1.5 text-xs text-(--warning)" role="status">
							<TriangleAlert class="mt-px size-3.5 shrink-0" />
							{m.settings_use_unavailable({ model: `${info.model.provider}/${info.model.id}` })}
						</p>
					{/if}
				</div>
				<div class="ml-auto flex max-w-full min-w-0 shrink-0 items-center gap-1.5">
					<ModelPicker
						models={shell.catalog.models}
						value={info.model ?? info.runs.model}
						onchange={(x) => choose(use, { model: { provider: x.provider, id: x.id } })}
						follow={{
							label: m.settings_use_chats(),
							model: followed(current),
							on: !info.model,
							select: () => choose(use, { model: null })
						}}
						align="end"
						side="below"
					/>
					<EffortPicker
						levels={levelsFor(use, runs?.thinkingLevels ?? [])}
						value={info.runs.thinkingLevel}
						onchange={(level) => choose(use, { thinkingLevel: level })}
						follow={{
							label: DEFAULT_USE_EFFORT[use] ? m.settings_use_default() : m.settings_use_chats(),
							level: fitLevel(
								levelsFor(use, runs?.thinkingLevels ?? []),
								DEFAULT_USE_EFFORT[use] ?? current.defaultThinkingLevel
							),
							on: !info.thinkingLevel,
							select: () => choose(use, { thinkingLevel: null })
						}}
						align="end"
						side="below"
						labeled
					/>
				</div>
			</div>
		{/each}
	</div>

	{#if error}
		<p class="px-1 pt-1 text-sm text-(--danger)" role="alert">{error}</p>
	{/if}
	<p class="px-1 pt-1 text-xs text-(--fg-subtle)">
		{m.settings_uses_stored({ assistant: offline.assistantName })}
	</p>
</section>
