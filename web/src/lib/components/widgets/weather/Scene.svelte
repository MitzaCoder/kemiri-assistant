<script lang="ts">
	import type { Sky } from './weather';

	/** Ambient particles behind a weather card: stars, rain, snow, fog, a sun glow. */
	let { sky, day }: { sky: Sky; day: boolean } = $props();

	// Deterministic "random" layout, so the scene does not jump between renders.
	function rng(seed: number) {
		return () => {
			seed = (seed + 0x6d2b79f5) | 0;
			let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	}
	function particles(n: number, seed: number) {
		const r = rng(seed);
		return Array.from({ length: n }, () => ({ x: r(), y: r(), s: r(), d: r() }));
	}

	const rainy = $derived(['drizzle', 'rain', 'showers', 'storm', 'sleet'].includes(sky));
	const snowy = $derived(sky === 'snow' || sky === 'sleet');
	const starry = $derived(!day && (sky === 'clear' || sky === 'partly'));
	const cloudy = $derived(['partly', 'cloudy', 'overcast', 'showers'].includes(sky));
	const sunny = $derived(day && (sky === 'clear' || sky === 'partly'));

	const stars = particles(34, 7);
	const rain = particles(46, 11);
	const snow = particles(34, 23);
</script>

<div class="scene" aria-hidden="true">
	{#if sunny}
		<div class="sun-glow"></div>
	{/if}
	{#if starry}
		{#each stars as p, i (i)}
			<i
				class="star"
				style:left="{p.x * 100}%"
				style:top="{p.y * 62}%"
				style:--size="{1 + p.s * 1.6}px"
				style:animation-delay="{p.d * 4}s"
			></i>
		{/each}
	{/if}
	{#if cloudy}
		<div class="blob b1"></div>
		<div class="blob b2"></div>
	{/if}
	{#if sky === 'fog'}
		<div class="mist m1"></div>
		<div class="mist m2"></div>
		<div class="mist m3"></div>
	{/if}
	{#if rainy}
		{#each sky === 'drizzle' ? rain.slice(0, 22) : rain as p, i (i)}
			<i
				class="drop"
				class:fine={sky === 'drizzle'}
				style:left="{p.x * 104 - 2}%"
				style:--len="{10 + p.s * 12}px"
				style:animation-duration="{0.55 + p.s * 0.45}s"
				style:animation-delay="{-p.d * 2}s"
			></i>
		{/each}
	{/if}
	{#if snowy}
		{#each snow as p, i (i)}
			<i
				class="flake"
				style:left="{p.x * 100}%"
				style:--size="{2 + p.s * 3.5}px"
				style:animation-duration="{6 + p.s * 7}s"
				style:animation-delay="{-p.d * 12}s"
			></i>
		{/each}
	{/if}
	{#if sky === 'storm'}
		<div class="flash"></div>
	{/if}
</div>

<style>
	.scene {
		position: absolute;
		inset: 0;
		overflow: hidden;
		pointer-events: none;
	}
	i {
		position: absolute;
		display: block;
	}
	.sun-glow {
		position: absolute;
		top: -40%;
		right: -20%;
		width: 80%;
		aspect-ratio: 1;
		border-radius: 50%;
		background: radial-gradient(
			circle,
			rgb(255 236 179 / 0.55),
			rgb(255 214 120 / 0.12) 45%,
			transparent 70%
		);
		animation: glow 7s ease-in-out infinite alternate;
	}
	.star {
		width: var(--size);
		height: var(--size);
		border-radius: 50%;
		background: white;
		box-shadow: 0 0 4px rgb(255 255 255 / 0.8);
		animation: twinkle 3.5s ease-in-out infinite;
	}
	.blob {
		position: absolute;
		border-radius: 50%;
		background: rgb(255 255 255 / 0.13);
		filter: blur(22px);
		animation: float 18s ease-in-out infinite alternate;
	}
	.b1 {
		top: -12%;
		left: 8%;
		width: 55%;
		height: 38%;
	}
	.b2 {
		top: 4%;
		right: -10%;
		width: 45%;
		height: 30%;
		animation-duration: 24s;
		animation-direction: alternate-reverse;
	}
	.mist {
		position: absolute;
		left: -30%;
		width: 160%;
		height: 26%;
		border-radius: 50%;
		background: rgb(255 255 255 / 0.16);
		filter: blur(18px);
		animation: float 14s ease-in-out infinite alternate;
	}
	.m1 {
		top: 20%;
	}
	.m2 {
		top: 48%;
		animation-duration: 19s;
		animation-direction: alternate-reverse;
	}
	.m3 {
		top: 74%;
		animation-duration: 23s;
	}
	.drop {
		top: -30px;
		width: 1.5px;
		height: var(--len);
		border-radius: 1px;
		background: linear-gradient(to bottom, transparent, rgb(214 232 255 / 0.55));
		rotate: 4.4deg; /* along the fall direction below */
		animation: rain linear infinite;
	}
	.drop.fine {
		width: 1px;
		opacity: 0.6;
	}
	.flake {
		top: -10px;
		width: var(--size);
		height: var(--size);
		border-radius: 50%;
		background: rgb(255 255 255 / 0.85);
		filter: blur(0.4px);
		animation: snow linear infinite;
	}
	.flash {
		position: absolute;
		inset: 0;
		background: rgb(235 230 255 / 0.5);
		opacity: 0;
		animation: flash 7s ease-out infinite;
	}

	@keyframes glow {
		to {
			transform: scale(1.1);
			opacity: 0.8;
		}
	}
	@keyframes twinkle {
		50% {
			opacity: 0.25;
		}
	}
	@keyframes float {
		to {
			transform: translateX(12%);
		}
	}
	@keyframes rain {
		to {
			transform: translate(-40px, 520px);
		}
	}
	@keyframes snow {
		0% {
			transform: translate(0, 0);
		}
		50% {
			transform: translate(14px, 240px);
		}
		100% {
			transform: translate(-6px, 520px);
		}
	}
	@keyframes flash {
		0%,
		80%,
		100% {
			opacity: 0;
		}
		81% {
			opacity: 1;
		}
		83% {
			opacity: 0.1;
		}
		85% {
			opacity: 0.7;
		}
		90% {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.scene :global(*),
		.scene * {
			animation: none !important;
		}
		.drop,
		.flake {
			display: none;
		}
	}
</style>
