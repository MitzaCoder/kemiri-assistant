<script lang="ts">
	import { page } from '$app/state';
	import NoteView from '#lib/components/notes/NoteView.svelte';
</script>

<NoteView path={page.params.path ?? ''} />
