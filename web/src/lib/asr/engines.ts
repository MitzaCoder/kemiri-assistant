/**
 * The 25 European languages NVIDIA's Canary 1B v2 and Parakeet TDT 0.6B v3
 * know, by the English names Qwen3-ASR uses.
 */
const NEMO_LANGUAGES: Record<string, string> = {
	Bulgarian: 'bg',
	Croatian: 'hr',
	Czech: 'cs',
	Danish: 'da',
	Dutch: 'nl',
	English: 'en',
	Estonian: 'et',
	Finnish: 'fi',
	French: 'fr',
	German: 'de',
	Greek: 'el',
	Hungarian: 'hu',
	Italian: 'it',
	Latvian: 'lv',
	Lithuanian: 'lt',
	Maltese: 'mt',
	Polish: 'pl',
	Portuguese: 'pt',
	Romanian: 'ro',
	Slovak: 'sk',
	Slovenian: 'sl',
	Spanish: 'es',
	Swedish: 'sv',
	Russian: 'ru',
	Ukrainian: 'uk'
};

/**
 * The 14 languages Cohere Transcribe knows. It has no Romanian and no
 * language detection, so it is always told which one to expect.
 */
const COHERE_LANGUAGES: Record<string, string> = {
	English: 'en',
	French: 'fr',
	German: 'de',
	Italian: 'it',
	Spanish: 'es',
	Portuguese: 'pt',
	Greek: 'el',
	Dutch: 'nl',
	Polish: 'pl',
	Chinese: 'zh',
	Japanese: 'ja',
	Korean: 'ko',
	Vietnamese: 'vi',
	Arabic: 'ar'
};

/**
 * How many seconds of audio one request to an engine carries. Long audio is
 * cut at the quietest frame near the limit (`splitChunks`). Qwen3-ASR runs
 * with ctx 4096 (~13 tokens per second of audio plus the transcript), and
 * Canary and Cohere stay flat in VRAM; Parakeet's VRAM grows with the audio
 * (+3.2 GiB for 175 s, measured 2026-10-04), so it gets shorter chunks.
 */
const CHUNK_SECONDS = 120;
const PARAKEET_CHUNK_SECONDS = 60;

/**
 * Speech-to-text models the composer can dictate with, all served by
 * llama-swap. Measured on the 883 FLEURS Romanian test clips (2026-09-24):
 * Canary 7.1% WER, Parakeet 13.1%, Qwen3-ASR 20.3%.
 */
export const ENGINES = [
	{
		id: 'canary',
		/** llama-swap model id. */
		model: 'canary-1b-v2',
		label: 'Canary 1B v2',
		/** CrispASR's OpenAI-style multipart endpoint. */
		protocol: 'transcriptions',
		/** ISO codes the engine transcribes, by English name. */
		languages: NEMO_LANGUAGES,
		chunkSeconds: CHUNK_SECONDS,
		/**
		 * How the language is chosen when the request names none:
		 * - `server`: CrispASR detects it (ECAPA) and says which; Canary then
		 *   decodes in it, and translates speech in any other language into it.
		 * - `model`: the decoder follows the speech by itself; nothing is sent.
		 * - `none`: the first expected language the engine supports.
		 */
		detect: 'server'
	},
	{
		id: 'parakeet',
		model: 'parakeet-tdt-0.6b-v3',
		label: 'Parakeet TDT 0.6B v3',
		protocol: 'transcriptions',
		languages: NEMO_LANGUAGES,
		detect: 'model',
		/** Its VRAM grows with the audio, so it is fed bounded chunks. */
		chunkSeconds: PARAKEET_CHUNK_SECONDS
	},
	{
		id: 'qwen3-asr',
		model: 'qwen3-asr-1.7b',
		label: 'Qwen3-ASR 1.7B',
		/** llama-server chat completions with `input_audio`. */
		protocol: 'chat',
		chunkSeconds: CHUNK_SECONDS
	},
	{
		id: 'cohere-transcribe',
		model: 'cohere-transcribe',
		label: 'Cohere Transcribe',
		protocol: 'transcriptions',
		languages: COHERE_LANGUAGES,
		detect: 'none',
		chunkSeconds: CHUNK_SECONDS
	}
] as const;

export type Engine = (typeof ENGINES)[number];
export type EngineId = Engine['id'];
/** An engine behind CrispASR's `/audio/transcriptions`. */
export type CrispEngine = Extract<Engine, { protocol: 'transcriptions' }>;

export const DEFAULT_ENGINE: EngineId = 'canary';

export function findEngine(id: string | null | undefined) {
	return ENGINES.find((e) => e.id === id);
}
