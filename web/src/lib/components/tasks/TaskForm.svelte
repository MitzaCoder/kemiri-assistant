<script lang="ts">
	import { getSessions } from '#lib/chat.remote';
	import { getShell } from '#lib/chat/shell.svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { errorText } from '#lib/errors';
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime';
	import {
		formatRunTime,
		fromLocalTime,
		parseCron,
		parseRunTime,
		TIME_ZONE,
		toLocalTime
	} from '#lib/tasks/schedule';
	import { getTasks } from '#lib/tasks.remote';
	import type { TaskInfo } from '#lib/tasks/types';

	/** Creates a task, or edits `task`. */
	let { task, ondone }: { task?: TaskInfo; ondone: () => void } = $props();

	const shell = getShell();
	const sessions = offlineQuery(getSessions(), () => offline.chats);

	const PRESETS = [
		{ label: m.task_preset_weekdays, cron: '0 8 * * 1-5' },
		{ label: m.task_preset_daily, cron: '0 8 * * *' },
		{ label: m.task_preset_mondays, cron: '0 9 * * 1' },
		{ label: m.task_preset_hourly, cron: '0 * * * *' }
	];

	// The form edits a copy; each opening gets a fresh instance.
	// svelte-ignore state_referenced_locally
	const initial = task;
	let title = $state(initial?.title ?? '');
	let prompt = $state(initial?.prompt ?? '');
	let kind = $state(initial?.schedule.kind ?? 'once');
	let at = $state(
		initial?.schedule.kind === 'once'
			? initial.schedule.at
			: toLocalTime(parseRunTime('tomorrow 08:00')!)
	);
	let cron = $state(initial?.schedule.kind === 'cron' ? initial.schedule.cron : '0 8 * * 1-5');
	let sessionId = $state(initial?.sessionId ?? '');
	let modelKey = $state(initial?.model ? `${initial.model.provider}/${initial.model.id}` : '');
	let enabled = $state(initial?.enabled ?? true);

	const uid = $props.id();
	let previewing = $state(false);
	let saving = $state(false);
	let error = $state<string>();

	const cronPreview = $derived.by(() => {
		if (kind !== 'cron') return undefined;
		try {
			const runs = parseCron(cron).nextRuns(3);
			return { times: runs.map((d) => formatRunTime(d.getTime(), getLocale())).join(' · ') };
		} catch (err) {
			return { error: (err as Error).message };
		}
	});

	const chatOptions = $derived.by(() => {
		const options = (sessions.current ?? []).map((s) => ({ id: s.id, title: s.title }));
		if (initial?.sessionId && !options.some((o) => o.id === initial.sessionId))
			options.unshift({ id: initial.sessionId, title: '' });
		return options;
	});

	const models = $derived(
		[...shell.catalog.models].sort(
			(a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name)
		)
	);

	// What a task without a model of its own runs with, as Settings → Models says.
	const defaultModelName = $derived.by(() => {
		const { provider, id } = shell.catalog.uses.tasks.runs.model;
		return models.find((x) => x.provider === provider && x.id === id)?.name ?? id;
	});

	function problem(): string | undefined {
		if (!title.trim()) return m.task_error_title();
		if (!prompt.trim()) return m.task_error_prompt({ assistant: offline.assistantName });
		if (kind === 'once') {
			const ms = fromLocalTime(at);
			if (ms === undefined) return m.task_error_time();
			if (enabled && ms <= Date.now()) return m.task_error_past();
		} else if (cronPreview?.error) {
			return m.task_error_cron({ error: cronPreview.error });
		}
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		error = problem();
		if (error) return;
		const model = models.find((x) => `${x.provider}/${x.id}` === modelKey);
		saving = true;
		try {
			// Offline too: shown at once, saved when the network is back.
			await offline.task(initial, initial ? 'save' : 'create', {
				input: {
					title,
					prompt,
					schedule: kind === 'once' ? { kind, at } : { kind, cron },
					sessionId: sessionId || null,
					model: model ? { provider: model.provider, id: model.id } : undefined,
					thinkingLevel: initial?.thinkingLevel,
					enabled
				}
			});
			void getTasks().refresh();
			ondone();
		} catch (err) {
			error = errorText(err);
		} finally {
			saving = false;
		}
	}
</script>

<form
	class="flex flex-col gap-4 rounded-2xl border border-(--color-accent-2)/40 bg-(--surface)/70 p-4"
	onsubmit={save}
>
	<label class="field">
		<span>{m.task_title()}</span>
		<input bind:value={title} maxlength="200" class="input" />
	</label>

	<div class="field">
		<div class="flex items-center justify-between gap-2">
			<label for="{uid}-prompt">{m.task_prompt()}</label>
			<div class="flex gap-0.5 rounded-full bg-(--surface-2) p-0.5 text-xs" role="tablist">
				{#each [[false, m.task_write()], [true, m.task_preview()]] as const as [value, label] (value)}
					<button
						type="button"
						role="tab"
						aria-selected={previewing === value}
						class="segment h-6 px-2.5"
						class:on={previewing === value}
						onclick={() => (previewing = value)}>{label}</button
					>
				{/each}
			</div>
		</div>
		{#if previewing}
			<div class="input preview min-h-38.5">
				{#if prompt.trim()}
					<Markdown source={prompt} />
				{:else}
					<p class="text-(--fg-subtle)">{m.task_preview_empty()}</p>
				{/if}
			</div>
		{:else}
			<textarea id="{uid}-prompt" bind:value={prompt} rows="6" class="input resize-y"></textarea>
		{/if}
		<small
			>{m.task_prompt_hint({ assistant: offline.assistantName })} {m.task_prompt_markdown()}</small
		>
	</div>

	<fieldset class="field">
		<div class="flex gap-1 rounded-full bg-(--surface-2) p-1 text-sm" role="radiogroup">
			{#each [['once', m.task_once()], ['cron', m.task_repeat()]] as const as [value, label] (value)}
				<button
					type="button"
					role="radio"
					aria-checked={kind === value}
					class="segment h-8 flex-1"
					class:on={kind === value}
					onclick={() => (kind = value)}>{label}</button
				>
			{/each}
		</div>

		{#if kind === 'once'}
			<input
				type="datetime-local"
				bind:value={at}
				oninput={() => (enabled = true)}
				class="input"
				aria-label={m.task_once()}
			/>
			<small>{m.task_time_zone({ zone: TIME_ZONE })}</small>
		{:else}
			<input
				bind:value={cron}
				class="input font-mono"
				aria-label={m.task_cron()}
				spellcheck="false"
				autocapitalize="off"
			/>
			<div class="flex flex-wrap gap-1">
				{#each PRESETS as preset (preset.cron)}
					<button
						type="button"
						class="chip h-7 border border-(--border) text-xs"
						onclick={() => (cron = preset.cron)}>{preset.label()}</button
					>
				{/each}
			</div>
			<small class:text-(--danger)={cronPreview?.error}>
				{cronPreview?.error ?? m.task_next_runs({ times: cronPreview?.times ?? '' })}
			</small>
			<small>{m.task_cron_hint({ zone: TIME_ZONE })}</small>
		{/if}
	</fieldset>

	<label class="field">
		<span>{m.task_chat()}</span>
		<select bind:value={sessionId} class="input">
			<option value="">{m.task_chat_new()}</option>
			{#each chatOptions as option (option.id)}
				<option value={option.id}>
					{option.title
						? m.task_chat_this({ title: option.title })
						: m.task_chat_other({ id: option.id.slice(0, 8) })}
				</option>
			{/each}
		</select>
	</label>

	{#if !sessionId}
		<label class="field">
			<span>{m.task_model()}</span>
			<select bind:value={modelKey} class="input">
				<option value="">{m.task_model_default()} · {defaultModelName}</option>
				{#each models as model (`${model.provider}/${model.id}`)}
					<option value={`${model.provider}/${model.id}`}>{model.name} · {model.provider}</option>
				{/each}
			</select>
		</label>
	{/if}

	<label class="flex items-center gap-2 text-sm">
		<input type="checkbox" bind:checked={enabled} class="size-4 accent-(--color-accent-2)" />
		{m.task_enabled()}
	</label>

	{#if error}
		<p class="text-sm text-(--danger)" role="alert">{error}</p>
	{/if}

	<div class="flex justify-end gap-2">
		<button type="button" class="btn" onclick={ondone}>{m.cancel()}</button>
		<button type="submit" class="btn primary" disabled={saving}>{m.task_save()}</button>
	</div>
</form>

<style>
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
	}
	.field > span,
	.field label {
		font-size: 0.8125rem;
		font-weight: 550;
		color: var(--fg-muted);
	}
	.field small {
		font-size: 0.75rem;
		color: var(--fg-subtle);
	}
	.input {
		width: 100%;
		border-radius: 0.75rem;
		border: 1px solid var(--border);
		background: var(--bg);
		padding: 0.5rem 0.875rem;
		font-size: 1rem;
		outline: none;
	}
	@media (min-width: 640px) {
		.input {
			font-size: 0.875rem;
		}
	}
	.input:focus {
		border-color: var(--color-accent-2);
	}
	.preview :global(.md) {
		font-size: inherit;
		line-height: 1.65;
	}
	.segment {
		border-radius: 999px;
		color: var(--fg-muted);
		font-weight: 500;
	}
	.segment.on {
		background: var(--bg);
		color: var(--fg);
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.15);
	}
	.btn {
		height: 2.5rem;
		padding: 0 1.1rem;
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
	.btn:disabled {
		opacity: 0.6;
	}
</style>
