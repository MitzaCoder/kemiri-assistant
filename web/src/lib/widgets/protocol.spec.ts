import { describe, expect, it } from 'vitest';
import { extractWidgets, stripWidgetLines, WIDGET_PREFIX, widgetsOf } from './protocol';

const card = { type: 'weather.forecast', place: 'Iasi', days: [] };
const line = (value: unknown) => WIDGET_PREFIX + JSON.stringify(value);

describe('extractWidgets', () => {
	it('moves widget lines out of the text', () => {
		const text = ['📅 PROGNOZĂ — Iasi', '   joi 24/09: 8…19 °C', line(card), ''].join('\n');
		expect(extractWidgets(text)).toEqual({
			text: '📅 PROGNOZĂ — Iasi\n   joi 24/09: 8…19 °C',
			widgets: [card]
		});
	});

	it('keeps malformed and unknown lines for the model', () => {
		const text = [line({ type: 'stock.chart' }), `${WIDGET_PREFIX}{oops`, 'plain'].join('\n');
		expect(extractWidgets(text)).toEqual({ text, widgets: [] });
	});

	it('leaves text without widgets untouched', () => {
		expect(extractWidgets('a\n\nb\n')).toEqual({ text: 'a\n\nb\n', widgets: [] });
	});
});

describe('stripWidgetLines', () => {
	it('hides widget lines, even unknown ones', () => {
		expect(stripWidgetLines(`a\n${line({ type: 'x' })}\nb`)).toBe('a\nb');
	});
});

describe('widgetsOf', () => {
	it('reads known cards from tool result details', () => {
		expect(widgetsOf({ truncation: {}, widgets: [card, { type: 'nope' }] })).toEqual([card]);
		expect(widgetsOf(undefined)).toEqual([]);
		expect(widgetsOf({ widgets: 'no' })).toEqual([]);
	});
});
