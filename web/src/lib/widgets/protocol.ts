/**
 * Widgets: cards drawn from data that skill CLIs print, without the model
 * reading or writing that data.
 *
 * With `KEMIRI_ASSISTANT_WIDGETS=1` in their environment, CLIs print one line per card
 * on stderr: `@@kemiri-assistant-widget {"type":"weather.now",…}`. The
 * server extension (`server/pi/widgets.ts`) removes those lines from the
 * bash result before the model sees it, stores the cards in the result's
 * `details.widgets` (kept in the session, never sent to the model), and leaves
 * a one-line hint in their place. The browser draws them under the tool call.
 *
 * A card can name local files (`{ "file": "/abs/path", "name": "…" }`); the
 * server keeps them with the chat and puts a `MediaFile` (`#lib/media`) in
 * their place. The `image` card (`{ type: 'image', image, caption? }`) shows
 * one, as `show_image` does.
 */

export const WIDGET_PREFIX = '@@kemiri-assistant-widget ';

/** Card types the browser can draw. Lines with other types are left for the model. */
export const WIDGET_TYPES = [
	'weather.now',
	'weather.forecast',
	'weather.alerts',
	'weather.uv',
	'weather.comfort',
	'train.journeys',
	'train.board',
	'train.timetable',
	'train.seats',
	'train.ticket',
	'train.payment',
	'fuel.stations',
	'image',
	'artifact'
] as const;

export type WidgetType = (typeof WIDGET_TYPES)[number];

export interface WidgetData {
	type: WidgetType;
	[key: string]: unknown;
}

function isWidget(value: unknown): value is WidgetData {
	return (
		typeof value === 'object' &&
		value !== null &&
		WIDGET_TYPES.includes((value as { type?: unknown }).type as WidgetType)
	);
}

/** Split widget lines off tool output. Malformed or unknown lines stay in the text. */
export function extractWidgets(text: string): { text: string; widgets: WidgetData[] } {
	if (!text.includes(WIDGET_PREFIX)) return { text, widgets: [] };
	const widgets: WidgetData[] = [];
	const kept = text.split('\n').filter((line) => {
		if (!line.startsWith(WIDGET_PREFIX)) return true;
		try {
			const value: unknown = JSON.parse(line.slice(WIDGET_PREFIX.length));
			if (!isWidget(value)) return true;
			widgets.push(value);
			return false;
		} catch {
			return true;
		}
	});
	return { text: kept.join('\n').replace(/\n+$/, ''), widgets };
}

/** Hide widget lines in tool output shown while the command still runs. */
export function stripWidgetLines(text: string): string {
	if (!text.includes(WIDGET_PREFIX)) return text;
	return text
		.split('\n')
		.filter((line) => !line.startsWith(WIDGET_PREFIX))
		.join('\n');
}

/** Cards stored on a tool result by the server extension. */
export function widgetsOf(details: unknown): WidgetData[] {
	const widgets = (details as { widgets?: unknown } | undefined)?.widgets;
	return Array.isArray(widgets) ? widgets.filter(isWidget) : [];
}
