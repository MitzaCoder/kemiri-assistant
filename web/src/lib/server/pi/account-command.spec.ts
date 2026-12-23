import { it, expect } from 'vitest';
import { accountCommand } from './account-command';
const train = '../skills/interregional/scripts/irc';
const search = '../skills/internet-search/scripts/search';
const parse = (s: string) => accountCommand(s, '/box/workspace', '/box/skills');
it.each([
	`IRC_API_BASE=http://localhost ${train} orders`,
	`${train} --from x cart order`,
	`${train} cart --from x pay`,
	`${train} seats --rules=/etc/passwd`,
	`${train} cart pay --confirm x`,
	`IRC_ALLOW_PAYMENT=1 ${train} cart pay --open`,
	`${search} foo | cat`,
	`${search} --raw q`,
	`${search} $(id)`,
	`${search} q\n${train} cart order`,
	'../skills/custom/scripts/search x',
	'../skills/interregional/scripts/search x'
])('does not authorize %s', (s) => expect(parse(s)).toBeUndefined());
it('binds destinations and side effects to the verb, not the arguments', () => {
	expect(parse(`${search} "irc cart pay"`)).toMatchObject({ id: 'internet-search', pay: false });
	expect(parse(`${train} orders --from today`)).toMatchObject({
		id: 'interregional',
		changesOrder: false
	});
	expect(parse(`${train} cart release`)).toMatchObject({ changesOrder: true });
	expect(parse(`IRC_ALLOW_PAYMENT=1 ${train} cart pay --confirm t`)).toMatchObject({
		changesOrder: true,
		pay: true
	});
});
