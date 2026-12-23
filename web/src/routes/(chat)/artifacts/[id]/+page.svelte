<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ArtifactViewer from '#lib/components/artifacts/ArtifactViewer.svelte';

	const id = $derived(page.params.id ?? '');
</script>

<ArtifactViewer
	{id}
	onback={() => goto(resolve('/(chat)/artifacts'))}
	ondeleted={() => goto(resolve('/(chat)/artifacts'))}
/>
