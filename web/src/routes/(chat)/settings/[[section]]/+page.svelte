<script lang="ts">
	import { page } from '$app/state';
	import SettingsView, { type SettingsSection } from '#lib/components/settings/SettingsView.svelte';

	const SECTIONS: readonly SettingsSection[] = [
		'general',
		'models',
		'reminders',
		'checkins',
		'device'
	];
	const section = $derived(
		SECTIONS.find((s) => s === page.params.section) ?? ('general' as SettingsSection)
	);
</script>

<SettingsView {section} />
