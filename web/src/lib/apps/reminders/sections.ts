/**
 * Which sections of the Reminders page the user left open, kept on this
 * device (`localStorage`). Suggestions and Upcoming start open, History
 * closed; a search opens each section with hits without changing this.
 */

export type ReminderSection = 'suggested' | 'upcoming' | 'history';

export type ReminderSections = Record<ReminderSection, boolean>;

export const DEFAULT_SECTIONS: ReminderSections = {
	suggested: true,
	upcoming: true,
	history: false
};

/** The key the open sections are kept under, as `Sidebar` keeps its filter. */
export const SECTIONS_KEY = 'kemiri-assistant-reminder-sections';

interface Readable {
	getItem(key: string): string | null;
}

interface Writable {
	setItem(key: string, value: string): void;
}

/** The sections as the device last left them, or the defaults when there is no saved state. */
export function loadSections(storage: Readable | undefined): ReminderSections {
	if (!storage) return { ...DEFAULT_SECTIONS };
	let saved: Partial<ReminderSections>;
	try {
		saved = JSON.parse(storage.getItem(SECTIONS_KEY) ?? '') as Partial<ReminderSections>;
	} catch {
		return { ...DEFAULT_SECTIONS };
	}
	const open = (section: ReminderSection) =>
		typeof saved[section] === 'boolean' ? (saved[section] as boolean) : DEFAULT_SECTIONS[section];
	return { suggested: open('suggested'), upcoming: open('upcoming'), history: open('history') };
}

/** Remembers the open sections on the device. */
export function saveSections(storage: Writable | undefined, sections: ReminderSections): void {
	if (!storage) return;
	try {
		storage.setItem(SECTIONS_KEY, JSON.stringify(sections));
	} catch {
		// A full or blocked storage only costs the next visit the defaults.
	}
}
