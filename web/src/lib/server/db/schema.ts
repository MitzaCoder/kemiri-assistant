import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { user, session } from './auth.schema';

export const task = sqliteTable('task', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	title: text('title').notNull(),
	priority: integer('priority').notNull().default(1)
});

/** Browsers that turned on notifications (see `#lib/server/push`). */
export const pushSubscription = sqliteTable('push_subscription', {
	android: integer('android', { mode: 'boolean' }).notNull().default(false),
	endpoint: text('endpoint').primaryKey(),
	p256dh: text('p256dh').notNull(),
	auth: text('auth').notNull(),
	/** The UI language, which notifications are written in. */
	locale: text('locale').notNull(),
	/** The app's origin as the browser saw it; sent to the push service as the VAPID contact. */
	origin: text('origin').notNull(),
	/** The owner whose notifications this browser gets; registered only when signed in. */
	sessionId: text('session_id').references(() => session.id, { onDelete: 'cascade' }),
	userId: text('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	createdAt: integer('created_at', { mode: 'timestamp_ms' })
		.notNull()
		.$defaultFn(() => new Date())
});

/** Android app installs that turned on notifications (see `#lib/server/fcm`). */
export const pushFcmToken = sqliteTable('push_fcm_token', {
	/** The FCM registration token of the app install. */
	token: text('token').primaryKey(),
	/** The app's language, which notifications are written in. */
	locale: text('locale').notNull(),
	/** The owner whose notifications this install gets; registered only when signed in. */
	sessionId: text('session_id').references(() => session.id, { onDelete: 'cascade' }),
	userId: text('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	createdAt: integer('created_at', { mode: 'timestamp_ms' })
		.notNull()
		.$defaultFn(() => new Date())
});

/**
 * The VAPID key pair that signs push messages, generated on first use. It
 * lives next to the subscriptions because they are only valid for this key.
 */
export const pushVapidKey = sqliteTable('push_vapid_key', {
	id: integer('id').primaryKey(),
	publicKey: text('public_key').notNull(),
	privateKey: text('private_key').notNull()
});

/**
 * A prompt the scheduler sends to the assistant at set times (see `#lib/server/tasks`).
 * Exactly one of `runAt` (once) and `cron` (recurring) is set.
 */
export const scheduledTask = sqliteTable('scheduled_task', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	title: text('title').notNull(),
	prompt: text('prompt').notNull(),
	runAt: integer('run_at', { mode: 'timestamp_ms' }),
	/** Five or six fields, in `TIME_ZONE` (`#lib/tasks/schedule`). */
	cron: text('cron'),
	/** The chat each run continues; without one, every run starts a new chat. */
	sessionId: text('session_id'),
	/** The model and effort of new chats; the default model when unset. */
	modelProvider: text('model_provider'),
	modelId: text('model_id'),
	thinkingLevel: text('thinking_level'),
	enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
	/** Unset when the task is disabled or has no runs left. */
	nextRunAt: integer('next_run_at', { mode: 'timestamp_ms' }),
	lastRunAt: integer('last_run_at', { mode: 'timestamp_ms' }),
	/** The chat of the last run. */
	lastSessionId: text('last_session_id'),
	lastStatus: text('last_status', { enum: ['running', 'done', 'failed', 'missed'] }),
	lastError: text('last_error'),
	createdAt: integer('created_at', { mode: 'timestamp_ms' })
		.notNull()
		.$defaultFn(() => new Date())
});

/**
 * The server's stable identity, one row, for `GET /.well-known/kemiri-assistant`
 * (AUTH.md). Made on first use; a client keeps it per server.
 */
export const serverIdentity = sqliteTable('server_identity', {
	/** Always 1: there is one server per database. */
	id: integer('id').primaryKey(),
	serverId: text('server_id').notNull()
});

/** One-use pairing tokens, kept hashed rather than as given (AUTH.md). */
export const pairingToken = sqliteTable('pairing_token', {
	/** SHA-256 of the token, hex. */
	hash: text('hash').primaryKey(),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
	expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
	usedAt: integer('used_at', { mode: 'timestamp_ms' })
});

export * from './auth.schema';

export const setupProgress = sqliteTable('setup_progress', { step: text('step').primaryKey() });
