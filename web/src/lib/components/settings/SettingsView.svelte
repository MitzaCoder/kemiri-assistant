<script lang="ts" module>
	export type SettingsSection = 'general' | 'models' | 'reminders' | 'checkins' | 'device';
</script>

<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		AlarmClock,
		Check,
		Cpu,
		MessageCircleHeart,
		MonitorSmartphone,
		SlidersHorizontal
	} from '@lucide/svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import CheckinSettings from './CheckinSettings.svelte';
	import DeviceSettings from './DeviceSettings.svelte';
	import GeneralSettings from './GeneralSettings.svelte';
	import ModelSettings from './ModelSettings.svelte';
	import ReminderSettings from './ReminderSettings.svelte';

	let { section }: { section: SettingsSection } = $props();

	const tabs = $derived([
		{ id: 'general' as const, label: m.settings_tab_general(), icon: SlidersHorizontal },
		{ id: 'models' as const, label: m.settings_tab_models(), icon: Cpu },
		{ id: 'reminders' as const, label: m.settings_tab_reminders(), icon: AlarmClock },
		{ id: 'checkins' as const, label: m.settings_tab_checkins(), icon: MessageCircleHeart },
		{ id: 'device' as const, label: m.settings_tab_device(), icon: MonitorSmartphone }
	]);

	let saved = $state(false);
	let savedTimer: ReturnType<typeof setTimeout> | undefined;

	/** A section saved a change: "Saved" shows in the header for a moment. */
	function onsaved() {
		clearTimeout(savedTimer);
		saved = true;
		savedTimer = setTimeout(() => (saved = false), 2000);
	}

	$effect(() => {
		document.title = `${m.settings()} · Kemiri Assistant`;
		return () => clearTimeout(savedTimer);
	});
</script>

<div class="flex h-full min-w-0 flex-col">
	<PageHeader title={m.settings()}>
		{#snippet actions()}
			{#if saved}
				<span class="saved flex items-center gap-1 px-2 text-xs text-(--fg-subtle)" role="status">
					<Check class="size-3.5 text-(--color-accent-2)" />
					{m.settings_saved()}
				</span>
			{/if}
		{/snippet}
	</PageHeader>

	<nav class="mx-auto w-full max-w-3xl shrink-0 px-4 pb-2 sm:px-6" aria-label={m.settings_tabs()}>
		<div
			class="tabs flex gap-1 overflow-x-auto rounded-2xl border border-(--border) bg-(--surface)/60 p-1"
		>
			{#each tabs as tab (tab.id)}
				<a
					href={resolve('/(chat)/settings/[[section]]', { section: tab.id })}
					class="tab flex h-9 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2 text-[0.8125rem] font-medium whitespace-nowrap transition-colors sm:gap-2 sm:px-3 sm:text-sm"
					class:active={tab.id === section}
					aria-current={tab.id === section ? 'page' : undefined}
					aria-label={tab.label}
					title={tab.label}
					data-sveltekit-noscroll
					data-sveltekit-replacestate
				>
					<tab.icon class="size-4 shrink-0" />
					<span class="label">{tab.label}</span>
				</a>
			{/each}
		</div>
	</nav>

	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-2 pb-8 sm:px-6">
			{#if section === 'models'}
				<ModelSettings {onsaved} />
			{:else if section === 'reminders'}
				<ReminderSettings {onsaved} />
			{:else if section === 'checkins'}
				<CheckinSettings {onsaved} />
			{:else if section === 'device'}
				<DeviceSettings />
			{:else}
				<GeneralSettings {onsaved} />
			{/if}
		</div>
	</div>
</div>

<style>
	.saved {
		animation: fade-in 0.15s ease-out;
	}
	@keyframes fade-in {
		from {
			opacity: 0;
		}
	}
	.tabs {
		scrollbar-width: none;
	}
	.tab {
		color: var(--fg-muted);
	}
	.tab:hover {
		color: var(--fg);
	}
	.tab.active {
		background: var(--bg);
		color: var(--fg);
		box-shadow:
			0 1px 3px rgb(0 0 0 / 0.08),
			inset 0 0 0 1px var(--border);
	}
	/* Five tabs do not fit a phone's width with their names: the others show their icon only. */
	@media (width < 40rem) {
		.tab:not(.active) {
			flex: 0 0 auto;
			padding-inline: 0.875rem;
		}
		.tab:not(.active) .label {
			display: none;
		}
	}
	.tab.active :global(svg) {
		color: var(--color-accent-2);
	}
</style>
