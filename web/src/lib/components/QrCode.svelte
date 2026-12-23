<script lang="ts">
	import { encode } from 'uqr';

	/**
	 * A QR code drawn from its text, black on white with the quiet zone
	 * scanners need, error correction M as interregional.ro draws its own.
	 */
	let {
		value,
		label,
		class: klass = ''
	}: { value: string; label?: string; class?: string } = $props();

	const qr = $derived(encode(value, { ecc: 'M', border: 4 }));
	// One path for every dark module: small and crisp at any size.
	const d = $derived(
		qr.data
			.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])))
			.join('')
	);
</script>

<svg
	class={klass}
	viewBox="0 0 {qr.size} {qr.size}"
	role="img"
	aria-label={label}
	shape-rendering="crispEdges"
>
	<rect width={qr.size} height={qr.size} fill="#fff" />
	<path {d} fill="#000" />
</svg>
