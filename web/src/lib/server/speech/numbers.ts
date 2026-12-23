// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/**
 * Numbers written out as words, for text read aloud. The spoken version of
 * a reply (`writer.ts`) keeps numbers in digits, exactly as the reply has
 * them, because the model that writes it misreads them (15 as fourteen,
 * dropped digits); this turns them into words, the way they are said:
 * dates, times, amounts, phone numbers, codes, and in Romanian the forms a
 * number takes before a noun ("o", "două", "douăsprezece", "de").
 *
 * Only Romanian and English; other languages keep their digits.
 */

export type SpelledLanguage = 'ro' | 'en';

export const spellsNumbers = (lang: string): lang is SpelledLanguage =>
	lang === 'ro' || lang === 'en';

// ---------------------------------------------------------------- Romanian

/**
 * How a Romanian number ends, by what it counts:
 * - `count`: on its own or after a noun ("linia 2", "pagina 21"): unu, doi;
 * - `m`: before a masculine noun, or a neuter one in the singular: un, doi;
 * - `f`: before a feminine noun, or a neuter one in the plural: o, două;
 * - `hour`: an hour or minutes ("ora două", "la unu"): unu, două.
 */
type RoForm = 'count' | 'm' | 'f' | 'hour';

const RO_UNITS = ['zero', 'unu', 'doi', 'trei', 'patru', 'cinci', 'șase', 'șapte', 'opt', 'nouă'];
const RO_TEENS = [
	'zece',
	'unsprezece',
	'doisprezece',
	'treisprezece',
	'paisprezece',
	'cincisprezece',
	'șaisprezece',
	'șaptesprezece',
	'optsprezece',
	'nouăsprezece'
];
const RO_TENS = [
	'',
	'',
	'douăzeci',
	'treizeci',
	'patruzeci',
	'cincizeci',
	'șaizeci',
	'șaptezeci',
	'optzeci',
	'nouăzeci'
];
const RO_MONTHS = [
	'ianuarie',
	'februarie',
	'martie',
	'aprilie',
	'mai',
	'iunie',
	'iulie',
	'august',
	'septembrie',
	'octombrie',
	'noiembrie',
	'decembrie'
];

function roUnit(n: number, form: RoForm, alone: boolean): string {
	if (n === 1) {
		if (!alone) return form === 'f' ? 'una' : 'unu';
		return form === 'm' ? 'un' : form === 'f' ? 'o' : 'unu';
	}
	if (n === 2) return form === 'f' || form === 'hour' ? 'două' : 'doi';
	return RO_UNITS[n];
}

/** 0 < n < 1000. */
function roGroup(n: number, form: RoForm): string {
	const words: string[] = [];
	const h = Math.floor(n / 100);
	const r = n % 100;
	if (h === 1) words.push('o sută');
	else if (h === 2) words.push('două sute');
	else if (h > 2) words.push(`${RO_UNITS[h]} sute`);
	if (r > 0 && r < 10) words.push(roUnit(r, form, h === 0));
	else if (r === 12) words.push(form === 'f' || form === 'hour' ? 'douăsprezece' : 'doisprezece');
	else if (r >= 10 && r < 20) words.push(RO_TEENS[r - 10]);
	else if (r >= 20) {
		const u = r % 10;
		words.push(u ? `${RO_TENS[Math.floor(r / 10)]} și ${roUnit(u, form, false)}` : RO_TENS[r / 10]);
	}
	return words.join(' ');
}

/** "de" comes between a Romanian number and its noun when its last two digits are 00 or 20 and up. */
export const roNeedsDe = (n: number): boolean => n > 0 && (n % 100 === 0 || n % 100 >= 20);

/** A scale word after its count: o mie / două mii / douăzeci de mii. */
function roScale(count: number, one: string, many: string): string {
	if (count === 1) return one;
	return `${roGroup(count, 'f')}${roNeedsDe(count) ? ' de' : ''} ${many}`;
}

export function roInteger(n: number, form: RoForm = 'count'): string {
	if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`Cannot spell ${n}`);
	if (n === 0) return 'zero';
	const parts: string[] = [];
	const billions = Math.floor(n / 1e9);
	const millions = Math.floor((n % 1e9) / 1e6);
	const thousands = Math.floor((n % 1e6) / 1e3);
	const rest = n % 1e3;
	if (billions) parts.push(roScale(billions, 'un miliard', 'miliarde'));
	if (millions) parts.push(roScale(millions, 'un milion', 'milioane'));
	if (thousands) parts.push(roScale(thousands, 'o mie', 'mii'));
	if (rest) parts.push(roGroup(rest, form));
	return parts.join(' ');
}

/** Masculine nouns that follow numbers, in the plural; others take the feminine forms. */
const RO_MASCULINE_PLURAL = new Set(
	(
		'lei bani ani euro dolari cenți metri kilometri centimetri milimetri litri oameni copii pași ' +
		'frați prieteni colegi câini băieți bărbați clienți utilizatori participanți angajați membri ' +
		'pacienți elevi studenți profesori medici șoferi vecini pixeli biți octeți gigaocteți ' +
		'megaocteți kilobiți megabiți gigabiți wați kilowați volți amperi jucători pești'
	).split(' ')
);
/** Masculine nouns in the singular that end like feminine ones. */
const RO_MASCULINE_SINGULAR = new Set(
	'frate câine pește munte dinte nume preț leu euro tată papă'.split(' ')
);
/** Words that follow a number without being what it counts. */
const RO_NOT_NOUNS = new Set(
	(
		'și sau iar dar ori la în din de pe cu pentru până după înainte către spre între fără sub ' +
		'peste lângă prin a al ale am ai au are avem aveți e este era erau sunt sînt va vor voi ' +
		'ca că ce care cât câte decât nu mai deja încă doar numai aproximativ circa minus plus ' +
		'puncte punct virgulă fix dimineața seara noaptea'
	).split(' ')
);

/**
 * Nouns numbers count often in replies, in the plural. A number that needs
 * "de" is taken to count the word after it only when that word is one of
 * these or a "de" is already there: otherwise it may be a verb ("trenul
 * 1581 pleacă"), and a wrong "de" is worse than a missing one.
 */
const RO_COUNTED = new Set([
	...RO_MASCULINE_PLURAL,
	...(
		'luni săptămâni zile ore minute secunde grade kilograme grame procente mesaje notificări ' +
		'apeluri emailuri e-mailuri sarcini ședințe întâlniri persoane calorii kilocalorii pagini ' +
		'fișiere rânduri cuvinte caractere puncte voturi comenzi produse bucăți articole rezultate ' +
		'zboruri trenuri bilete locuri camere nopți mese porții rate etaje stații kilometri pași ' +
		'episoade capitole filme melodii poze fotografii imagini mașini case firme lucruri idei ' +
		'întrebări răspunsuri reminderuri memento-uri taskuri teste erori avertismente ture ture'
	).split(' ')
]);

/**
 * The form a number takes before `noun`, and whether "de" goes between.
 * `hasDe`: the text has a "de" after the number already.
 */
function roNounForm(
	n: number,
	noun: string | undefined,
	hasDe = false
): { form: RoForm; de: boolean } {
	const word = noun?.toLowerCase();
	if (!word || RO_NOT_NOUNS.has(word) || RO_MONTHS.includes(word))
		return { form: 'count', de: false };
	if (roNeedsDe(n) && !hasDe && !RO_COUNTED.has(word)) return { form: 'count', de: false };
	const feminine =
		n === 1
			? /[ăae]$/.test(word) && !RO_MASCULINE_SINGULAR.has(word)
			: !RO_MASCULINE_PLURAL.has(word);
	return { form: feminine ? 'f' : 'm', de: roNeedsDe(n) };
}

/** Read one digit at a time: codes, numbers with a leading zero. */
const digitByDigit = (digits: string, lang: SpelledLanguage) =>
	[...digits].map((d) => (lang === 'ro' ? RO_UNITS : EN_ONES)[Number(d)]).join(' ');

/** Digits after a decimal separator: as one number, or one by one after a leading zero. */
function fractionWords(digits: string, lang: SpelledLanguage): string {
	if (digits.length > 1 && digits.startsWith('0')) return digitByDigit(digits, lang);
	if (digits.length > 3) return digitByDigit(digits, lang);
	return lang === 'ro' ? roInteger(Number(digits)) : enInteger(Number(digits));
}

// ----------------------------------------------------------------- English

const EN_ONES = [
	'zero',
	'one',
	'two',
	'three',
	'four',
	'five',
	'six',
	'seven',
	'eight',
	'nine',
	'ten',
	'eleven',
	'twelve',
	'thirteen',
	'fourteen',
	'fifteen',
	'sixteen',
	'seventeen',
	'eighteen',
	'nineteen'
];
const EN_TENS = [
	'',
	'',
	'twenty',
	'thirty',
	'forty',
	'fifty',
	'sixty',
	'seventy',
	'eighty',
	'ninety'
];
const EN_MONTHS = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December'
];

function enBelow100(n: number): string {
	if (n < 20) return EN_ONES[n];
	const u = n % 10;
	return u ? `${EN_TENS[Math.floor(n / 10)]}-${EN_ONES[u]}` : EN_TENS[n / 10];
}

function enGroup(n: number): string {
	const h = Math.floor(n / 100);
	const r = n % 100;
	const words = h ? [`${EN_ONES[h]} hundred`] : [];
	if (r) words.push(enBelow100(r));
	return words.join(' ');
}

export function enInteger(n: number): string {
	if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`Cannot spell ${n}`);
	if (n === 0) return 'zero';
	const parts: string[] = [];
	const scales: [number, string][] = [
		[1e9, 'billion'],
		[1e6, 'million'],
		[1e3, 'thousand']
	];
	let rest = n;
	for (const [size, name] of scales) {
		const count = Math.floor(rest / size);
		if (count) parts.push(`${enGroup(count)} ${name}`);
		rest %= size;
	}
	if (rest) parts.push(enGroup(rest));
	return parts.join(' ');
}

const EN_ORDINAL: Record<string, string> = {
	one: 'first',
	two: 'second',
	three: 'third',
	five: 'fifth',
	eight: 'eighth',
	nine: 'ninth',
	twelve: 'twelfth'
};

export function enOrdinal(n: number): string {
	const words = enInteger(n);
	const match = /([a-z]+)$/.exec(words)!;
	const last = match[1];
	const ordinal =
		EN_ORDINAL[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`);
	return words.slice(0, match.index) + ordinal;
}

/** A year as it is said: twenty twenty-six, two thousand five, nineteen hundred. */
export function enYear(y: number): string {
	if (y >= 2000 && y < 2010) return enInteger(y);
	if (y >= 1100 && y < 2100) {
		const hi = Math.floor(y / 100);
		const lo = y % 100;
		return `${enBelow100(hi)} ${lo === 0 ? 'hundred' : lo < 10 ? `oh ${EN_ONES[lo]}` : enBelow100(lo)}`;
	}
	return enInteger(y);
}

/** English words before a year: "in 1999", "since 2020". */
const EN_YEAR_CUES = new Set(
	'in since from by of until till before after year around circa'.split(' ')
);

const EN_MONTH_ABBREVIATIONS: Record<string, string> = Object.fromEntries(
	EN_MONTHS.flatMap((month) => [
		[month.slice(0, 3).toLowerCase(), month],
		...(month === 'September' ? [['sept', month]] : [])
	])
);

// ------------------------------------------------------------------ Shared

const validDate = (d: number, m: number) => d >= 1 && d <= 31 && m >= 1 && m <= 12;

function dateWords(d: number, m: number, y: number | undefined, lang: SpelledLanguage): string {
	if (lang === 'ro') {
		const day = d === 1 ? 'întâi' : roInteger(d);
		return [day, RO_MONTHS[m - 1], y === undefined ? '' : roInteger(y)].filter(Boolean).join(' ');
	}
	return `${EN_MONTHS[m - 1]} ${enOrdinal(d)}${y === undefined ? '' : `, ${enYear(y)}`}`;
}

/** Two-digit years are of this century. */
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

function timeWords(h: number, min: number, lang: SpelledLanguage, beforeAmPm: boolean): string {
	if (lang === 'ro') {
		const hour = roInteger(h, 'hour');
		return min === 0 ? hour : `${hour} și ${roInteger(min, 'hour')}`;
	}
	const hour = enInteger(h);
	if (min === 0)
		return beforeAmPm ? hour : h > 12 || h === 0 ? `${hour} hundred` : `${hour} o'clock`;
	return `${hour} ${min < 10 ? `oh ${EN_ONES[min]}` : enBelow100(min)}`;
}

/** A group of a phone number or of a code read in parts. */
function groupWords(group: string, lang: SpelledLanguage): string {
	if (!/^\d+$/.test(group)) return group;
	if (group.length > 1 && group.startsWith('0')) return digitByDigit(group, lang);
	const n = Number(group);
	if (!Number.isSafeInteger(n)) return digitByDigit(group, lang);
	return lang === 'ro' ? roInteger(n) : enInteger(n);
}

/** Words that tell a day.month with no year is a date. */
const DATE_CUES = new Set(
	(
		'pe din până la de data și între scadent scadentă începând ' +
		'on from until till by due before after since and between'
	).split(' ')
);

const MONEY: Record<string, { lang: SpelledLanguage; cents: string; join: string }> = {
	lei: { lang: 'ro', cents: 'bani', join: 'și' },
	ron: { lang: 'ro', cents: 'bani', join: 'și' },
	euro: { lang: 'ro', cents: 'cenți', join: 'și' },
	dollars: { lang: 'en', cents: 'cents', join: 'and' },
	euros: { lang: 'en', cents: 'cents', join: 'and' },
	pounds: { lang: 'en', cents: 'pence', join: 'and' }
};

const PATTERN = new RegExp(
	[
		// A phone number: +40 721 234 567, 0721 234 567, 0721-234-567.
		String.raw`(?<phone>(?:\+\d{1,3}|\b0\d{2,4})(?:[ -]\d{2,4}){2,}\b)`,
		// ISO date: 2026-10-15.
		String.raw`(?<iso>\b\d{4}-\d{2}-\d{2}\b)`,
		// Day.month.year, day/month/year (month/day in English), and those without a year.
		String.raw`(?<date>\b\d{1,2}(?<sep>[./])\d{1,2}(?:\k<sep>(?:\d{4}|\d{2}))?(?![\d.,/]*\d))`,
		// A time: 14:30, 9:05.
		String.raw`(?<time>\b\d{1,2}:\d{2}(?!:?\d))`,
		// A number after #: an order, an issue.
		String.raw`#(?<code>\d+)\b`,
		// English ordinals: 1st, 22nd, 15th.
		String.raw`(?<ordinal>\b\d+)(?:st|nd|rd|th)\b`,
		// An amount of money: 247 lei, 1.250,50 de lei, 1,299.99 dollars.
		String.raw`(?<amount>\b\d[\d.,]*\d|\b\d)\s+(?<amountDe>de\s+)?(?<currency>lei|ron|euro|euros|dollars|pounds)\b`,
		// A range of whole numbers: 10-12.
		String.raw`(?<from>\b\d+)[-–](?<to>\d+\b)`,
		// A number, with thousands separators and decimals, maybe negative.
		String.raw`(?<minus>(?<![\p{L}\d])[-−])?(?<number>\b\d[\d.,]*\d|\b\d)`
	].join('|'),
	'giu'
);

/** The word after `end`, past a "de" already there. */
function nextWord(text: string, end: number): { word?: string; hasDe: boolean } {
	const match = /^\s+(de\s+)?([\p{L}]+)/u.exec(text.slice(end));
	return { word: match?.[2], hasDe: Boolean(match?.[1]) };
}

const previousWord = (text: string, start: number) =>
	/([\p{L}]+)\s*$/u.exec(text.slice(0, start))?.[1]?.toLowerCase();

/** A number as written in `lang`, with its separators: { whole, fraction } or undefined when it is not one. */
function parseNumber(
	raw: string,
	lang: SpelledLanguage
): { whole: string; fraction?: string; parts?: string[] } {
	const [thousands, decimal] = lang === 'ro' ? ['.', ','] : [',', '.'];
	const grouped = new RegExp(`^\\d{1,3}(?:\\${thousands}\\d{3})+(?:\\${decimal}\\d+)?$`);
	if (grouped.test(raw)) {
		const [whole, fraction] = raw.split(decimal);
		return { whole: whole.split(thousands).join(''), fraction };
	}
	if (/^\d+$/.test(raw)) return { whole: raw };
	if (new RegExp(`^\\d+\\${decimal}\\d+$`).test(raw)) {
		const [whole, fraction] = raw.split(decimal);
		return { whole, fraction };
	}
	// Anything else (versions, 1.2.3, the other language's separators): read in parts.
	return { whole: '', parts: raw.split(/([.,])/) };
}

/**
 * `text` with its numbers written out in `lang`, as they are said. Other
 * languages come back as they are.
 */
export function spellNumbers(text: string, lang: string): string {
	if (!spellsNumbers(lang)) return text;
	const int = (n: number, form: RoForm = 'count') =>
		lang === 'ro' ? roInteger(n, form) : enInteger(n);
	const point = lang === 'ro' ? 'virgulă' : 'point';
	const out = text.replace(PATTERN, (match, ...args) => {
		try {
			return spellMatch(match, args, lang);
		} catch {
			// What cannot be said in words keeps its digits: the voice still reads them.
			return match;
		}
	});
	function spellMatch(match: string, args: unknown[], lang: SpelledLanguage): string {
		const groups = args.at(-1) as Record<string, string | undefined>;
		const offset = args.at(-3) as number;
		const end = offset + match.length;

		if (groups.phone) {
			const plus = groups.phone.startsWith('+');
			const parts = groups.phone.replace(/^\+/, '').split(/[ -]/);
			const words = parts.map((g, i) => (plus && i === 0 ? int(Number(g)) : groupWords(g, lang)));
			return `${plus ? 'plus ' : ''}${words.join(', ')}`;
		}
		if (groups.iso) {
			const [y, m, d] = groups.iso.split('-').map(Number);
			return validDate(d, m) ? dateWords(d, m, y, lang) : match;
		}
		if (groups.date) {
			const sep = groups.date.includes('/') ? '/' : '.';
			const [a, b, y] = groups.date.split(sep);
			// English writes month/day with slashes.
			const [d, m] = lang === 'en' && sep === '/' ? [Number(b), Number(a)] : [Number(a), Number(b)];
			const cued =
				y !== undefined ||
				(sep === '/' && lang === 'en') ||
				DATE_CUES.has(previousWord(text, offset) ?? '');
			if (cued && validDate(d, m))
				return dateWords(d, m, y === undefined ? undefined : fullYear(y), lang);
			// Not a date: two numbers with a slash (24/7, 50/50), or a decimal or a version.
			if (sep === '/') {
				const [x, z] = groups.date.split('/').map((g) => groupWords(g, lang));
				return lang === 'ro' ? `${x} pe ${z}` : `${x} ${z}`;
			}
			return spellNumber(groups.date, lang, text, end, int, point);
		}
		if (groups.time) {
			const [h, min] = groups.time.split(':').map(Number);
			if (h > 24 || min > 59) return match;
			const amPm = /^\s*[ap]\.?m\b/i.test(text.slice(end));
			return timeWords(h, min, lang, amPm);
		}
		if (groups.code) return digitByDigit(groups.code, lang);
		if (groups.ordinal) {
			return lang === 'en' ? enOrdinal(Number(groups.ordinal)) : match;
		}
		if (groups.amount) {
			const money = MONEY[groups.currency!.toLowerCase()];
			const parsed = parseNumber(groups.amount, lang);
			if (parsed.parts || money.lang !== lang) {
				const words = spellNumber(groups.amount, lang, text, end, int, point);
				return `${words} ${groups.amountDe ?? ''}${groups.currency}`;
			}
			return moneyWords(parsed, groups.currency!, money, lang);
		}
		if (groups.from) {
			const between = ['între', 'between'].includes(previousWord(text, offset) ?? '');
			const to = between ? (lang === 'ro' ? 'și' : 'and') : lang === 'ro' ? 'până la' : 'to';
			return `${spellNumber(groups.from, lang, text, offset, int, point)} ${to} ${spellNumber(groups.to!, lang, text, end, int, point)}`;
		}
		const words = spellNumber(groups.number!, lang, text, end, int, point);
		return groups.minus ? `minus ${words}` : words;
	}
	const months =
		lang === 'en'
			? out.replace(
					/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?(?=\s+(?:the\s+)?[a-z]*(?:first|second|third|th)\b)/g,
					(m, a: string) => EN_MONTH_ABBREVIATIONS[a.toLowerCase()] ?? m
				)
			: out;
	return months
		.replace(/\s*%/g, lang === 'ro' ? ' la sută' : ' percent')
		.replace(/\s*°\s*C\b/g, lang === 'ro' ? ' grade Celsius' : ' degrees Celsius')
		.replace(/\s*°/g, lang === 'ro' ? ' grade' : ' degrees');
}

function spellNumber(
	raw: string,
	lang: SpelledLanguage,
	text: string,
	end: number,
	int: (n: number, form?: RoForm) => string,
	point: string
): string {
	const parsed = parseNumber(raw, lang);
	if (parsed.parts) {
		return parsed.parts
			.map((p) =>
				p === '.'
					? lang === 'ro'
						? 'punct'
						: 'point'
					: p === ','
						? lang === 'ro'
							? 'virgulă'
							: 'comma'
						: groupWords(p, lang)
			)
			.join(' ');
	}
	const { whole, fraction } = parsed;
	if (whole.length > 1 && whole.startsWith('0') && fraction === undefined)
		return digitByDigit(whole, lang);
	// Long runs of digits are codes, not amounts.
	if (whole.length >= 5 && fraction === undefined && raw === whole)
		return digitByDigit(whole, lang);
	const n = Number(whole);
	if (!Number.isSafeInteger(n)) return digitByDigit(whole, lang);
	const { word, hasDe } = nextWord(text, end);
	if (fraction === undefined && raw === whole) {
		// A day before its month: 1 mai is "întâi mai".
		if (lang === 'ro' && n === 1 && word && RO_MONTHS.includes(word.toLowerCase())) return 'întâi';
		if (
			lang === 'en' &&
			n >= 1100 &&
			n < 2100 &&
			EN_YEAR_CUES.has(previousWord(text, end - raw.length) ?? '')
		)
			return enYear(n);
		// A day after its month: October 2 is "October second".
		const month = previousWord(text, end - raw.length);
		if (lang === 'en' && n >= 1 && n <= 31 && EN_MONTHS.some((m) => m.toLowerCase() === month))
			return enOrdinal(n);
	}
	const fractionPart = fraction === undefined ? '' : ` ${point} ${fractionWords(fraction, lang)}`;
	if (lang === 'en') return `${enInteger(n)}${fractionPart}`;
	if (fraction !== undefined) return `${roInteger(n)}${fractionPart}`;
	const { form, de } = roNounForm(n, word, hasDe);
	return `${int(n, form)}${de && !hasDe ? ' de' : ''}`;
}

/** An amount with its currency, and its cents when it has two decimals. */
function moneyWords(
	{ whole, fraction }: { whole: string; fraction?: string },
	currency: string,
	money: { cents: string; join: string },
	lang: SpelledLanguage
): string {
	const n = Number(whole);
	const say = (count: number, noun: string) =>
		lang === 'ro'
			? roMoney(count, noun)
			: `${enInteger(count)} ${count === 1 ? enSingular(noun) : noun}`;
	const amount = say(n, currency);
	if (fraction === undefined) return amount;
	if (fraction.length !== 2)
		return `${int2(n, lang)} ${lang === 'ro' ? 'virgulă' : 'point'} ${fractionWords(fraction, lang)} ${currency}`;
	const cents = Number(fraction);
	if (!cents) return amount;
	return n ? `${amount} ${money.join} ${say(cents, money.cents)}` : say(cents, money.cents);
}

const int2 = (n: number, lang: SpelledLanguage) => (lang === 'ro' ? roInteger(n) : enInteger(n));

const enSingular = (noun: string) =>
	({ dollars: 'dollar', euros: 'euro', pounds: 'pound', cents: 'cent', pence: 'penny' })[noun] ??
	noun;

/** An amount in Romanian with its noun: "două sute patruzeci și șapte de lei", "un ban". */
function roMoney(n: number, noun: string): string {
	const word = noun.toLowerCase() === 'ron' ? 'lei' : noun;
	const singular: Record<string, string> = { bani: 'ban', lei: 'leu', cenți: 'cent' };
	if (n === 1) return `un ${singular[word] ?? word}`;
	const { form, de } = roNounForm(n, word);
	return `${roInteger(n, form)}${de ? ' de' : ''} ${word}`;
}
