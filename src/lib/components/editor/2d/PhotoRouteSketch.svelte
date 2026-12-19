<svelte:options namespace="svg" />

<script lang="ts">
	type Point = [number, number];
	type SketchEvent = PointerEvent & { currentTarget: SVGRectElement };
	let {
		width,
		height,
		finish
	}: {
		width: number;
		height: number;
		finish: (_stroke: Point[], _tolerance: number) => void;
	} = $props();

	let stroke = $state<Point[]>([]);
	let pointer: number | null = null;
	let unit = 1;

	function begin(event: SketchEvent) {
		if (!event.isPrimary || event.button !== 0 || pointer !== null) return;
		const matrix = event.currentTarget.getScreenCTM();
		if (!matrix) return;
		unit = 1 / Math.hypot(matrix.a, matrix.b);
		event.currentTarget.setPointerCapture(event.pointerId);
		pointer = event.pointerId;
		sample(event);
	}

	function sample(event: SketchEvent) {
		if (event.pointerId !== pointer) return;
		const matrix = event.currentTarget.getScreenCTM();
		if (!matrix) return;
		const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
		const last = stroke.at(-1);
		if (!last || Math.hypot(x - last[0], y - last[1]) >= 2 * unit) stroke.push([x, y]);
	}

	function cancel(event: PointerEvent) {
		if (pointer !== event.pointerId) return;
		stroke = [];
		pointer = null;
	}

	function release(event: SketchEvent) {
		if (event.pointerId !== pointer) return;
		sample(event);
		if (stroke.length >= 2) finish($state.snapshot(stroke), 24 * unit);
		cancel(event);
	}
</script>

{#if stroke.length > 1}
	<polyline
		data-testid="photo-route-stroke"
		points={stroke.join(' ')}
		fill="none"
		stroke="#0075de"
		stroke-width="4"
		stroke-linecap="round"
		vector-effect="non-scaling-stroke"
	/>
{/if}
<rect
	role="presentation"
	data-testid="photo-route-target"
	fill="transparent"
	class="pointer-events-auto cursor-crosshair touch-none"
	{width}
	{height}
	onpointerdown={begin}
	onpointermove={sample}
	onpointerup={release}
	onpointercancel={cancel}
	onlostpointercapture={cancel}
/>
