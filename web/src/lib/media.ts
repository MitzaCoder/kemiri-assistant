/**
 * A file kept with a chat (`#lib/server/media`), as cards carry it: images
 * the agent showed and PDFs cards brought. A CLI names the local file
 * (`{ "file": "/abs/path", "name": "…" }`); the server takes it in and puts
 * this in its place.
 */
export interface MediaFile {
	/** Its id: `/api/media/<media>` serves it. */
	media: string;
	mime: string;
	size: number;
	/** The name it downloads as. */
	name: string;
	/** An image's size in pixels, when its header tells. */
	width?: number;
	height?: number;
}

/** Where a kept file is served; `download` makes the browser save it under its name. */
export function mediaUrl(file: MediaFile, download = false): string {
	const url = `/api/media/${file.media}`;
	return download ? `${url}?download=${encodeURIComponent(file.name)}` : url;
}

/** Whether a card's value is a kept file. */
export function isMediaFile(value: unknown): value is MediaFile {
	const v = value as Partial<MediaFile> | null | undefined;
	return (
		typeof v === 'object' &&
		v !== null &&
		typeof v.media === 'string' &&
		/^[0-9a-f]{32}$/.test(v.media) &&
		typeof v.mime === 'string'
	);
}
