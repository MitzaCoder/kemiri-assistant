import type { MediaFile } from '#lib/media';

/** An image the agent showed: `show_image`, or a CLI's card naming a file (a screenshot). */
export interface ImageCardData {
	type: 'image';
	image: MediaFile;
	caption?: string;
}
