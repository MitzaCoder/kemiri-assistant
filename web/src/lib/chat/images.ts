import type { ImageContent } from '#lib/pi/types';

const MAX_EDGE = 2048;
const KEEP_BYTES = 1_500_000;
/** Formats model providers accept as-is; anything else is re-encoded. */
const SENDABLE = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

/**
 * Read an image file as base64, downscaling large photos (phone cameras)
 * to keep requests small. Small images are sent untouched.
 */
export async function toImageContent(file: File): Promise<ImageContent> {
	const bitmap = await decode(file);
	const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));

	if (scale === 1 && file.size <= KEEP_BYTES && SENDABLE.has(file.type)) {
		bitmap.close();
		return { type: 'image', mimeType: file.type, data: await toBase64(file) };
	}

	const canvas = new OffscreenCanvas(
		Math.round(bitmap.width * scale),
		Math.round(bitmap.height * scale)
	);
	canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
	return { type: 'image', mimeType: 'image/jpeg', data: await toBase64(blob) };
}

/**
 * Only Safari decodes HEIC, the default photo format on many phones, so
 * elsewhere those go through libheif (WASM, ~3 MB), loaded on first use.
 */
async function decode(file: File): Promise<ImageBitmap> {
	try {
		return await createImageBitmap(file);
	} catch (err) {
		const { heicTo, isHeic } = await import('heic-to');
		if (!(await isHeic(file))) throw err;
		return heicTo({ blob: file, type: 'bitmap' });
	}
}

async function toBase64(blob: Blob): Promise<string> {
	const url = await new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
	return url.slice(url.indexOf(',') + 1);
}

/**
 * Where an image of a message is: inline, or, in a chat's copy for offline
 * (`#lib/sync/types`), the media store, which the service worker keeps.
 */
export function imageSrc(image: { mimeType: string; data: string; media?: string }): string {
	return image.media ? `/api/media/${image.media}` : `data:${image.mimeType};base64,${image.data}`;
}
