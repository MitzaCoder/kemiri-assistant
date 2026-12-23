import type { WidgetData } from '#lib/widgets/protocol';

/** Made-up train cards: tickets in each stage and a delayed train on the move. */

const inMinutes = (n: number) => {
	const d = new Date(Date.now() + n * 60_000);
	const p = (v: number) => String(v).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const leg = {
	rank: 'IR',
	train: '16593',
	from: 'Bucuresti Nord Gr.A',
	to: 'Brasov',
	dep: '2026-09-25T08:00',
	arr: '2026-09-25T10:26',
	class: '2',
	seats: ['2/32', '2/33']
};
const passengers = [
	{ name: 'Ion Popescu', discount: 'intreg', seat: '2/32' },
	{ name: 'Ana Popescu', discount: 'copii', seat: '2/33' }
];
const ticket = {
	type: 'train.ticket' as const,
	from: leg.from,
	to: leg.to,
	date: '2026-09-25',
	legs: [leg],
	passengers
};

export const syntheticTrains: WidgetData[] = [
	{ ...ticket, stage: 'draft', status: 'ready to order', fare_total_lei: 102.75 },
	{
		...ticket,
		stage: 'held',
		status: 'ordered (unpaid)',
		order_id: 441901,
		fare_total_lei: 102.75,
		amount_lei: 115.75,
		hold_until: inMinutes(7.5)
	},
	{
		type: 'train.payment',
		order_id: 441901,
		from: leg.from,
		to: leg.to,
		date: '2026-09-25',
		legs: [leg],
		amount_lei: 115.75,
		hold_until: inMinutes(7.5),
		url: 'https://example.invalid/pay'
	},
	{
		...ticket,
		stage: 'paid',
		status: 'Paid',
		order_id: 441902,
		amount_lei: 115.75,
		passengers: passengers.map((p, i) => ({ ...p, serial: `IRC-A${48213 + i}` }))
	},
	{
		type: 'train.timetable',
		rank: 'IC',
		number: '538',
		operator: 'CFR Călători',
		date: '2026-09-24',
		origin: 'București Nord',
		destination: 'Constanța',
		live: {
			tracking: true,
			delay_min: 17,
			report_time: '9:41',
			between: ['Fetești', 'Cernavodă Pod']
		},
		stops: [
			{ station: 'București Nord', dep: '09:19', km: 0, platform: '6' },
			{ station: 'București Băneasa', arr: '09:27', dep: '09:28', km: 7, delay_min: 12 },
			{ station: 'Ciulnița', arr: '10:12', dep: '10:13', km: 99, delay_min: 15 },
			{ station: 'Fetești', arr: '10:40', dep: '10:42', km: 144, delay_min: 17 },
			{ station: 'Cernavodă Pod', arr: '10:55', dep: '10:56', km: 162, delay_min: 17 },
			{ station: 'Medgidia', arr: '11:07', dep: '11:08', km: 188, delay_min: 17 },
			{ station: 'Constanța', arr: '11:20', km: 225, platform: '3', delay_min: 17 }
		]
	}
];
