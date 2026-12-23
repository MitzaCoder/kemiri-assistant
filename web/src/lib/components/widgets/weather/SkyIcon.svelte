<script lang="ts">
	import type { Sky } from './weather';

	let {
		sky,
		day = true,
		size = 48,
		animated = true,
		label
	}: {
		sky: Sky | undefined;
		day?: boolean;
		size?: number;
		animated?: boolean;
		label?: string;
	} = $props();

	const uid = $props.id();
	const id = (name: string) => `${uid}-${name}`;

	const s = $derived(sky ?? '');
	const wet = $derived(['drizzle', 'rain', 'showers', 'sleet', 'snow', 'storm'].includes(s));
	/** The sun or moon shows alone, peeks from behind a cloud, or is hidden. */
	const orb = $derived(
		s === 'clear' ? 'full' : s === 'partly' || s === 'showers' ? 'peek' : 'none'
	);
	const dark = $derived(['rain', 'storm', 'overcast', 'sleet'].includes(s));
	const cloud = $derived(s !== 'clear');
	/** The main cloud moves up to make room for precipitation, and right when the sun peeks. */
	const cloudShift = $derived(
		wet
			? orb === 'peek'
				? 'translate(5 -5)'
				: 'translate(0 -8)'
			: orb === 'peek'
				? 'translate(5 4)'
				: 'translate(0 0)'
	);

	const drops = [
		{ x: 22, d: 0 },
		{ x: 30, d: 0.35 },
		{ x: 38, d: 0.7 },
		{ x: 46, d: 0.2 }
	];
	const flakes = [
		{ x: 20, y: 44, d: 0 },
		{ x: 29, y: 50, d: 0.8 },
		{ x: 38, y: 44, d: 1.5 },
		{ x: 46, y: 51, d: 0.4 },
		{ x: 33, y: 57, d: 1.1 }
	];
	const rays = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);
</script>

<svg
	class="sky-icon"
	class:animated
	width={size}
	height={size}
	viewBox="0 0 64 64"
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
>
	<defs>
		<radialGradient id={id('sun')} cx="40%" cy="38%" r="65%">
			<stop offset="0%" stop-color="#fff8c2" />
			<stop offset="45%" stop-color="#fcd34d" />
			<stop offset="100%" stop-color="#f59e0b" />
		</radialGradient>
		<radialGradient id={id('glow')}>
			<stop offset="0%" stop-color="#fde68a" stop-opacity="0.55" />
			<stop offset="100%" stop-color="#fde68a" stop-opacity="0" />
		</radialGradient>
		<linearGradient id={id('moon')} x1="0" y1="0" x2="1" y2="1">
			<stop offset="0%" stop-color="#f8fafc" />
			<stop offset="100%" stop-color="#c7d2fe" />
		</linearGradient>
		<linearGradient id={id('cloud')} x1="0" y1="14" x2="0" y2="48" gradientUnits="userSpaceOnUse">
			<stop offset="0%" stop-color="#ffffff" />
			<stop offset="100%" stop-color="#d6e0ee" />
		</linearGradient>
		<linearGradient id={id('dark')} x1="0" y1="14" x2="0" y2="48" gradientUnits="userSpaceOnUse">
			<stop offset="0%" stop-color={s === 'storm' ? '#a5b0c2' : '#dfe6ef'} />
			<stop offset="100%" stop-color={s === 'storm' ? '#5d687c' : '#8e9bb0'} />
		</linearGradient>
		<linearGradient id={id('back')} x1="0" y1="14" x2="0" y2="48" gradientUnits="userSpaceOnUse">
			<stop offset="0%" stop-color="#c3cedd" />
			<stop offset="100%" stop-color="#8f9db3" />
		</linearGradient>
		<mask id={id('crescent')}>
			<rect width="64" height="64" fill="white" />
			<circle cx="41" cy="20" r="11.5" fill="black" />
		</mask>
	</defs>

	{#snippet cloudShape(fill: string)}
		<circle cx="20" cy="38" r="8" {fill} />
		<circle cx="31" cy="31" r="11" {fill} />
		<circle cx="43" cy="37.5" r="8.5" {fill} />
		<rect x="20" y="36" width="23" height="10" {fill} />
	{/snippet}

	{#snippet sun(cx: number, cy: number, r: number)}
		<circle class="pulse" {cx} {cy} r={r * 2} fill="url(#{id('glow')})" />
		<g class="rays" style:transform-origin="{cx}px {cy}px">
			{#each rays as a (a)}
				<line
					x1={cx + Math.cos(a) * (r + 4)}
					y1={cy + Math.sin(a) * (r + 4)}
					x2={cx + Math.cos(a) * (r + 8.5)}
					y2={cy + Math.sin(a) * (r + 8.5)}
					stroke="#fbbf24"
					stroke-width="2.6"
					stroke-linecap="round"
				/>
			{/each}
		</g>
		<circle {cx} {cy} {r} fill="url(#{id('sun')})" />
	{/snippet}

	{#snippet moon(cx: number, cy: number, scale: number)}
		<g transform="translate({cx - 32 * scale} {cy - 28 * scale}) scale({scale})">
			<circle cx="32" cy="28" r="13" fill="url(#{id('moon')})" mask="url(#{id('crescent')})" />
			<g class="stars">
				<path d="M50 38l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1z" fill="#e0e7ff" />
				<path
					d="M14 14l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z"
					fill="#e0e7ff"
					style:animation-delay="1.2s"
				/>
				<circle cx="52" cy="14" r="1" fill="#e0e7ff" style:animation-delay="0.6s" />
			</g>
		</g>
	{/snippet}

	{#if orb === 'full'}
		{#if day}
			{@render sun(32, 32, 11)}
		{:else}
			{@render moon(32, 32, 1.05)}
		{/if}
	{:else if orb === 'peek'}
		{#if day}
			{@render sun(wet ? 22 : 23, wet ? 17 : 22, 8.5)}
		{:else}
			{@render moon(wet ? 22 : 23, wet ? 17 : 21, 0.72)}
		{/if}
	{/if}

	{#if cloud}
		{#if s === 'cloudy' || s === 'overcast'}
			<!-- A CSS transform replaces the transform attribute, so they sit on separate groups. -->
			<g transform="translate(-7 -7) scale(0.8) translate(8 8)" opacity="0.95">
				<g class="drift slow">
					{@render cloudShape(`url(#${id('back')})`)}
				</g>
			</g>
		{/if}
		<g transform={cloudShift}>
			<g class="drift">
				{@render cloudShape(`url(#${id(dark ? 'dark' : 'cloud')})`)}
			</g>
		</g>
	{/if}

	{#if s === 'rain' || s === 'showers' || s === 'storm'}
		{#each s === 'storm' ? drops.filter((_, i) => i % 3 === 0) : s === 'showers' ? drops.slice(1) : drops as drop (drop.x)}
			<line
				class="drop"
				x1={drop.x}
				y1="44"
				x2={drop.x - 2}
				y2="50"
				stroke="#60a5fa"
				stroke-width="2.4"
				stroke-linecap="round"
				style:animation-delay="{drop.d}s"
			/>
		{/each}
	{:else if s === 'drizzle'}
		{#each drops as drop (drop.x)}
			<circle
				class="drop"
				cx={drop.x}
				cy="46"
				r="1.5"
				fill="#93c5fd"
				style:animation-delay="{drop.d * 1.4}s"
			/>
		{/each}
	{:else if s === 'snow' || s === 'sleet'}
		{#each s === 'sleet' ? flakes.slice(0, 2) : flakes as f (f.x)}
			<g class="flake" style:animation-delay="{f.d}s">
				<circle cx={f.x} cy={f.y - 4} r="2" fill="#ffffff" stroke="#bfdbfe" stroke-width="0.8" />
			</g>
		{/each}
		{#if s === 'sleet'}
			{#each drops.slice(2) as drop (drop.x)}
				<line
					class="drop"
					x1={drop.x}
					y1="44"
					x2={drop.x - 2}
					y2="50"
					stroke="#60a5fa"
					stroke-width="2.4"
					stroke-linecap="round"
					style:animation-delay="{drop.d}s"
				/>
			{/each}
		{/if}
	{/if}

	{#if s === 'storm'}
		<path
			class="bolt"
			d="M34 38 L26 50 H32 L29 60 L40 46 H34 L37 38 Z"
			fill="#facc15"
			stroke="#f59e0b"
			stroke-width="1"
			stroke-linejoin="round"
		/>
	{/if}

	{#if s === 'fog'}
		{#each [48, 54, 60] as y, i (y)}
			<line
				class="fog"
				x1={12 + i * 3}
				y1={y}
				x2={52 - (i % 2) * 6}
				y2={y}
				stroke="#e2e8f0"
				stroke-width="3"
				stroke-linecap="round"
				opacity={0.9 - i * 0.2}
				style:animation-delay="{i * 0.7}s"
			/>
		{/each}
	{/if}

	{#if s === ''}
		<!-- Unknown sky: a thermometer. -->
		<rect
			x="28"
			y="12"
			width="8"
			height="30"
			rx="4"
			fill="none"
			stroke="currentColor"
			stroke-width="2.5"
			opacity="0.8"
		/>
		<circle cx="32" cy="46" r="7" fill="#f87171" />
		<rect x="30.5" y="26" width="3" height="16" rx="1.5" fill="#f87171" />
	{/if}
</svg>

<style>
	.sky-icon {
		display: block;
		flex-shrink: 0;
		overflow: visible;
	}
	.sky-icon :global(*) {
		transform-box: view-box;
	}
	.animated .rays {
		animation: spin 24s linear infinite;
	}
	.animated .pulse {
		transform-box: fill-box;
		transform-origin: center;
		animation: pulse 4s ease-in-out infinite;
	}
	.animated .drift {
		animation: drift 6s ease-in-out infinite alternate;
	}
	.animated .drift.slow {
		animation-duration: 9s;
		animation-direction: alternate-reverse;
	}
	.animated .drop {
		animation: fall 1.1s linear infinite;
	}
	.animated .flake {
		animation: snow 2.8s linear infinite;
	}
	.animated .bolt {
		animation: flash 3.6s ease-out infinite;
	}
	.animated .fog {
		animation: fog 5s ease-in-out infinite alternate;
	}
	.animated .stars > :global(*) {
		animation: twinkle 3s ease-in-out infinite;
	}
	.drop,
	.flake {
		opacity: 0.95;
	}

	@keyframes spin {
		to {
			transform: rotate(1turn);
		}
	}
	@keyframes pulse {
		50% {
			transform: scale(1.12);
			opacity: 0.75;
		}
	}
	@keyframes drift {
		from {
			transform: translateX(-1.6px);
		}
		to {
			transform: translateX(1.6px);
		}
	}
	@keyframes fall {
		0% {
			transform: translate(1px, -5px);
			opacity: 0;
		}
		25% {
			opacity: 1;
		}
		100% {
			transform: translate(-2px, 10px);
			opacity: 0;
		}
	}
	@keyframes snow {
		0% {
			transform: translate(0, -4px);
			opacity: 0;
		}
		20% {
			opacity: 1;
		}
		50% {
			transform: translate(2px, 3px);
		}
		100% {
			transform: translate(-1px, 10px);
			opacity: 0;
		}
	}
	@keyframes flash {
		0%,
		62%,
		100% {
			opacity: 1;
		}
		66% {
			opacity: 0.25;
		}
		70% {
			opacity: 1;
		}
		74% {
			opacity: 0.35;
		}
	}
	@keyframes fog {
		from {
			transform: translateX(-2.5px);
		}
		to {
			transform: translateX(2.5px);
		}
	}
	@keyframes twinkle {
		50% {
			opacity: 0.3;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.sky-icon :global(*) {
			animation: none !important;
		}
	}
</style>
