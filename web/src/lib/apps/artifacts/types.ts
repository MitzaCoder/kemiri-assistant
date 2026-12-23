/**
 * What the artifacts app's HTTP API speaks (`/api/apps/artifacts`, see
 * `docs/ARTIFACTS.md`). Kept free of server imports: the web app and the
 * card draw from it, and the offline copy keeps the same shape.
 */

/** A build of an artifact: its id, whether it built, and when. */
export interface ArtifactBuild {
	id: string;
	ok: boolean;
	at: number;
}

/** A source error, with where it is. */
export interface ArtifactBuildError {
	file: string | null;
	line: number | null;
	column: number | null;
	message: string;
}

/** Something a page threw while it ran, kept for `artifact_check`. */
export interface ArtifactRuntimeError {
	at: number;
	message: string;
	stack: string | null;
}

/** What awaits the user's approval: outside hosts, and the refresh. */
export interface ArtifactPending {
	connect: string[];
	refresh: boolean;
}

/** One artifact in the list. */
export interface ArtifactSummary {
	id: string;
	title: string;
	description: string;
	icon: string | null;
	/** ms */
	updatedAt: number;
	build: ArtifactBuild | null;
	pending: ArtifactPending;
	offline: boolean;
}

/** Who hosts links open to without asking, per artifact. */
export interface ArtifactConnect {
	host: string;
	approved: boolean;
}

/** The approved refresh, with its schedule and last run. */
export interface ArtifactRefresh {
	schedule: string;
	script: string | null;
	prompt: string | null;
	approved: boolean;
	lastRun: { at: number; ok: boolean; summary: string } | null;
	/** The script's source, for the user to read before approving it. */
	scriptSource?: string | null;
	/** True when `scriptSource` was cut short. */
	scriptTruncated?: boolean;
}

/** A chat that worked on the artifact, newest first. */
export interface ArtifactChat {
	id: string;
	title: string;
	updatedAt: number;
}

/** One artifact, whole. */
export interface ArtifactDetail extends ArtifactSummary {
	connect: ArtifactConnect[];
	/** Hosts links open to without asking. */
	links: string[];
	refresh: ArtifactRefresh | null;
	errors: ArtifactBuildError[];
	runtimeErrors: ArtifactRuntimeError[];
	chats: ArtifactChat[];
}

/** The `artifact` card a tool call makes (`docs/ARTIFACTS.md`, "In chats"). */
export interface ArtifactCard {
	type: 'artifact';
	id: string;
	title: string;
	description?: string;
	icon?: string | null;
	build: { id: string; ok: boolean } | null;
	/** How many build errors the last build had. */
	errors: number;
}

/** `artifact.json`, as the assistant writes it and the server reads it. */
export interface ArtifactManifest {
	title: string;
	description?: string;
	/** A Lucide name. */
	icon?: string;
	/** Hosts the page asks to reach, each approved by the user. */
	connect?: string[];
	refresh?: {
		schedule: string;
		script?: string;
		prompt?: string;
	};
	/** Read-only the page works offline; defaults to true. */
	offline?: boolean;
}

/** A version of the sources, from the folder's git. */
export interface ArtifactVersion {
	id: string;
	at: number;
	message: string;
}

/** One of an artifact's data files a device keeps, with the version to ask by. */
export interface ArtifactDataFile {
	name: string;
	version: string;
}

/** A file under an artifact's `public/` a device keeps. */
export interface ArtifactPublicFile {
	path: string;
	version: string;
}

/**
 * An artifact in the offline dataset: the summary plus what a device should
 * prefetch, so it can show an artifact the user has not opened yet. The page
 * is not inlined (it is fetched by `build.id` from `<id>/frame/`); each `data`
 * file by its `version` from `<id>/data/<name>`; `public` files from
 * `<id>/frame/public/<path>`; `stateVersion` tells whether the device's state
 * copy is stale (`<id>/state`).
 */
export interface ArtifactOfflineSummary extends ArtifactSummary {
	data: ArtifactDataFile[];
	stateVersion: string;
	public: ArtifactPublicFile[];
}
