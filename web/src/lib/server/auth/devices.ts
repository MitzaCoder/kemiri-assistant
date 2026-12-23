import { and, desc, eq } from 'drizzle-orm';
import type { Database } from '#lib/server/db';
import { session } from '#lib/server/db/schema';

/** A browser or phone signed in as the owner (`session`), for the devices list in Settings. */
export interface SignedInDevice {
	id: string;
	/** The request that lists them is this one; it cannot be revoked from here. */
	current: boolean;
	userAgent: string | null;
	ipAddress: string | null;
	createdAt: Date;
	/** Last time it was used (better-auth refreshes it at most once a day). */
	updatedAt: Date;
	expiresAt: Date;
}

export function listDevices(
	db: Database,
	userId: string,
	currentSessionId: string | undefined,
	now = new Date()
): SignedInDevice[] {
	return db
		.select({
			id: session.id,
			userAgent: session.userAgent,
			ipAddress: session.ipAddress,
			createdAt: session.createdAt,
			updatedAt: session.updatedAt,
			expiresAt: session.expiresAt
		})
		.from(session)
		.where(eq(session.userId, userId))
		.orderBy(desc(session.updatedAt))
		.all()
		.filter((row) => row.expiresAt > now)
		.map((row) => ({ ...row, current: row.id === currentSessionId }));
}

/** Signs one device out; only its owner's session can be removed, by id. */
export function revokeDevice(db: Database, userId: string, id: string): boolean {
	return (
		db
			.delete(session)
			.where(and(eq(session.id, id), eq(session.userId, userId)))
			.run().changes > 0
	);
}
