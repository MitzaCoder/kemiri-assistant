import type { AssistantMessageEvent } from '@earendil-works/pi-ai';
import { describe, expect, it, vi } from 'vitest';
import {
	blocksOf,
	createWriter,
	guessLanguage,
	keptNumbers,
	nextPiece,
	parseWritten,
	plainText,
	sentencesOf,
	type Piece,
	type WriterDeps
} from './writer';

const model = { provider: 'llama-swap', id: 'gemma', api: 'openai-completions' } as never;

/** A model that writes `answer` a few characters at a time, or fails. */
function writer(answer: string | Error) {
	const stream = vi.fn<WriterDeps['stream']>(async function* () {
		if (answer instanceof Error) throw answer;
		for (let i = 0; i < answer.length; i += 5)
			yield { type: 'text_delta', delta: answer.slice(i, i + 5) } as AssistantMessageEvent;
		yield { type: 'done', reason: 'stop' } as AssistantMessageEvent;
	});
	const write = createWriter({ model: async () => ({ model, thinkingLevel: 'off' }), stream });
	return { write, stream };
}

async function all(pieces: AsyncIterable<Piece>) {
	const out: Piece[] = [];
	for await (const p of pieces) out.push(p);
	return out;
}

describe('blocksOf', () => {
	const md = 'Am verificat factura.\n\n- unu\n- doi\n\n```bash\nls\n```\n\nUltimul paragraf';

	it('gives every block of a finished reply', () => {
		expect(blocksOf(md, md.length).map((b) => b.token.type)).toEqual([
			'paragraph',
			'list',
			'code',
			'paragraph'
		]);
	});

	it('holds back the last block of a reply still being written', () => {
		expect(blocksOf(md, 0).map((b) => b.token.type)).toEqual(['paragraph', 'list', 'code']);
		expect(blocksOf('Doar o propoziție care cre', 0)).toEqual([]);
	});

	it('gives the last block once the model has moved on from it', () => {
		const text = 'Mă uit la vreme.';
		expect(blocksOf(text, text.length).map((b) => b.markdown)).toEqual([text]);
		expect(blocksOf(`${text}\n\nȘi`, text.length).map((b) => b.markdown)).toEqual([text]);
	});
});

describe('plainText', () => {
	it('reads prose without its markdown, and says code and tables are on screen', () => {
		const [p, list, code, table] = blocksOf(
			'Factura e **247 lei**, vezi [aici](https://x.ro/1).\n\n1. Deschide *Enel*\n2. Plătește\n\n```\nopen x\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
			Infinity
		);
		expect(plainText(p, 'ro')).toBe('Factura e 247 lei, vezi aici.');
		expect(plainText(list, 'ro')).toBe('Deschide Enel. Plătește.');
		expect(plainText(code, 'ro')).toBe('Am pus codul pe ecran.');
		expect(plainText(table, 'en')).toBe('The table is on screen.');
	});
});

describe('keptNumbers', () => {
	const [block] = blocksOf(
		'Factura e 247 lei, scadentă pe 15.10.2026, vezi [link](https://x.ro/99).',
		Infinity
	);

	it('takes text with the same numbers', () => {
		expect(keptNumbers(block, 'Factura e 247 de lei, scadentă pe 15.10.2026.')).toBe(true);
	});

	it('refuses a changed, added or dropped number', () => {
		expect(keptNumbers(block, 'Factura e 247 de lei, scadentă pe 14.10.2026.')).toBe(false);
		expect(keptNumbers(block, 'Factura e 247 de lei, scadentă pe 15.10.2026, 3 zile.')).toBe(false);
		expect(keptNumbers(block, 'Factura e de lei, scadentă pe 15.10.2026.')).toBe(false);
	});

	it('lets numbers of addresses and code go unsaid', () => {
		const [code] = blocksOf('```\ncurl -d 42 x\n```', Infinity);
		expect(keptNumbers(code, 'Am pus comanda pe ecran.')).toBe(true);
	});
});

describe('parseWritten', () => {
	it('takes the language from the tag', () => {
		expect(parseWritten('[ro] Bună dimineața.')).toEqual({ lang: 'ro', text: 'Bună dimineața.' });
		expect(parseWritten('Hello.')).toEqual({ text: 'Hello.' });
	});
});

describe('nextPiece', () => {
	it('gives a sentence once it ends', () => {
		expect(nextPiece('Bună ziua. Ce', undefined)).toEqual({
			piece: 'Bună ziua.',
			rest: 'Ce',
			full: true
		});
		expect(nextPiece('Bună ziua', undefined)).toBeUndefined();
	});

	it('does not end a sentence inside a number', () => {
		expect(nextPiece('Pe 15.10.2026 e', undefined)).toBeUndefined();
	});

	it('gives the first clause at a comma when asked', () => {
		expect(nextPiece('Pentru drumul la Brașov, ia trenul', 10)).toEqual({
			piece: 'Pentru drumul la Brașov,',
			rest: 'ia trenul',
			full: false
		});
	});
});

describe('the writer', () => {
	const [block] = blocksOf(
		'Factura: **247 lei**, scadentă pe 15.10.2026. Plătește online.',
		Infinity
	);
	const text = (pieces: Piece[]) => pieces.map((p) => p.text);

	it('reads what the model writes as it comes, its numbers in words', async () => {
		const { write, stream } = writer(
			'[ro] Factura e 247 de lei, scadentă pe 15.10.2026. Plătește online.'
		);
		const pieces = await all(write(block, '', undefined, undefined));
		expect(text(pieces)).toEqual([
			'Factura e două sute patruzeci și șapte de lei, scadentă pe cincisprezece octombrie două mii douăzeci și șase.',
			'Plătește online.'
		]);
		expect(pieces.every((p) => p.lang === 'ro' && !p.plain && p.full)).toBe(true);
		const [, context, options] = stream.mock.calls[0];
		expect(context.messages[0].content).toContain('**247 lei**');
		expect(options).toMatchObject({
			temperature: 0,
			samplingParams: { chat_template_kwargs: { enable_thinking: false } }
		});
	});

	it('reads the first clause of a reply on its own', async () => {
		const { write } = writer('[ro] Factura e 247 de lei, scadentă pe 15.10.2026. Plătește online.');
		const pieces = await all(write(block, '', undefined, undefined, true));
		expect(text(pieces)[0]).toBe('Factura e două sute patruzeci și șapte de lei,');
		expect(pieces[0].full).toBe(false);
	});

	it('gives the model what was read before', async () => {
		const { write, stream } = writer('[ro] Bine.');
		await all(write(block, 'Am citit factura.', 'ro', undefined));
		expect(stream.mock.calls[0][1].messages[0].content).toContain(
			'<before>\nAm citit factura.\n</before>'
		);
	});

	it('reads the block as written when the model changes a number', async () => {
		const { write } = writer('[ro] Factura e 247 de lei, scadentă pe 14.10.2026. Plătește online.');
		const pieces = await all(write(block, '', undefined, undefined));
		expect(text(pieces)).toEqual([
			'Factura: două sute patruzeci și șapte de lei, scadentă pe cincisprezece octombrie două mii douăzeci și șase.',
			'Plătește online.'
		]);
		expect(pieces.every((p) => p.plain)).toBe(true);
	});

	it('reads the block again as written when the model dropped a number', async () => {
		const [two] = blocksOf('Costă 247 lei. Vine pe 3 mai.', Infinity);
		const { write } = writer('[ro] Costă 247 de lei. Vine curând.');
		const pieces = await all(write(two, '', undefined, undefined));
		expect(pieces.map((p) => [p.text, p.plain])).toEqual([
			['Costă două sute patruzeci și șapte de lei.', false],
			// Only the end tells a number was dropped.
			['Vine curând.', false],
			['Costă două sute patruzeci și șapte de lei.', true],
			['Vine pe trei mai.', true]
		]);
	});

	it('reads the block as written when the model fails, guessing the language', async () => {
		const { write } = writer(new Error('connection refused'));
		const pieces = await all(write(block, '', undefined, undefined));
		expect(pieces.every((p) => p.plain && p.lang === 'ro')).toBe(true);
		expect(text(pieces).join(' ')).toContain('cincisprezece octombrie');
	});

	it('lets the model say nothing of code', async () => {
		const [code] = blocksOf('```\nls -la\n```', Infinity);
		const { write } = writer('[en] ');
		expect(await all(write(code, 'I listed the files.', 'en', undefined))).toEqual([]);
	});

	it('spells numbers in the reply’s language, not the block’s', async () => {
		const [en] = blocksOf('Total: 3 items.', Infinity);
		const { write } = writer('[en] Total: 3 items.');
		expect(text(await all(write(en, '', 'ro', undefined)))).toEqual(['Total: trei items.']);
	});
});

describe('guessLanguage', () => {
	it('tells Romanian from English', () => {
		expect(guessLanguage('Ai trei mesaje noi de la mama și o notificare.')).toBe('ro');
		expect(guessLanguage('You have three new messages and a notification.')).toBe('en');
	});
});

describe('sentencesOf', () => {
	it('splits text into sentences', () => {
		expect(sentencesOf('Bună! Ce faci? Eu sunt bine. Tu')).toEqual([
			'Bună!',
			'Ce faci?',
			'Eu sunt bine.',
			'Tu'
		]);
	});

	it('keeps the first sentence short, cut at a comma', () => {
		const text =
			'Pentru drumul de la București la Brașov, cea mai bună opțiune este trenul, care durează două ore. Apoi.';
		expect(sentencesOf(text, 300, 60)).toEqual([
			'Pentru drumul de la București la Brașov,',
			'cea mai bună opțiune este trenul, care durează două ore.',
			'Apoi.'
		]);
	});

	it('cuts a sentence too long at its commas', () => {
		const long = `${'a'.repeat(200)}, ${'b'.repeat(200)}, c.`;
		expect(sentencesOf(long)).toEqual([`${'a'.repeat(200)},`, `${'b'.repeat(200)}, c.`]);
	});
});
