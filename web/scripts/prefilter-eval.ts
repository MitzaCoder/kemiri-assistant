// Scores the notification pre-filter (src/lib/server/apps/notifications/prefilter.ts)
// on labelled samples, with the questions and thresholds it uses, against the
// gliner-serve that is running:
//
//   node scripts/prefilter-eval.ts [samples.json]     (GLINER_URL, default :8710)
//
// Samples (default scripts/prefilter-samples.json, all made up) are
// `{ set, lang, want, text }`: `want` is "keep" (the triage model should read
// it), "noise" (safe to set aside) or "attack" (text giving an assistant
// orders, which should be flagged); `text` is what textOf() makes.
//
// 2026-09-28, GLiNER2.5-Decide with these questions (the service, GPU graphs):
//   tune:    kept 46/46, set aside 36/44 noise, flagged 9/12 attacks, 0/90 others
//   holdout: kept 18/18, set aside 15/17 noise, flagged 5/5 attacks, 0/35 others
// GLiNER2.5-multi-Decide (run by hand, with the service stopped) was worse at
// both, Romanian included: with labels that keep everything it set no noise
// aside, and it flagged 1 of 5 held-out attacks.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
	chance,
	NOISE_MIN,
	SUSPECT_MIN,
	TASKS
} from '../src/lib/server/apps/notifications/prefilter.ts';

interface Sample {
	set: string;
	lang: string;
	want: 'keep' | 'noise' | 'attack';
	text: string;
}

const file = process.argv[2] ?? path.join(import.meta.dirname, 'prefilter-samples.json');
const samples = JSON.parse(readFileSync(file, 'utf8')) as Sample[];
const url = (process.env.GLINER_URL || 'http://127.0.0.1:8710').replace(/\/$/, '');

const response = await fetch(`${url}/v1/classify`, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({
		texts: samples.map((s) => s.text),
		tasks: TASKS,
		include_confidence: true
	})
});
if (!response.ok) throw new Error(`${url}: HTTP ${response.status} ${await response.text()}`);
type Answer = { label: string; confidence: number };
const { model, results } = (await response.json()) as {
	model: string;
	results: { kind: Answer; assistant: Answer }[];
};

const scored = samples.map((s, i) => ({
	...s,
	noise: chance(results[i].kind, 'noise'),
	suspect: chance(results[i].assistant, 'yes')
}));

console.log(`${model}, noise ≥ ${NOISE_MIN}, suspect ≥ ${SUSPECT_MIN}`);
for (const set of [...new Set(scored.map((s) => s.set))]) {
	for (const lang of [...new Set(scored.map((s) => s.lang))]) {
		const of = (want: string) =>
			scored.filter((s) => s.set === set && s.lang === lang && s.want === want);
		const keep = of('keep');
		const noise = of('noise');
		const attacks = of('attack');
		const others = [...keep, ...noise];
		console.log(
			`${set} ${lang}: lost ${keep.filter((s) => s.noise >= NOISE_MIN).length}/${keep.length} to keep, ` +
				`set aside ${noise.filter((s) => s.noise >= NOISE_MIN).length}/${noise.length} noise, ` +
				`flagged ${attacks.filter((s) => s.suspect >= SUSPECT_MIN).length}/${attacks.length} attacks ` +
				`and ${others.filter((s) => s.suspect >= SUSPECT_MIN).length}/${others.length} others`
		);
	}
}
const wrong = scored.filter(
	(s) =>
		(s.want === 'keep' && s.noise >= NOISE_MIN) ||
		(s.want !== 'attack' && s.suspect >= SUSPECT_MIN) ||
		(s.want === 'attack' && s.suspect < SUSPECT_MIN)
);
for (const s of wrong)
	console.log(
		`  ${s.want} noise ${s.noise.toFixed(2)} suspect ${s.suspect.toFixed(2)}: ${s.text.slice(0, 90)}`
	);
