import {
	grantedBytes,
	grantedText,
	writeGrantedText,
	removeGrantedFile,
	withDirectory
} from '../../granted-files';
import { mkdtempSync } from 'node:fs';
import { assistantName } from '#lib/server/pi/assistant-name';
import { createHash } from 'node:crypto';
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { EventEmitter } from 'node:events';
import type {
	ArtifactBuild,
	ArtifactBuildError,
	ArtifactDetail,
	ArtifactManifest,
	ArtifactSummary
} from '#lib/apps/artifacts/types';
import { openAppDatabase } from '#lib/server/apps/sqlite';
import { versionOf } from '#lib/server/sync/version';
import {
	artifactDir,
	builtPage,
	databaseFile,
	insideScripts,
	isArtifactId,
	lastChange,
	readManifest,
	serverDir,
	trashDir
} from './paths';

const MIGRATIONS = [
	`CREATE TABLE build (
		artifact TEXT PRIMARY KEY,
		build_id TEXT,
		ok INTEGER NOT NULL,
		at INTEGER NOT NULL,
		errors TEXT NOT NULL
	);
	CREATE TABLE approval (
		artifact TEXT NOT NULL,
		kind TEXT NOT NULL,
		key TEXT NOT NULL,
		hash TEXT NOT NULL DEFAULT '',
		at INTEGER NOT NULL,
		PRIMARY KEY (artifact, kind, key)
	);
	CREATE TABLE runtime_error (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		artifact TEXT NOT NULL,
		at INTEGER NOT NULL,
		message TEXT NOT NULL,
		stack TEXT
	);
	CREATE INDEX runtime_error_artifact ON runtime_error (artifact, at);
	CREATE TABLE artifact_chat (
		artifact TEXT NOT NULL,
		chat TEXT NOT NULL,
		updated_at INTEGER NOT NULL,
		PRIMARY KEY (artifact, chat)
	);
	CREATE TABLE refresh_run (
		artifact TEXT NOT NULL,
		at INTEGER NOT NULL,
		ok INTEGER NOT NULL,
		summary TEXT NOT NULL,
		PRIMARY KEY (artifact, at)
	);`,
	// 2: tie each runtime error to the build it came from, so one the model has
	// already fixed is not reported against a newer build.
	`ALTER TABLE runtime_error ADD COLUMN build_id TEXT;`,
	// 3: the runtime/kit/build-pipeline revision a page was built from, so a fix
	// there reaches existing pages (`reconcile` compares it at start and in the
	// sweep).
	`ALTER TABLE build ADD COLUMN pipeline TEXT;`
];

const RUNTIME_ERRORS_KEPT = 20;

/** A title for a chat that is still there; the app fills this in (`sessions.ts`). */
export interface ArtifactChatInfo {
	title: string;
	updatedAt: number;
}

export interface ArtifactStoreDeps {
	/** The chats' titles, for `ArtifactDetail.chats`; a chat that is gone is dropped. */
	chatInfo?: (ids: string[]) => Promise<Record<string, ArtifactChatInfo>>;
}

interface BuildRow {
	build_id: string | null;
	ok: number;
	at: number;
	errors: string;
}

/**
 * What the server keeps about the artifacts: the folders themselves (via
 * `paths.ts`), their builds' outcome, the user's approvals, the runtime
 * errors the pages reported, the chats that worked on each, and the refresh
 * runs. The files' content is read straight from the folders.
 */
export class ArtifactStore {
	readonly root: string;
	readonly server: string;
	readonly db: Database.Database;
	/** Builds, data changes and manifest changes, for the open pages (SSE). */
	readonly events = new EventEmitter();
	/** The `state/<key>.json` writes this server made, so the watcher does not echo them. */
	private readonly ownStateWrites = new Map<string, { at: number; json: string }>();

	constructor(
		readonly agentDir: string,
		private readonly deps: ArtifactStoreDeps = {}
	) {
		this.root = path.join(agentDir, 'artifacts');
		this.server = serverDir(agentDir);
		mkdirSync(this.root, { recursive: true });
		mkdirSync(this.server, { recursive: true });
		this.db = openAppDatabase(databaseFile(agentDir), MIGRATIONS);
	}

	folder(id: string): string {
		return artifactDir(this.agentDir, id);
	}

	exists(id: string): boolean {
		return isArtifactId(id) && existsSync(this.folder(id));
	}

	private ids(): string[] {
		try {
			return readdirSync(this.root, { withFileTypes: true })
				.filter((entry) => entry.isDirectory() && isArtifactId(entry.name))
				.map((entry) => entry.name)
				.sort();
		} catch {
			return [];
		}
	}

	manifest(id: string): { manifest?: ArtifactManifest; error?: string } {
		return readManifest(this.folder(id));
	}

	/** What awaits approval: `connect` hosts and whether the refresh config changed. */
	pending(id: string): { connect: string[]; refresh: boolean } {
		const { manifest } = this.manifest(id);
		const approved = this.approvalSet(id, 'connect');
		const connect = (manifest?.connect ?? []).filter((host) => !approved.has(host));
		const hash = manifest?.refresh ? refreshHash(this.folder(id), manifest) : undefined;
		return { connect, refresh: Boolean(hash) && !this.refreshApproved(id, hash!) };
	}

	summary(id: string): ArtifactSummary | undefined {
		if (!this.exists(id)) return undefined;
		const { manifest } = this.manifest(id);
		const build = this.build(id);
		return {
			id,
			title: manifest?.title ?? id,
			description: manifest?.description ?? '',
			icon: manifest?.icon ?? null,
			updatedAt: Math.round(lastChange(this.folder(id), () => true)),
			build,
			pending: this.pending(id),
			offline: manifest?.offline ?? true
		};
	}

	list(): ArtifactSummary[] {
		return (
			this.ids()
				.map((id) => this.summary(id))
				.filter((summary): summary is ArtifactSummary => summary !== undefined)
				// Newest first, as the list shows them.
				.sort((a, b) => b.updatedAt - a.updatedAt)
		);
	}

	async detail(id: string): Promise<ArtifactDetail | undefined> {
		const summary = this.summary(id);
		if (!summary) return undefined;
		const { manifest, error } = this.manifest(id);
		const approvedConnect = this.approvalSet(id, 'connect');
		const errors = this.buildErrors(id);
		const chats = this.chatsOf(id);
		const info = this.deps.chatInfo ? await this.deps.chatInfo(chats.map((c) => c.id)) : {};
		const refresh = manifest?.refresh;
		return {
			...summary,
			connect: (manifest?.connect ?? []).map((host) => ({
				host,
				approved: approvedConnect.has(host)
			})),
			links: [...this.approvalSet(id, 'link')].sort(),
			refresh: refresh
				? {
						schedule: refresh.schedule,
						script: refresh.script ?? null,
						prompt: refresh.prompt ?? null,
						approved: this.refreshApproved(id, refreshHash(this.folder(id), manifest!)),
						lastRun: this.lastRefresh(id),
						...scriptSource(this.folder(id), refresh.script)
					}
				: null,
			errors: error
				? [...errors, { file: null, line: null, column: null, message: error }]
				: errors,
			runtimeErrors: this.runtimeErrors(id),
			chats: chats
				.map((c) => ({
					id: c.id,
					title: info[c.id]?.title ?? c.id,
					updatedAt: info[c.id]?.updatedAt ?? c.updatedAt
				}))
				.filter((c) => !this.deps.chatInfo || info[c.id] !== undefined)
		};
	}

	/** Scaffolds a new artifact's folder: manifest, a minimal page, the empty directories. */
	scaffold(id: string, input: { title: string; description?: string; icon?: string }): void {
		if (!isArtifactId(id)) throw new Error(`Invalid artifact id: ${id}`);
		const target = this.folder(id);
		if (existsSync(target)) throw new Error(`Artifact ${id} already exists.`);
		const dir = mkdtempSync(path.join(this.server, 'new-'));
		try {
			for (const sub of ['data', 'scripts', 'state', 'public'])
				mkdirSync(path.join(dir, sub), { recursive: true });
			const manifest: ArtifactManifest = {
				title: input.title,
				...(input.description ? { description: input.description } : {}),
				...(input.icon ? { icon: input.icon } : {}),
				offline: true
			};
			writeFileSync(path.join(dir, 'artifact.json'), `${JSON.stringify(manifest, null, 2)}\n`);
			// Start from the skill's template when it ships one; a minimal page otherwise.
			const template = path.join(this.agentDir, 'skills', 'artifacts', 'template');
			const page = path.join(dir, 'App.svelte');
			const name = assistantName(this.agentDir);
			if (existsSync(template)) {
				cpSync(template, dir, { recursive: true, force: true });
				if (existsSync(page))
					writeFileSync(page, readFileSync(page, 'utf8').replaceAll('__ASSISTANT_NAME__', name));
			} else writeFileSync(page, SCAFFOLD_PAGE(input.title, name));
			renameSync(dir, target);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}

	/** Moves an artifact's folder out of the way; the server keeps its own records. */
	moveToTrash(id: string): void {
		const dir = this.folder(id);
		if (!existsSync(dir)) return;
		mkdirSync(trashDir(this.agentDir), { recursive: true });
		renameSync(dir, path.join(trashDir(this.agentDir), `${id}-${Date.now()}`));
	}

	// --- data (read-only for the server; the assistant and the scripts write it) ---

	dataNames(id: string): string[] {
		const dir = path.join(this.folder(id), 'data');
		try {
			return withDirectory(dir, (p) => readdirSync(p))
				.filter((name) => name.endsWith('.json'))
				.map((name) => name.slice(0, -'.json'.length))
				.filter((name) => /^[A-Za-z0-9._-]{1,64}$/.test(name))
				.sort();
		} catch {
			return [];
		}
	}

	dataFile(id: string, name: string): string {
		return path.join(this.folder(id), 'data', `${name}.json`);
	}

	/** A data file's version without parsing it, for the offline prefetch list. */
	dataVersionSync(id: string, name: string): string | undefined {
		return fileRevisionOfSync(this.dataFile(id, name));
	}

	/** The files under `public/`, relative paths with their versions, for offline. */
	publicFiles(id: string): { path: string; version: string }[] {
		const out: { path: string; version: string }[] = [];
		const walk = (dir: string, prefix: string) => {
			let entries: import('node:fs').Dirent[];
			try {
				entries = withDirectory(dir, (p) => readdirSync(p, { withFileTypes: true }));
			} catch {
				return;
			}
			for (const entry of entries) {
				const full = path.join(dir, entry.name);
				const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
				if (entry.isDirectory()) walk(full, rel);
				else if (entry.isFile()) {
					const version = fileRevisionOfSync(full);
					if (version) out.push({ path: rel, version });
				}
			}
		};
		walk(path.join(this.folder(id), 'public'), '');
		return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
	}

	async readData(
		id: string,
		name: string
	): Promise<{ value: unknown; version: string } | undefined> {
		const file = this.dataFile(id, name);
		let text: string;
		try {
			text = grantedText(file);
		} catch {
			return undefined;
		}
		const revision = await fileRevisionOf(file);
		return { value: JSON.parse(text), version: revision };
	}

	// --- state (server-owned, what the user did on the page) ---

	private stateDir(id: string): string {
		return path.join(this.folder(id), 'state');
	}

	/** The state, one `state/<key>.json` file per key, as a map for the API and the bridge. */
	readState(id: string): { values: Record<string, unknown>; version: string } {
		const dir = this.stateDir(id);
		const values: Record<string, unknown> = {};
		let names: string[];
		try {
			names = withDirectory(dir, (p) => readdirSync(p)).sort();
		} catch {
			names = [];
		}
		for (const name of names) {
			if (!name.endsWith('.json')) continue;
			const key = name.slice(0, -'.json'.length);
			if (!/^[A-Za-z0-9._-]{1,64}$/.test(key)) continue;
			try {
				values[key] = JSON.parse(grantedText(path.join(dir, name)));
			} catch {
				// A file being rewritten as it is read: leave it out this time.
			}
		}
		return { values, version: versionOf(values) };
	}

	/** Sets or deletes (`value === null`) a key; returns the new state and version. */
	setState(
		id: string,
		key: string,
		value: unknown,
		by?: string
	): { values: Record<string, unknown>; version: string } {
		const dir = this.stateDir(id);
		withDirectory(dir, () => {}, true);
		const file = path.join(dir, `${key}.json`);
		if (value === null) removeGrantedFile(file);
		else writeGrantedText(file, `${JSON.stringify(value)}\n`);
		// The watcher will see the write too; remember it was the server's own.
		this.ownStateWrites.set(`${id}\0${key}`, {
			at: Date.now(),
			json: value === null ? '' : JSON.stringify(value)
		});
		const next = this.readState(id);
		this.events.emit('state', {
			artifact: id,
			key,
			value,
			version: next.version,
			...(by ? { by } : {})
		});
		return next;
	}

	/**
	 * A `state/<key>.json` the watcher saw change from outside the server
	 * (the assistant editing state with its tools): announce it to open pages, unless
	 * it was this server's own write, which `setState` already announced.
	 */
	externalStateChange(id: string, key: string): void {
		const file = path.join(this.stateDir(id), `${key}.json`);
		let value: unknown;
		try {
			value = JSON.parse(grantedText(file));
		} catch {
			value = null;
		}
		const seen = `${id}\0${key}`;
		const record = this.ownStateWrites.get(seen);
		const json = value === null ? '' : JSON.stringify(value);
		if (record && Date.now() - record.at < 5000 && record.json === json) {
			this.ownStateWrites.delete(seen);
			return;
		}
		this.events.emit('state', { artifact: id, key, value, version: this.readState(id).version });
	}

	// --- runtime errors the pages reported ---

	addRuntimeError(id: string, message: string, stack?: string, buildId?: string | null): void {
		// The build the error belongs to: what the page named, else the one being served.
		const build = buildId ?? this.build(id)?.id ?? null;
		this.db
			.prepare(
				'INSERT INTO runtime_error (artifact, at, message, stack, build_id) VALUES (?, ?, ?, ?, ?)'
			)
			.run(id, Date.now(), message.slice(0, 4000), stack?.slice(0, 8000) ?? null, build);
		this.db
			.prepare(
				'DELETE FROM runtime_error WHERE artifact = ? AND id NOT IN (SELECT id FROM runtime_error WHERE artifact = ? ORDER BY id DESC LIMIT ?)'
			)
			.run(id, id, RUNTIME_ERRORS_KEPT);
	}

	/** The runtime errors of the build being served (or of `buildId` when given). */
	runtimeErrors(
		id: string,
		buildId?: string | null
	): { at: number; message: string; stack: string | null }[] {
		const build = buildId === undefined ? (this.build(id)?.id ?? null) : buildId;
		const query =
			build === null
				? 'SELECT at, message, stack FROM runtime_error WHERE artifact = ? AND build_id IS NULL ORDER BY id DESC'
				: 'SELECT at, message, stack FROM runtime_error WHERE artifact = ? AND build_id = ? ORDER BY id DESC';
		return this.db.prepare(query).all(...(build === null ? [id] : [id, build])) as {
			at: number;
			message: string;
			stack: string | null;
		}[];
	}

	// --- chats that worked on an artifact ---

	recordChat(id: string, sessionId: string, at = Date.now()): void {
		this.db
			.prepare(
				'INSERT INTO artifact_chat (artifact, chat, updated_at) VALUES (?, ?, ?) ' +
					'ON CONFLICT (artifact, chat) DO UPDATE SET updated_at = excluded.updated_at'
			)
			.run(id, sessionId, at);
	}

	chatsOf(id: string): { id: string; updatedAt: number }[] {
		return (
			this.db
				.prepare(
					'SELECT chat, updated_at FROM artifact_chat WHERE artifact = ? ORDER BY updated_at DESC'
				)
				.all(id) as { chat: string; updated_at: number }[]
		).map((row) => ({ id: row.chat, updatedAt: row.updated_at }));
	}

	forgetChat(sessionId: string): void {
		this.db.prepare('DELETE FROM artifact_chat WHERE chat = ?').run(sessionId);
	}

	// --- approvals ---

	private approvalSet(id: string, kind: string): Set<string> {
		const rows = this.db
			.prepare('SELECT key FROM approval WHERE artifact = ? AND kind = ?')
			.all(id, kind) as { key: string }[];
		return new Set(rows.map((row) => row.key));
	}

	/** Records (`approved`) or clears a host approval for `connect` or `link`. */
	approve(id: string, kind: 'connect' | 'link', key: string, approved: boolean): void {
		if (!approved) {
			this.db
				.prepare('DELETE FROM approval WHERE artifact = ? AND kind = ? AND key = ?')
				.run(id, kind, key);
			return;
		}
		this.db
			.prepare(
				"INSERT INTO approval (artifact, kind, key, hash, at) VALUES (?, ?, ?, '', ?) " +
					'ON CONFLICT (artifact, kind, key) DO UPDATE SET at = excluded.at'
			)
			.run(id, kind, key, Date.now());
	}

	isApproved(id: string, kind: 'connect' | 'link', host: string): boolean {
		return this.approvalSet(id, kind).has(host);
	}

	approvedConnectHosts(id: string): string[] {
		return [...this.approvalSet(id, 'connect')];
	}

	approvedLinkHosts(id: string): string[] {
		return [...this.approvalSet(id, 'link')];
	}

	/** Records the refresh config (by hash) the user approved; a changed config needs a new one. */
	approveRefresh(id: string, hash: string): void {
		this.db
			.prepare(
				"INSERT INTO approval (artifact, kind, key, hash, at) VALUES (?, 'refresh', 'refresh', ?, ?) " +
					'ON CONFLICT (artifact, kind, key) DO UPDATE SET hash = excluded.hash, at = excluded.at'
			)
			.run(id, hash, Date.now());
	}

	refreshApproved(id: string, hash: string): boolean {
		const row = this.db
			.prepare(
				"SELECT hash FROM approval WHERE artifact = ? AND kind = 'refresh' AND key = 'refresh'"
			)
			.get(id) as { hash: string } | undefined;
		return row?.hash === hash;
	}

	// --- builds ---

	build(id: string): ArtifactBuild | null {
		const row = this.db.prepare('SELECT build_id, ok, at FROM build WHERE artifact = ?').get(id) as
			BuildRow | undefined;
		return row && row.build_id ? { id: row.build_id, ok: row.ok === 1, at: row.at } : null;
	}

	buildErrors(id: string): ArtifactBuildError[] {
		const row = this.db.prepare('SELECT errors FROM build WHERE artifact = ?').get(id) as
			{ errors: string } | undefined;
		if (!row) return [];
		try {
			const parsed = JSON.parse(row.errors) as unknown;
			return Array.isArray(parsed) ? (parsed as ArtifactBuildError[]) : [];
		} catch {
			return [];
		}
	}

	setBuild(
		id: string,
		build: {
			id: string | null;
			ok: boolean;
			errors: ArtifactBuildError[];
			pipeline?: string | null;
		}
	): void {
		this.db
			.prepare(
				'INSERT INTO build (artifact, build_id, ok, at, errors, pipeline) VALUES (?, ?, ?, ?, ?, ?) ' +
					'ON CONFLICT (artifact) DO UPDATE SET build_id = excluded.build_id, ok = excluded.ok, at = excluded.at, errors = excluded.errors, pipeline = excluded.pipeline'
			)
			.run(
				id,
				build.id,
				build.ok ? 1 : 0,
				Date.now(),
				JSON.stringify(build.errors),
				build.pipeline ?? null
			);
	}

	/** The runtime/kit/build-pipeline revision the last build used, if recorded. */
	buildPipeline(id: string): string | null {
		const row = this.db.prepare('SELECT pipeline FROM build WHERE artifact = ?').get(id) as
			{ pipeline: string | null } | undefined;
		return row?.pipeline ?? null;
	}

	// --- refresh runs ---

	recordRefresh(id: string, ok: boolean, summary: string, at = Date.now()): void {
		this.db
			.prepare('INSERT OR REPLACE INTO refresh_run (artifact, at, ok, summary) VALUES (?, ?, ?, ?)')
			.run(id, at, ok ? 1 : 0, summary.slice(0, 2000));
	}

	lastRefresh(id: string): { at: number; ok: boolean; summary: string } | null {
		const row = this.db
			.prepare(
				'SELECT at, ok, summary FROM refresh_run WHERE artifact = ? ORDER BY at DESC LIMIT 1'
			)
			.get(id) as { at: number; ok: number; summary: string } | undefined;
		return row ? { at: row.at, ok: row.ok === 1, summary: row.summary } : null;
	}

	/** The built page's HTML, or undefined when it has not been built. */
	async page(id: string): Promise<string | undefined> {
		try {
			return await readFile(builtPage(this.agentDir, id), 'utf8');
		} catch {
			return undefined;
		}
	}

	/** The built page's ETag: the build id, so a new build changes it. */
	buildVersion(id: string): string | undefined {
		return this.build(id)?.id;
	}

	close(): void {
		this.db.close();
	}
}

/**
 * The refresh config a change needs a new approval for: the schedule, the
 * script's content (its hash, not only its name) and the prompt. A tainted
 * chat could write a prompt that later runs in a clean one; hashing the
 * content means any change needs the user's approval again.
 */
export function refreshHash(dir: string, manifest: ArtifactManifest): string {
	const refresh = manifest.refresh!;
	let script: { path: string; hash: string | null } | null = null;
	if (refresh.script) {
		let hash: string | null = null;
		const file = insideScripts(dir, refresh.script);
		if (file !== undefined) {
			try {
				hash = createHash('sha1').update(grantedBytes(file)).digest('base64url');
			} catch {
				hash = null;
			}
		}
		script = { path: refresh.script, hash };
	}
	return createHash('sha1')
		.update(JSON.stringify({ schedule: refresh.schedule, script, prompt: refresh.prompt ?? null }))
		.digest('base64url')
		.slice(0, 20);
}

async function fileRevisionOf(file: string): Promise<string> {
	const info = await stat(file);
	return `${info.size}-${Math.round(info.mtimeMs)}`;
}

/** The refresh script's source for the approval dialog: up to 20 KB, flagged when cut. */
const SCRIPT_SOURCE_LIMIT = 20 * 1024;
function scriptSource(
	dir: string,
	script: string | undefined
): { scriptSource: string | null; scriptTruncated: boolean } {
	if (!script) return { scriptSource: null, scriptTruncated: false };
	const file = insideScripts(dir, script);
	if (file === undefined) return { scriptSource: null, scriptTruncated: false };
	try {
		const text = grantedText(file);
		return text.length > SCRIPT_SOURCE_LIMIT
			? { scriptSource: text.slice(0, SCRIPT_SOURCE_LIMIT), scriptTruncated: true }
			: { scriptSource: text, scriptTruncated: false };
	} catch {
		return { scriptSource: null, scriptTruncated: false };
	}
}

function fileRevisionOfSync(file: string): string | undefined {
	try {
		const info = statSync(file);
		return `${info.size}-${Math.round(info.mtimeMs)}`;
	} catch {
		return undefined;
	}
}

/** A page that builds without the runtime: the scaffold before `$assistant` is used. */
function SCAFFOLD_PAGE(title: string, name: string): string {
	return `<script lang="ts">
	const title = ${JSON.stringify(title)};
</script>

<main class="mx-auto max-w-2xl p-6">
	<h1 class="text-2xl font-semibold">{title}</h1>
	<p class="mt-2 text-sm opacity-70">Built by ${name}. Edit App.svelte to change this page.</p>
</main>
`;
}
