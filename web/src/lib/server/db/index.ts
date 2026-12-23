import { initializeDatabase } from './initialize';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import Database from 'better-sqlite3';
import * as schema from './schema';
import { DATABASE_URL } from '$app/env/private';
import { building } from '$app/env';

if (!DATABASE_URL) throw new Error('DATABASE_URL is not set');

const client = new Database(building ? ':memory:' : DATABASE_URL);
// Another process may be migrating the same file (the server and a test run).
client.pragma('busy_timeout = 5000');
initializeDatabase(client);
/** The raw handle, for the few places that use SQL rather than drizzle (pairing). */
export const sqlite = client;

export const db = drizzle(client, { schema });
export type Database = typeof db;
