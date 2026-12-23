import { isolatedMedia } from './isolated-tools';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it } from 'vitest';
import { WIDGET_PREFIX, type WidgetData } from '#lib/widgets/protocol';
import { MediaStore } from '#lib/server/media';
import { widgets, widgetsExtension, type WidgetsOptions } from './widgets';

type Handler = (event: Record<string, unknown>, ctx: unknown) => unknown;
type Tool = {
	name: string;
	execute: (...args: unknown[]) => Promise<{ content: { text: string }[]; details: unknown }>;
};

const ctx = { sessionManager: { getSessionId: () => 'chat-1' }, cwd: '/nowhere' };

function load(factory: (pi: ExtensionAPI) => void = widgetsExtension) {
	const handlers: Record<string, Handler> = {};
	const tools: Record<string, Tool> = {};
	factory({
		on: (name: string, h: Handler) => (handlers[name] = h),
		registerTool: (tool: Tool) => (tools[tool.name] = tool)
	} as unknown as ExtensionAPI);
	return {
		result: (event: Record<string, unknown>) =>
			handlers.tool_result(event, ctx) as Promise<
				{ content: { text: string }[]; details: { widgets: WidgetData[] } } | undefined
			>,
		tools
	};
}

const card = { type: 'weather.uv', place: 'Sinaia', uv: 3 };
const line = (value: unknown) => `${WIDGET_PREFIX}${JSON.stringify(value)}`;

/** A PNG header of a 640×480 image: all the store looks at. */
const PNG = Buffer.concat([
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
	Buffer.from('IHDR'),
	Buffer.from([0, 0, 2, 128, 0, 0, 1, 224, 8, 6, 0, 0, 0])
]);

function box() {
	const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-widgets-'));
	const file = (name: string, body: Buffer | string) => {
		const p = path.join(dir, name);
		writeFileSync(p, body);
		return p;
	};
	const store = new MediaStore(path.join(dir, 'chats'));
	const shown: [WidgetData[], string][] = [];
	const opts: WidgetsOptions = {
		media: () => store,
		onCards: (cards, sessionId) => shown.push([cards, sessionId]),
		cwd: dir
	};
	return { dir, file, store, shown, opts };
}

describe('widgetsExtension', () => {
	const before = process.env.KEMIRI_ASSISTANT_WIDGETS;
	afterEach(() => {
		if (before === undefined) delete process.env.KEMIRI_ASSISTANT_WIDGETS;
		else process.env.KEMIRI_ASSISTANT_WIDGETS = before;
	});

	it('asks CLIs for widgets', () => {
		delete process.env.KEMIRI_ASSISTANT_WIDGETS;
		load();
		expect(process.env.KEMIRI_ASSISTANT_WIDGETS).toBe('1');
	});

	it('moves cards from bash output into details and leaves a hint', async () => {
		const result = await load().result({
			toolName: 'bash',
			content: [{ type: 'text', text: `UV 3\n${line(card)}\n` }],
			details: { fullOutputPath: '/tmp/x' }
		});
		expect(result!.content[0].text).toBe('UV 3');
		expect(result!.content[1].text).toMatch(/card \(weather\.uv\)\. Do not list or repeat it/);
		expect(result!.details).toEqual({ fullOutputPath: '/tmp/x', widgets: [card] });
	});

	it('ignores other tools and output without widgets', async () => {
		const { result } = load();
		expect(
			await result({ toolName: 'read', content: [{ type: 'text', text: line(card) }] })
		).toBeUndefined();
		expect(
			await result({ toolName: 'bash', content: [{ type: 'text', text: 'hi' }] })
		).toBeUndefined();
	});
});

describe('files cards name', () => {
	const ticket = (pdf: unknown) => ({ type: 'train.ticket', order_id: 7, stage: 'paid', pdf });

	it('are kept with the chat, and the apps get the cards with them', async () => {
		const b = box();
		const pdf = b.file('comanda-7.pdf', '%PDF-1.7 made up');
		const result = await load(widgets(b.opts)).result({
			toolName: 'bash',
			content: [{ type: 'text', text: line(ticket({ file: pdf, name: 'comanda-7.pdf' })) }]
		});
		const [shown] = result!.details.widgets;
		expect(shown.pdf).toMatchObject({
			mime: 'application/pdf',
			name: 'comanda-7.pdf',
			size: 16,
			media: expect.stringMatching(/^[0-9a-f]{32}$/)
		});
		expect(JSON.stringify(result!.details)).not.toContain(b.dir);
		expect(b.shown).toEqual([[[shown], 'chat-1']]);
		// The chat owns it: deleting the chat deletes it.
		const id = (shown.pdf as { media: string }).media;
		await b.store.release('chat:chat-1');
		expect(b.store.get(id)).toBeUndefined();
	});

	it('are left out when they cannot be kept: no store, a relative path, not an image or a PDF', async () => {
		const b = box();
		const pdf = b.file('x.pdf', '%PDF-1.7');
		const text = b.file('secret.txt', 'ssh-ed25519 AAAA');
		const noStore = await load().result({
			toolName: 'bash',
			content: [{ type: 'text', text: line(ticket({ file: pdf })) }]
		});
		expect(noStore!.details.widgets[0]).toEqual({
			type: 'train.ticket',
			order_id: 7,
			stage: 'paid'
		});
		for (const file of ['x.pdf', text, path.join(b.dir, 'missing.pdf')]) {
			const r = await load(widgets(b.opts)).result({
				toolName: 'bash',
				content: [{ type: 'text', text: line(ticket({ file })) }]
			});
			expect(r!.details.widgets[0].pdf).toBeUndefined();
		}
	});

	it('make image cards, which go when their image cannot be kept', async () => {
		const b = box();
		const png = b.file('shot.png', PNG);
		const r = await load(widgets(b.opts)).result({
			toolName: 'bash',
			content: [
				{
					type: 'text',
					text: [
						line({ type: 'image', image: { file: png }, caption: 'The page' }),
						line({ type: 'image', image: { file: '/nope.png' } })
					].join('\n')
				}
			]
		});
		expect(r!.details.widgets).toEqual([
			{
				type: 'image',
				caption: 'The page',
				image: expect.objectContaining({
					mime: 'image/png',
					name: 'shot.png',
					width: 640,
					height: 480
				})
			}
		]);
	});
});

describe('show_image', () => {
	it('shows an image file as a card and tells the model only that it did', async () => {
		const b = box();
		b.file('chart.png', PNG);
		const { tools } = load(widgets(b.opts));
		const result = await tools.show_image.execute(
			'call',
			{ path: 'chart.png', caption: ' Sales ' },
			undefined,
			undefined,
			ctx
		);
		expect(result.content[0].text).toBe('The user sees chart.png (640×480) in the chat.');
		expect(result.details).toEqual({
			widgets: [
				{
					type: 'image',
					caption: 'Sales',
					image: expect.objectContaining({ mime: 'image/png', width: 640 })
				}
			]
		});
	});

	it('refuses what is not an image, and works only where images can be kept', async () => {
		const b = box();
		const pdf = b.file('x.pdf', '%PDF-1.7');
		const { tools } = load(widgets(b.opts));
		await expect(
			tools.show_image.execute('c', { path: pdf }, undefined, undefined, ctx)
		).rejects.toThrow(/not a PNG, JPEG, WebP or GIF/);
		await expect(
			load().tools.show_image.execute('c', { path: pdf }, undefined, undefined, ctx)
		).rejects.toThrow(/cannot be shown here/);
	});
});

it.skipIf(process.platform !== 'linux' || spawnSync('bwrap', ['--version']).status !== 0)(
	'cannot import a private file named by a skill in a card',
	async () => {
		const b = box();
		const workspace = path.join(b.dir, 'workspace');
		mkdirSync(workspace);
		const outside = b.file('server.png', PNG);
		const inside = b.file('workspace/plot.png', PNG);
		const roots = {
			workspace,
			web: process.cwd(),
			skills: '',
			notes: '',
			location: '',
			artifacts: ''
		};
		const result = await load(
			widgets({ ...b.opts, media: () => isolatedMedia(roots, b.store) })
		).result({
			toolName: 'bash',
			content: [
				{
					type: 'text',
					text: [outside, inside].map((file) => line({ type: 'image', image: { file } })).join('\n')
				}
			]
		});
		expect(result?.details.widgets).toHaveLength(1);
		expect(result?.details.widgets[0]).toMatchObject({ image: { name: 'plot.png' } });
	}
);
