import path from 'node:path';
import { Type } from '@earendil-works/pi-ai';
import { defineTool, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { isMediaFile, type MediaFile } from '#lib/media';
import { extractWidgets, type WidgetData } from '#lib/widgets/protocol';
import type { MediaStore } from '#lib/server/media';

// Kept free of SvelteKit imports: the guard's tests load it with pi alone.

export interface WidgetsOptions {
	/** Where files that cards name are kept; without it cards lose them. */
	media?: () => Pick<MediaStore, 'add'>;
	/** The cards a tool call made, once their files are kept, for the apps (the tickets). */
	onCards?: (cards: WidgetData[], sessionId: string) => void;
	/** The agent's cwd, which relative paths given to `show_image` start from. */
	cwd?: string;
}

/**
 * Takes the local files a card names (`{ "file": "/abs/path", "name"? }`,
 * anywhere in it) into the media store for the chat, putting what the apps
 * draw (`MediaFile`) in their place. A file it cannot take is left out, so a
 * card never carries a local path to the apps.
 */
async function keepFiles(
	value: unknown,
	owner: string,
	media?: Pick<MediaStore, 'add'>
): Promise<unknown> {
	if (Array.isArray(value)) {
		const kept = await Promise.all(value.map((v) => keepFiles(v, owner, media)));
		return kept.filter((v) => v !== undefined);
	}
	if (typeof value !== 'object' || value === null) return value;
	const record = value as Record<string, unknown>;
	if (typeof record.file === 'string') {
		if (!media || !path.isAbsolute(record.file)) return undefined;
		const name = typeof record.name === 'string' ? record.name : undefined;
		return media.add(record.file, owner, { kinds: 'any', name }).catch(() => undefined);
	}
	const out: Record<string, unknown> = {};
	for (const [key, v] of Object.entries(record)) {
		const kept = await keepFiles(v, owner, media);
		if (kept !== undefined) out[key] = kept;
	}
	return out;
}

/**
 * Asks skill CLIs for widget lines and moves them out of the model's view
 * (see `#lib/widgets/protocol`). The model only gets a short hint, so a card
 * costs it a few prompt tokens and no output tokens. Files cards name are
 * kept with the chat (`#lib/server/media`). Adds `show_image`, which shows
 * the user an image file as an `image` card.
 */
export function widgets(opts: WidgetsOptions = {}) {
	return (pi: ExtensionAPI) => {
		// Inherited by every command the bash tool runs. Terminal pi sessions do
		// not load this extension, so their CLIs print plain text only.
		process.env.KEMIRI_ASSISTANT_WIDGETS = '1';

		pi.on('tool_result', async (event, ctx) => {
			if (event.toolName !== 'bash') return;
			const found: WidgetData[] = [];
			const content = event.content.map((block) => {
				if (block.type !== 'text') return block;
				const extracted = extractWidgets(block.text);
				found.push(...extracted.widgets);
				return { ...block, text: extracted.text };
			});
			if (found.length === 0) return;

			const sessionId = ctx.sessionManager.getSessionId();
			const media = opts.media?.();
			const cards = (
				await Promise.all(
					found.map((card) => keepFiles(card, `chat:${sessionId}`, media) as Promise<WidgetData>)
				)
			).filter((card) => card.type !== 'image' || isMediaFile(card.image));
			if (cards.length) opts.onCards?.(cards, sessionId);

			const types = [...new Set(found.map((w) => w.type))].join(', ');
			content.push({
				type: 'text',
				// Small local models need a concrete, checkable instruction; "be brief" is ignored.
				text: `[The user sees all of the above as a card (${types}). Do not list or repeat it. Answer in one or two sentences unless the user asked for more.]`
			});
			return {
				content,
				// Replacing content without returning this would drop it (pi's tool_result runner).
				...(event.structuredContent === undefined
					? {}
					: { structuredContent: event.structuredContent }),
				details: { ...(event.details as object | undefined), widgets: cards }
			};
		});

		pi.registerTool(
			defineTool({
				name: 'show_image',
				label: 'Show image',
				description:
					'Show the user an image file in the chat: a chart, a screenshot, a code to scan. PNG, JPEG, WebP or GIF, up to 10 MB. The user cannot see images you read, or files you only name.',
				promptSnippet: 'Show the user an image file (PNG, JPEG, WebP, GIF) in the chat',
				promptGuidelines: [
					'To show the user an image, call show_image with its path. Never paste base64, write data: URLs or start a web server to share a file: the user cannot open files on this computer.'
				],
				parameters: Type.Object({
					path: Type.String({
						description: 'The image file, absolute or from the working directory.'
					}),
					caption: Type.Optional(Type.String({ description: 'A few words under the image.' }))
				}),
				async execute(_id, params, _signal, _onUpdate, ctx) {
					const media = opts.media?.();
					if (!media) throw new Error('Images cannot be shown here.');
					const given = params.path.replace(/^@/, '');
					const file = path.resolve(
						opts.cwd ?? ctx.cwd,
						given.replace(/^~(?=\/|$)/, process.env.HOME ?? '~')
					);
					const image: MediaFile = await media.add(
						file,
						`chat:${ctx.sessionManager.getSessionId()}`,
						{
							kinds: 'image'
						}
					);
					const caption = params.caption?.trim();
					const card = {
						type: 'image' as const,
						image,
						...(caption ? { caption: caption.slice(0, 300) } : {})
					};
					const size = image.width && image.height ? ` (${image.width}×${image.height})` : '';
					return {
						content: [{ type: 'text', text: `The user sees ${image.name}${size} in the chat.` }],
						details: { widgets: [card] }
					};
				}
			})
		);
	};
}

/** The extension with no media store: cards lose their files. */
export const widgetsExtension = widgets();
