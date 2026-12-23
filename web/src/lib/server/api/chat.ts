import { SessionManager } from '@earendil-works/pi-coding-agent';
import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import { MAX_TAG_LENGTH, MAX_TAGS, normalizeTags } from '#lib/chat/tags';
import type { UiResponse } from '#lib/pi/types';
import { userMessaged } from '#lib/server/apps';
import { clearChatNotification } from '#lib/server/pi/alerts';
import { cwd } from '#lib/server/pi/box';
import { findModel } from '#lib/server/pi/runtime';
import { Location, saveLocation } from '#lib/server/pi/location';
import { chatTags, deleteSession, getSession, setChatTags } from '#lib/server/pi/sessions';
import { noteWritten } from '#lib/server/pi/written';
import { once } from '#lib/server/sync/changes';
import { Conflict } from '#lib/server/sync/conflict';
import { fileRevision } from '#lib/server/sync/version';
import { merge3, mergeSet } from '#lib/sync/merge';

/**
 * Chat actions shared by the browser's remote functions (`#lib/chat.remote`)
 * and the JSON API native clients use (`src/routes/api`).
 */

export const ThinkingLevel = v.picklist([
	'off',
	'minimal',
	'low',
	'medium',
	'high',
	'xhigh',
	'max'
]);
export const ModelRef = v.object({ provider: v.string(), id: v.string() });
export const SessionId = v.pipe(v.string(), v.uuid());

const MAX_IMAGES = 8;
const MAX_IMAGE_BASE64 = 14_000_000; // ~10 MB decoded

const Image = v.object({
	type: v.literal('image'),
	mimeType: v.pipe(v.string(), v.startsWith('image/')),
	data: v.pipe(v.string(), v.maxLength(MAX_IMAGE_BASE64))
});

/** The id a device gives a change it made offline, so sending it again does it once (`docs/OFFLINE.md`). */
export const ClientId = v.pipe(v.string(), v.minLength(8), v.maxLength(64), v.regex(/^[\w-]+$/));

const Ms = v.pipe(v.number(), v.integer(), v.minValue(0));

export const NewChat = v.object({
	model: ModelRef,
	thinkingLevel: ThinkingLevel,
	/** A chat started offline: sent again, it gives the chat made the first time. */
	clientId: v.optional(ClientId)
});

export const Message = v.object({
	text: v.string(),
	images: v.optional(v.pipe(v.array(Image), v.maxLength(MAX_IMAGES))),
	behavior: v.optional(v.picklist(['steer', 'followUp'])),
	/** The device's position, for skills like `carburanti`; never shown to the model. */
	location: v.optional(Location),
	/** A message queued offline: sent again, it is not sent twice. */
	clientId: v.optional(ClientId),
	/** When the user wrote it, ms; a late one is noted for the model (`pi/written.ts`). */
	writtenAt: v.optional(Ms)
});

export const UiAnswer = v.union([
	v.object({ cancelled: v.literal(true) }),
	v.object({ value: v.string() }),
	v.object({ confirmed: v.boolean(), forChat: v.optional(v.boolean()) })
]);

export const ChatName = v.pipe(v.string(), v.maxLength(200));

/** A chat's tags as typed; stored normalized (`#lib/chat/tags`). */
export const Tags = v.pipe(
	v.array(v.pipe(v.string(), v.maxLength(MAX_TAG_LENGTH * 2))),
	v.maxLength(MAX_TAGS * 2)
);

export async function live(sessionId: string) {
	const session = await getSession(sessionId);
	if (!session) error(404, 'Chat not found');
	return session;
}

/** Starts a run, or steers or queues a follow-up while one is going. Progress arrives over the event stream. */
export async function send(
	sessionId: string,
	{ text, images, behavior, location, clientId, writtenAt }: v.InferOutput<typeof Message>
) {
	const session = await live(sessionId);
	if (!text.trim() && !images?.length) error(400, 'Empty message');
	await once(clientId, 'message', async () => {
		// Written before the run starts, so the commands it runs find it.
		if (location) await saveLocation(sessionId, location);
		userMessaged(sessionId);
		clearChatNotification(session.session);
		const streaming = session.session.isStreaming;
		// A follow-up joins the run going, which started before it: only a new run gets the note.
		if (!streaming) noteWritten(sessionId, writtenAt);

		// prompt() resolves only when the run settles.
		session.session
			.prompt(text, { images, streamingBehavior: streaming ? (behavior ?? 'steer') : undefined })
			.catch((err: unknown) => {
				session.emit({ type: 'error', message: err instanceof Error ? err.message : String(err) });
			});
		return sessionId;
	});
}

/** Stops the run. Queued messages are returned so the client can restore them, like pi's TUI. */
export async function abort(sessionId: string): Promise<string[]> {
	const session = await live(sessionId);
	const { steering, followUp } = session.session.clearQueue();
	session.emit({ type: 'queue_update', steering: [], followUp: [] });
	await session.session.abort();
	return [...steering, ...followUp];
}

export async function changeModel(sessionId: string, model: v.InferOutput<typeof ModelRef>) {
	const session = await live(sessionId);
	const found = await findModel(model);
	if (!found) error(400, `Unknown model ${model.provider}/${model.id}`);
	await session.session.setModel(found);
	session.announceModel();
}

export async function changeThinkingLevel(
	sessionId: string,
	level: v.InferOutput<typeof ThinkingLevel>
) {
	(await live(sessionId)).session.setThinkingLevel(level);
}

/**
 * Answers an extension's question. False when it is no longer open: answered
 * elsewhere, or its run stopped.
 */
export async function answerUi(sessionId: string, requestId: string, response: UiResponse) {
	return (await live(sessionId)).ui.respond(requestId, response);
}

/**
 * Renames a chat. With `base`, the name the device saw when the user
 * renamed it offline: renamed elsewhere since, to another name, it is a
 * `Conflict`.
 */
export async function rename(sessionId: string, name: string, base?: string) {
	const { session } = await live(sessionId);
	const now = (session.sessionName ?? '').trim();
	if (base !== undefined) {
		const { conflicts } = merge3({ name: base.trim() }, { name: name.trim() }, { name: now });
		if (conflicts.length)
			throw new Conflict('The chat was renamed elsewhere.', { name: now }, ['name']);
	}
	session.setSessionName(name.trim());
}

/**
 * Replaces a chat's tags; returns them as stored. With `base`, the tags
 * the device saw: what the user added and removed is done to the tags as
 * they are now, so both sides' changes stay.
 */
export async function setTags(sessionId: string, tags: string[], base?: string[]) {
	await live(sessionId);
	const wanted = base
		? mergeSet(normalizeTags(base), normalizeTags(tags), chatTags(sessionId))
		: tags;
	return setChatTags(sessionId, wanted);
}

/**
 * Deletes a chat. With `base`, the revision the device saw
 * (`SessionSummary.revision`): the chat changed since, it is a `Conflict`,
 * so the user decides with its new messages in view.
 */
export async function deleteChat(sessionId: string, base?: string) {
	if (base !== undefined) {
		const file = SessionManager.findById(cwd, sessionId);
		const revision = file && (await fileRevision(file));
		if (revision && revision !== base)
			throw new Conflict('The chat changed since.', { revision }, ['revision']);
	}
	if (!(await deleteSession(sessionId))) error(404, 'Chat not found');
}
