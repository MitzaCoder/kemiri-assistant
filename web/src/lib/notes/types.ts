/** A note in the vault. `path` is relative to the vault, with `/` and without `.md`. */
export interface NoteSummary {
	path: string;
	/** The file name: what `[[wikilinks]]` point at. */
	title: string;
	/** The folder, `''` at the root. */
	folder: string;
	modified: number;
}

/** A frontmatter field; lists (`tags: [a, b]`) have several values. */
export interface NoteProperty {
	key: string;
	values: string[];
}

export interface Note extends NoteSummary {
	properties: NoteProperty[];
	/** Markdown without the frontmatter; wikilinks are plain links to `/notes/<path>`. */
	body: string;
	/** Notes that link here, newest first. */
	backlinks: NoteSummary[];
}
