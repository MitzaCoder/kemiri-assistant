import { query } from '$app/server';
import { listNotes, NotePath, readNote } from '#lib/server/notes/vault';

export const getNotes = query(() => listNotes());

export const getNote = query(NotePath, (path) => readNote(path));
