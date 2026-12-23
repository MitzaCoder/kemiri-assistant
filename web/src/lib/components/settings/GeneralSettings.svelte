<script lang="ts">
	import { isolationWarning } from '#lib/chat/isolation';
	import SkillAccounts from './SkillAccounts.svelte';
	import { version } from '../../../../package.json';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, locales, setLocale, type Locale } from '#lib/paraglide/runtime';

	import { offline } from '#lib/offline/store.svelte';
	import { getShell } from '#lib/chat/shell.svelte';
	import { validAssistantName, DEFAULT_ASSISTANT_NAME } from '#lib/pi/assistant-name';
	import { errorText } from '#lib/errors';
	import { onDestroy } from 'svelte';

	const LANGUAGE_NAMES: Record<Locale, string> = { en: 'English', ro: 'Română' };
	let { onsaved }: { onsaved: () => void } = $props();
	const shell = getShell();
	let edit = $state<string>();
	let error = $state<string>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let saving = false;
	let base: string | undefined;
	const invalid = $derived(!!edit && !validAssistantName(edit));
	function changed(value: string) {
		base ??= offline.assistantName;
		edit = value;
		error = undefined;
		clearTimeout(timer);
		timer = setTimeout(save, 400);
	}

	// Debounce typing, not navigation. If a save is in flight, send the latest edit after it.
	async function save() {
		clearTimeout(timer);
		if (saving || edit === undefined || invalid) return;
		const value = edit;
		const assistantName = value || DEFAULT_ASSISTANT_NAME;
		saving = true;
		try {
			if (assistantName !== base) {
				await offline.settings({ assistantName }, { ...shell.catalog, assistantName: base });
				shell.catalog = { ...shell.catalog, assistantName };
				offline.initialName = assistantName;
				onsaved();
			}
			base = assistantName;
			if (edit === value) {
				edit = undefined;
				base = undefined;
			}
		} catch (err) {
			error = m.settings_save_failed({ error: errorText(err) });
			base = offline.assistantName;
		} finally {
			saving = false;
			if (edit !== undefined && edit !== value) void save();
		}
	}
	onDestroy(() => {
		if (!error) void save();
	});
	let changingIsolation = $state(false);
	let confirming = $state(false);
	async function changeIsolation() {
		const enable = shell.isolation === 'off';
		if (!enable && !confirming) {
			confirming = true;
			return;
		}
		confirming = false;
		changingIsolation = true;
		try {
			await shell.toolIsolation(enable ? 'isolate' : 'allow-host-access');
		} finally {
			changingIsolation = false;
		}
	}
</script>

<section class="flex flex-col gap-1">
	<h2 class="settings-heading">{m.tool_isolation_title()}</h2>
	<div class="settings-card">
		<div class="settings-row flex-wrap gap-3">
			<p class="min-w-40 flex-1 text-sm text-(--fg-subtle)">
				{confirming
					? m.tool_isolation_confirm()
					: shell.isolation === 'off'
						? m.tool_isolation_off()
						: shell.isolation === 'unavailable'
							? isolationWarning(shell.isolationReason)
							: shell.isolation === 'on'
								? m.tool_isolation_on()
								: shell.isolation === 'error'
									? m.tool_isolation_error()
									: '…'}
			</p>
			{#if confirming}<button class="px-2 py-2 text-sm" onclick={() => (confirming = false)}
					>{m.cancel()}</button
				>{/if}
			<button
				class="rounded-lg border border-(--border) px-3 py-2 text-sm font-medium"
				class:text-red-600={confirming}
				disabled={changingIsolation || !shell.isolation || shell.isolation === 'error'}
				onclick={changeIsolation}
				>{shell.isolation === 'off'
					? m.tool_isolation_enable()
					: m.tool_isolation_disable()}</button
			>
		</div>
	</div>
</section>

<div class="settings-card">
	<a class="settings-row font-medium" href="/setup" data-sveltekit-reload>{m.setup_title()} →</a>
</div>
<SkillAccounts {onsaved} />
<section class="flex flex-col gap-1">
	<h2 class="settings-heading">{m.settings_assistant()}</h2>
	<div class="settings-card">
		<label class="settings-row">
			<span class="min-w-0 flex-1"
				><span class="block font-medium">{m.settings_assistant_name()}</span>
				<span class="block text-xs text-(--fg-subtle)">{m.settings_assistant_hint()}</span></span
			>
			<input
				class="w-2/5 rounded-lg border border-(--border) bg-(--surface) px-3 py-2 focus:border-(--accent)"
				aria-label={m.settings_assistant_name()}
				aria-invalid={invalid}
				value={edit ?? offline.assistantName}
				placeholder={DEFAULT_ASSISTANT_NAME}
				spellcheck="false"
				autocomplete="off"
				oninput={(e) => changed(e.currentTarget.value)}
				onblur={() => {
					if (!error) void save();
				}}
				onkeydown={(e) => {
					if (e.key === 'Enter') e.currentTarget.blur();
				}}
			/>
		</label>
	</div>
	{#if invalid || error}<p class="px-1 text-xs text-(--danger)" role="alert">
			{invalid ? m.settings_assistant_invalid() : error}
		</p>{/if}
</section>

<section class="flex flex-col gap-1">
	<h2 class="settings-heading">{m.language()}</h2>
	<div class="settings-card">
		<div class="settings-row">
			<div class="min-w-0 flex-1">
				<p class="font-medium">{m.language()}</p>
				<p class="text-xs text-(--fg-subtle)">{m.settings_language_hint()}</p>
			</div>
			<div class="flex shrink-0 gap-1" role="radiogroup" aria-label={m.language()}>
				{#each locales as locale (locale)}
					<button
						type="button"
						role="radio"
						class="choice"
						aria-checked={getLocale() === locale}
						onclick={() => setLocale(locale)}
					>
						{LANGUAGE_NAMES[locale]}
					</button>
				{/each}
			</div>
		</div>
	</div>
</section>

<section class="flex flex-col gap-1">
	<h2 class="settings-heading">{m.settings_about()}</h2>
	<div class="settings-card">
		<div class="settings-row">
			<p class="font-medium">Kemiri Assistant</p>
			<p class="text-xs text-(--fg-subtle)">{version}</p>
		</div>
	</div>
</section>
