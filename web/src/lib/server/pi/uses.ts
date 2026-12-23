import type Database from 'better-sqlite3';
import type { ThinkingLevel } from '#lib/pi/types';
import { MODEL_USES, type ModelChoice, type ModelUse } from '#lib/pi/uses';
import { current, openAppDatabase } from '#lib/server/apps/sqlite';

/**
 * The model each part of the app picked (`#lib/pi/uses`), in a SQLite file
 * of its own: the box's settings.json is pi's, and pi drops keys it does
 * not know when it saves it.
 */

export const MIGRATIONS = [
	`CREATE TABLE model_use (
		use TEXT PRIMARY KEY,
		provider TEXT,
		model TEXT,
		thinking_level TEXT
	);`
];

interface Row {
	use: string;
	provider: string | null;
	model: string | null;
	thinking_level: string | null;
}

const NONE: ModelChoice = { model: null, thinkingLevel: null };

export class ModelUseStore {
	readonly db: Database.Database;

	constructor(file: string) {
		this.db = openAppDatabase(file, MIGRATIONS);
	}

	close() {
		this.db.close();
	}

	/** Every part's choice; a part without one follows the chats'. */
	all(): Record<ModelUse, ModelChoice> {
		const rows = this.db.prepare('SELECT * FROM model_use').all() as Row[];
		const saved = new Map(rows.map((row) => [row.use, row]));
		return Object.fromEntries(
			MODEL_USES.map((use) => {
				const row = saved.get(use);
				if (!row) return [use, NONE];
				return [
					use,
					{
						model: row.provider && row.model ? { provider: row.provider, id: row.model } : null,
						thinkingLevel: (row.thinking_level as ThinkingLevel | null) ?? null
					}
				];
			})
		) as Record<ModelUse, ModelChoice>;
	}

	/** Changes what the patch names of a part's choice; `null` goes back to following. */
	set(use: ModelUse, patch: Partial<ModelChoice>) {
		const choice = { ...this.all()[use], ...patch };
		this.db
			.prepare(
				`INSERT INTO model_use (use, provider, model, thinking_level)
				VALUES (@use, @provider, @model, @thinkingLevel)
				ON CONFLICT (use) DO UPDATE SET
					provider = excluded.provider, model = excluded.model,
					thinking_level = excluded.thinking_level`
			)
			.run({
				use,
				provider: choice.model?.provider ?? null,
				model: choice.model?.id ?? null,
				thinkingLevel: choice.thinkingLevel
			});
	}
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const global = globalThis as typeof globalThis & { __kemiriAssistantModelUses?: ModelUseStore };

/** The store in `file` (the box's `model-uses.db`), opened once. */
export function modelUseStore(file: string): ModelUseStore {
	return (global.__kemiriAssistantModelUses = current(
		global.__kemiriAssistantModelUses,
		ModelUseStore,
		file
	));
}
