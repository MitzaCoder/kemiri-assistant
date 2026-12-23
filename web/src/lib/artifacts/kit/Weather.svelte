<script lang="ts">
	import { untrack } from 'svelte';
	import { connection, fetchLive } from '../runtime/index';
	import { weatherIcon, weatherLabel } from './format';

	interface Current {
		temperature_2m?: number;
		apparent_temperature?: number;
		weather_code?: number;
		wind_speed_10m?: number;
	}

	interface Daily {
		time?: string[];
		weather_code?: number[];
		temperature_2m_max?: number[];
		temperature_2m_min?: number[];
		precipitation_probability_max?: number[];
	}

	interface OpenMeteo {
		current?: Current;
		daily?: Daily;
	}

	interface Props {
		latitude: number;
		longitude: number;
		label?: string;
		/** Days of forecast, 1–16. */
		days?: number;
		/** Refresh every N minutes while the page is open. */
		everyMinutes?: number;
		class?: string;
	}

	let {
		latitude,
		longitude,
		label,
		days = 5,
		everyMinutes = 30,
		class: className = ''
	}: Props = $props();

	const initial = untrack(() => ({ latitude, longitude, days, everyMinutes }));
	// The host must be approved for the artifact (`connect: ["api.open-meteo.com"]`).
	const url = `https://api.open-meteo.com/v1/forecast?latitude=${initial.latitude}&longitude=${initial.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=${Math.min(16, Math.max(1, initial.days))}`;
	const weather = fetchLive<OpenMeteo>(`weather:${initial.latitude},${initial.longitude}`, url, {
		every: initial.everyMinutes * 60_000
	});

	const current = $derived(weather.value?.current);
	const daily = $derived(weather.value?.daily);
	const dayCount = $derived(daily?.time?.length ?? 0);

	function weekday(iso: string, index: number): string {
		if (index === 0) return 'Today';
		return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(
			new Date(`${iso}T12:00:00`)
		);
	}
</script>

<div class="kemiri-assistant-card flex flex-col gap-3 p-3.5 {className}">
	<div class="flex items-start gap-3">
		<div class="text-4xl leading-none">
			{#if current?.weather_code !== undefined}
				{weatherIcon(current.weather_code)}
			{:else}
				🌡️
			{/if}
		</div>
		<div class="min-w-0 flex-1">
			<div class="flex items-baseline gap-2">
				<span class="kemiri-assistant-num text-fg text-3xl leading-none font-light"
					>{current?.temperature_2m !== undefined
						? `${Math.round(current.temperature_2m)}°`
						: '—'}</span
				>
				<span class="text-muted text-sm">
					{#if current?.weather_code !== undefined}{weatherLabel(current.weather_code)}{/if}
				</span>
			</div>
			<p class="text-subtle mt-1 text-xs">
				{label ? `${label} · ` : ''}
				{#if current?.apparent_temperature !== undefined}
					feels {Math.round(current.apparent_temperature)}°
				{/if}
				{#if current?.wind_speed_10m !== undefined}
					· wind {Math.round(current.wind_speed_10m)} km/h
				{/if}
				{#if weather.cached}· stored{/if}
			</p>
		</div>
		<button
			type="button"
			class="text-subtle hover:bg-surface-2 hover:text-fg grid h-8 w-8 shrink-0 place-items-center rounded-lg disabled:opacity-40"
			aria-label="Refresh weather"
			disabled={weather.loading}
			onclick={() => weather.refresh()}
		>
			↻
		</button>
	</div>

	{#if dayCount}
		<ul class="kemiri-assistant-scroll-x">
			{#each daily?.time ?? [] as iso, index (iso)}
				<li
					class="border-line flex min-w-[3.75rem] flex-col items-center gap-0.5 rounded-xl border px-2 py-1.5"
				>
					<span class="text-muted text-[0.6875rem] font-medium">{weekday(iso, index)}</span>
					<span class="text-lg leading-none">{weatherIcon(daily?.weather_code?.[index] ?? 0)}</span>
					<span class="kemiri-assistant-num text-fg text-xs"
						>{Math.round(daily?.temperature_2m_max?.[index] ?? 0)}°</span
					>
					<span class="kemiri-assistant-num text-subtle text-[0.6875rem]"
						>{Math.round(daily?.temperature_2m_min?.[index] ?? 0)}°</span
					>
					{#if (daily?.precipitation_probability_max?.[index] ?? 0) > 10}
						<span class="kemiri-assistant-num text-[0.6875rem] text-accent-2"
							>{daily?.precipitation_probability_max?.[index]}%</span
						>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="text-subtle text-xs">
			{#if weather.loading}Loading the forecast…{:else if weather.error}{weather.error}{:else}No
				forecast.{/if}
		</p>
	{/if}
	{#if weather.error}
		<p class="text-warning text-xs">
			Showing the last known forecast. ({weather.error}){#if !connection.online}
				Offline.{/if}
		</p>
	{/if}
</div>
