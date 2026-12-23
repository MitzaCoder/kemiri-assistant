import { describe, expect, it } from 'vitest';
import { enInteger, enOrdinal, enYear, roInteger, spellNumbers } from './numbers';

describe('roInteger', () => {
	it('says Romanian numbers in their counting form', () => {
		expect(roInteger(0)).toBe('zero');
		expect(roInteger(1)).toBe('unu');
		expect(roInteger(12)).toBe('doisprezece');
		expect(roInteger(15)).toBe('cincisprezece');
		expect(roInteger(21)).toBe('douăzeci și unu');
		expect(roInteger(247)).toBe('două sute patruzeci și șapte');
		expect(roInteger(1250)).toBe('o mie două sute cincizeci');
		expect(roInteger(2026)).toBe('două mii douăzeci și șase');
		expect(roInteger(20_000)).toBe('douăzeci de mii');
		expect(roInteger(1_000_000)).toBe('un milion');
		expect(roInteger(2_500_000)).toBe('două milioane cinci sute de mii');
	});

	it('agrees with the noun it counts', () => {
		expect(roInteger(1, 'm')).toBe('un');
		expect(roInteger(1, 'f')).toBe('o');
		expect(roInteger(2, 'f')).toBe('două');
		expect(roInteger(12, 'f')).toBe('douăsprezece');
		expect(roInteger(22, 'f')).toBe('douăzeci și două');
		expect(roInteger(21, 'f')).toBe('douăzeci și una');
		expect(roInteger(2, 'hour')).toBe('două');
		expect(roInteger(1, 'hour')).toBe('unu');
	});
});

describe('English numbers', () => {
	it('says cardinals, ordinals and years', () => {
		expect(enInteger(1299)).toBe('one thousand two hundred ninety-nine');
		expect(enOrdinal(1)).toBe('first');
		expect(enOrdinal(12)).toBe('twelfth');
		expect(enOrdinal(21)).toBe('twenty-first');
		expect(enOrdinal(40)).toBe('fortieth');
		expect(enYear(2026)).toBe('twenty twenty-six');
		expect(enYear(2005)).toBe('two thousand five');
		expect(enYear(1999)).toBe('nineteen ninety-nine');
		expect(enYear(1900)).toBe('nineteen hundred');
	});
});

describe('spellNumbers in Romanian', () => {
	const ro = (text: string) => spellNumbers(text, 'ro');

	it('says amounts of money with their "de" and their bani', () => {
		expect(ro('Factura e 247 lei.')).toBe('Factura e două sute patruzeci și șapte de lei.');
		expect(ro('Plata minimă e 1.250,50 lei.')).toBe(
			'Plata minimă e o mie două sute cincizeci de lei și cincizeci de bani.'
		);
		expect(ro('Costă 99,90 de lei.')).toBe('Costă nouăzeci și nouă de lei și nouăzeci de bani.');
		expect(ro('Ai 1 leu.')).toBe('Ai un leu.');
		expect(ro('Ai plătit 0,99 euro.')).toBe('Ai plătit nouăzeci și nouă de cenți.');
		expect(ro('101 lei, 1000 de lei, 2000 lei')).toBe(
			'o sută unu lei, o mie de lei, două mii de lei'
		);
	});

	it('says dates, the day first', () => {
		expect(ro('scadentă pe 15.10.2026')).toBe(
			'scadentă pe cincisprezece octombrie două mii douăzeci și șase'
		);
		expect(ro('pe 15.09, iar')).toBe('pe cincisprezece septembrie, iar');
		expect(ro('1 mai și 2 iunie')).toBe('întâi mai și doi iunie');
		expect(ro('din 2026-10-02')).toBe('din doi octombrie două mii douăzeci și șase');
	});

	it('does not take a version or a decimal for a date', () => {
		expect(ro('Versiunea 3.14 a ieșit.')).toBe('Versiunea trei punct paisprezece a ieșit.');
		expect(ro('1,5 kilograme')).toBe('unu virgulă cinci kilograme');
	});

	it('says times', () => {
		expect(ro('la 07:45')).toBe('la șapte și patruzeci și cinci');
		expect(ro('la 14:00')).toBe('la paisprezece');
		expect(ro('la 23:05')).toBe('la douăzeci și trei și cinci');
		expect(ro('la 2:30')).toBe('la două și treizeci');
	});

	it('agrees with the noun a number counts', () => {
		expect(ro('Ai 3 mesaje și 12 notificări, plus 1 apel.')).toBe(
			'Ai trei mesaje și douăsprezece notificări, plus un apel.'
		);
		expect(ro('2 sarcini, 2 ani, 1 oră')).toBe('două sarcini, doi ani, o oră');
		expect(ro('21 de zile')).toBe('douăzeci și una de zile');
		expect(ro('166 kilometri')).toBe('o sută șaizeci și șase de kilometri');
	});

	it('adds no "de" before a word that may not be a noun', () => {
		expect(ro('Trenul IR 1581 pleacă la 07:45.')).toBe(
			'Trenul IR o mie cinci sute optzeci și unu pleacă la șapte și patruzeci și cinci.'
		);
		expect(ro('linia 6, poarta 14 și')).toBe('linia șase, poarta paisprezece și');
	});

	it('reads phone numbers in groups and codes digit by digit', () => {
		expect(ro('Sună la +40 721 234 567.')).toBe(
			'Sună la plus patruzeci, șapte sute douăzeci și unu, două sute treizeci și patru, cinci sute șaizeci și șapte.'
		);
		expect(ro('sau la 0721 234 567')).toBe(
			'sau la zero șapte doi unu, două sute treizeci și patru, cinci sute șaizeci și șapte'
		);
		expect(ro('Codul este 482913.')).toBe('Codul este patru opt doi nouă unu trei.');
		expect(ro('Comanda #48213')).toBe('Comanda patru opt doi unu trei');
		expect(ro('camera 007')).toBe('camera zero zero șapte');
	});

	it('says ranges, percentages and degrees', () => {
		expect(ro('între 10-12 grade')).toBe('între zece și douăsprezece grade');
		expect(ro('10-12 grade')).toBe('zece până la douăsprezece grade');
		expect(ro('18°C, 20% șanse')).toBe('optsprezece grade Celsius, douăzeci la sută șanse');
		expect(ro('-5 grade')).toBe('minus cinci grade');
	});
});

describe('spellNumbers in English', () => {
	const en = (text: string) => spellNumbers(text, 'en');

	it('says amounts of money with their cents', () => {
		expect(en('Bill: 1,299.99 dollars.')).toBe(
			'Bill: one thousand two hundred ninety-nine dollars and ninety-nine cents.'
		);
		expect(en('1 dollar or 0.5 pounds')).toBe('one dollar or zero point five pounds');
	});

	it('says dates month first, and ordinals', () => {
		expect(en('due 03/11')).toBe('due March eleventh');
		expect(en('until Nov 30th')).toBe('until November thirtieth');
		expect(en('on 2026-10-02')).toBe('on October second, twenty twenty-six');
		expect(en('the 1st, 2nd, 3rd and 21st')).toBe('the first, second, third and twenty-first');
		expect(en('on Thursday, October 2 at 2:30 PM')).toBe(
			'on Thursday, October second at two thirty PM'
		);
		expect(en('May 2026')).toBe('May two thousand twenty-six');
	});

	it('says times', () => {
		expect(en('before 9:15 AM')).toBe('before nine fifteen AM');
		expect(en('at 9:05')).toBe('at nine oh five');
		expect(en('at 9:00')).toBe("at nine o'clock");
		expect(en('at 14:00')).toBe('at fourteen hundred');
	});

	it('says years after the words that bring them', () => {
		expect(en('shipped in 1999')).toBe('shipped in nineteen ninety-nine');
		expect(en('2026 steps')).toBe('two thousand twenty-six steps');
	});

	it('says thousands and decimals by English separators', () => {
		expect(en('1,000,000 people')).toBe('one million people');
		expect(en('Version 3.14')).toBe('Version three point fourteen');
		expect(en('21% off')).toBe('twenty-one percent off');
	});
});

describe('spellNumbers on what is not a number it knows', () => {
	it('reads two numbers with a slash', () => {
		expect(spellNumbers('deschis 24/7', 'ro')).toBe('deschis douăzeci și patru pe șapte');
		expect(spellNumbers('open 24/7', 'en')).toBe('open twenty-four seven');
	});

	it('never throws, keeping the digits of what it cannot say', () => {
		for (const lang of ['ro', 'en'])
			for (const text of [
				'9007199254740993 lei',
				'99999999999999999999',
				'1.2.3.4.5',
				'0/0',
				'31/31/31',
				'-',
				'1e9'
			])
				expect(() => spellNumbers(text, lang)).not.toThrow();
	});
});

describe('spellNumbers in other languages', () => {
	it('leaves the digits', () => {
		expect(spellNumbers('Il coûte 247 euros le 15.10.2026.', 'fr')).toBe(
			'Il coûte 247 euros le 15.10.2026.'
		);
	});
});
