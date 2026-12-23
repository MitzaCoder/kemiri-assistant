import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import core from './001-core.sql?raw';
import setup from './002-setup.sql?raw';

// Append only. The position is SQLite's user_version, starting at one.
export const migrations = [core, setup];

// drizzle-kit may quote a renamed table differently. Preserve string literals.
export function schemaDDL(db: Database.Database) {
	const statements = db
		.prepare(
			"SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name"
		)
		.pluck()
		.all() as string[];
	return statements
		.map((sql) => sql.replace(/'(?:''|[^'])*'|[\s`"]+/g, (s) => (s.startsWith("'") ? s : '')))
		.join('\n');
}

// Adopt only a complete known schema, never an intermediate db:push pass.
function baseline(db: Database.Database) {
	const actual = schemaDDL(db);
	const reference = new Database(':memory:');
	try {
		for (const [index, sql] of migrations.entries()) {
			reference.exec(sql);
			if (schemaDDL(reference) === actual) return index + 1;
		}
		throw Error(
			'Unrecognized unversioned database. Stop, back up the database and check its migration history before retrying. No changes were made.'
		);
	} finally {
		reference.close();
	}
}

function backup(db: Database.Database, version: number) {
	// serialize includes committed WAL pages. Do not copy just the main file.
	const file = `${db.name}.before-v${version}-${randomUUID()}.db`;
	writeFileSync(file + '.partial', db.serialize(), { mode: 0o600, flag: 'wx', flush: true });
	renameSync(file + '.partial', file);
	console.info(`Database backup before migration: ${file}`);
}

export function initializeDatabase(db: Database.Database, steps: readonly string[] = migrations) {
	db.transaction(() => {
		const version = Number(db.pragma('user_version', { simple: true }));
		if (version > steps.length)
			throw Error(
				`Database version ${version} is newer than this program supports (${steps.length}). Upgrade Kemiri Assistant before starting.`
			);
		if (version === steps.length) return;
		const empty =
			version === 0 && !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get();
		const from = empty ? 0 : version || baseline(db);
		if (!empty && !db.memory) backup(db, version);
		for (const sql of steps.slice(from)) db.exec(sql);
		if (empty) db.exec("INSERT INTO setup_progress VALUES ('model')");
		if (db.prepare('PRAGMA foreign_key_check').get())
			throw Error('Database contains broken references. Migration rolled back.');
		db.pragma(`user_version = ${steps.length}`);
	}).immediate();
}
export function setupStep(db: Database.Database) {
	return (
		(db.prepare('SELECT step FROM setup_progress').pluck().get() as string | undefined) ?? null
	);
}
