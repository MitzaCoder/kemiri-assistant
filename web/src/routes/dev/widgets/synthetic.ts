import type { WidgetData } from '#lib/widgets/protocol';

/** Made-up cards for states the live data rarely shows (sun, snow, storms, red alerts). */

const hour = (h: number) => `2026-07-14T${String(h % 24).padStart(2, '0')}:00`;
const hours = (from: number, temps: number[], sky: string, pops: number[] = []) =>
	temps.map((temp, i) => ({
		t: hour(from + i),
		temp,
		pop: pops[i] ?? 0,
		sky,
		day: (from + i) % 24 >= 6 && (from + i) % 24 < 21
	}));

const inHours = (h: number) => {
	const d = new Date(Date.now() + h * 3_600_000);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export const synthetic: WidgetData[] = [
	{
		type: 'weather.now',
		place: 'Constanța',
		source: 'open-meteo',
		elevation_m: 12,
		observed: hour(14),
		temp: 31.4,
		feels: 34,
		humidity: 48,
		wind_kmh: 17,
		gust_kmh: 31,
		wind_from_deg: 120,
		pressure_hpa: 1014,
		condition: 'Cer senin',
		sky: 'clear',
		is_day: true,
		today: { min: 22, max: 33, sunrise: '05:41', sunset: '20:52', uv_max: 8.6 },
		hourly: hours(
			14,
			[
				31, 32, 32, 31, 30, 28, 26, 25, 24, 24, 23, 23, 22, 22, 22, 23, 24, 26, 28, 29, 30, 31, 32,
				32
			],
			'clear'
		)
	},
	{
		type: 'weather.now',
		place: 'Predeal',
		station: 'PREDEAL',
		source: 'anm',
		elevation_m: 1090,
		observed: '2026-01-12T08:00',
		temp: -6.2,
		feels: -11,
		humidity: 91,
		wind_kmh: 12.6,
		wind_from_deg: 315,
		pressure_hpa: 889.4,
		pressure_trend: 'down',
		condition: 'Ninsoare',
		sky: 'snow',
		is_day: true,
		snow: '46 cm la ora 08',
		today: { min: -9, max: -3, sunrise: '07:58', sunset: '16:59' },
		hourly: hours(
			8,
			[-6, -6, -5, -4, -4, -3, -3, -4, -5, -6, -7, -7],
			'snow',
			[80, 85, 90, 70, 60, 55, 40, 30, 30, 20, 20, 10]
		)
	},
	{
		type: 'weather.now',
		place: 'Cluj-Napoca',
		source: 'open-meteo',
		elevation_m: 360,
		observed: hour(19),
		temp: 24.5,
		feels: 26,
		humidity: 72,
		wind_kmh: 28,
		gust_kmh: 64,
		wind_from_deg: 260,
		pressure_hpa: 1003,
		condition: 'Furtună cu grindină',
		sky: 'storm',
		is_day: true,
		today: { min: 16, max: 29, sunrise: '05:52', sunset: '21:05' },
		hourly: hours(19, [24, 22, 20, 19, 18, 18, 17, 17], 'storm', [90, 80, 60, 40, 30, 20, 10, 5])
	},
	{
		type: 'weather.alerts',
		general: [
			{
				level: 'orange',
				kind: 'Avertizare',
				color: 'Cod portocaliu',
				phenomena: 'instabilitate atmosferică accentuată, grindină, vijelii',
				zone: 'Maramureș, Satu Mare, Bistrița-Năsăud, Suceava',
				interval: '14 iulie, ora 12 – 14 iulie, ora 22',
				from: inHours(-3),
				until: inHours(5),
				body: [
					'Vor fi averse torențiale, frecvente descărcări electrice, intensificări ale vântului cu aspect de vijelie și grindină de dimensiuni mari.'
				]
			},
			{
				level: 'yellow',
				kind: 'Avertizare',
				color: 'Cod galben',
				phenomena: 'caniculă, disconfort termic ridicat',
				zone: 'Muntenia, Oltenia, Dobrogea',
				from: inHours(10),
				until: inHours(58)
			}
		],
		nowcasting: [
			{
				level: 'red',
				kind: 'Avertizare nowcasting',
				color: 'Cod roșu',
				phenomena: 'grindină mare, vânt cu viteze de peste 90 km/h',
				zone: 'Municipiul Cluj-Napoca și localitățile limitrofe',
				from: inHours(-0.3),
				until: inHours(0.7)
			}
		],
		meteoalarm: { yellow: 12, orange: 4, red: 1, entries: [] }
	},
	{
		type: 'weather.alerts',
		general: [],
		nowcasting: []
	},
	{
		type: 'weather.uv',
		place: 'Bâlea Lac',
		elevation_m: 2034,
		time: hour(13),
		is_day: true,
		uv: 9.4,
		uv_max: 10.2,
		uv_max_time: '13:00',
		hourly: [
			0, 0, 0, 0, 0, 0, 0.2, 0.9, 2, 3.6, 5.4, 7.3, 9, 10.2, 9.4, 8, 6, 3.9, 2, 0.8, 0.2, 0, 0, 0
		].map((uv, i) => ({ t: hour(i), uv }))
	},
	{
		type: 'weather.comfort',
		place: 'București',
		elevation_m: 83,
		time: hour(13),
		is_day: true,
		temp: 29.2,
		feels: 30.6,
		sun_feel: 38.9,
		sun_boost: 8.3,
		humidity: 41,
		wind_kmh: 9.4,
		radiation_global: 812,
		radiation_direct: 640,
		condition: 'În general senin',
		sky: 'partly'
	}
];
