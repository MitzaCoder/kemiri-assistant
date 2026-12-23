/**
 * The in-page runtime, aliased as `$assistant` in an artifact's build. The
 * generated entry calls `boot()` and mounts `App.svelte`; components import
 * `data`, `persisted`, `fetchLive`, `ask`, `open`, `asset` and `image` from
 * here.
 *
 * The page never reaches the network on its own: `fetchLive` and `image` go
 * through the host, `open` opens a link through the host's confirmation, and
 * state is kept by the host (or `localStorage` in an export).
 */
export { ARTIFACT_PROTOCOL_VERSION } from '../protocol';
export {
	ArtifactBridgeError,
	asset,
	ask,
	boot,
	connection,
	image,
	on,
	open,
	reportError,
	request,
	type ConnectionMode
} from './bridge.svelte';
export { data, isConnecting, type DataOptions } from './data.svelte';
export { fetchLive, type LiveOptions } from './live.svelte';
export { persisted, stateWriteErrors } from './state.svelte';
