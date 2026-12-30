<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { Map as MapLibreMap } from 'maplibre-gl';
	import {
		metersToLngLatDelta,
		projectAxisDragMeters,
		scaleArrowVector,
		type Point2,
		type Point3,
		type ProjectedGizmo
	} from './crag-3d-model-math.ts';

	type DragMode = 'x' | 'y' | 'z' | 'ry' | 'ground';

	type Props = {
		map: MapLibreMap | null;
		gizmo: ProjectedGizmo;
		coordinates: Point3 | null;
		rotation: Point3;
		onMove: (_lng: number, _lat: number, _altitude?: number) => void;
		onRotateYaw: (_initialRotation: Point3, _deltaRadians: number) => void;
	};

	let { map, gizmo, coordinates, rotation, onMove, onRotateYaw }: Props = $props();

	let activeDrag = $state<DragMode | null>(null);
	let dragStartX = 0;
	let dragStartY = 0;
	let dragStartAngle = 0;
	let startCoords: Point3 = [0, 0, 0];
	let startRotation: Point3 = [0, 0, 0];
	let startAxisVec: Point2 = [1, 0];
	let startGroundOffset: Point2 = [0, 0];

	const ARROW_LEN = 64;
	const RING_RADIUS = 46;

	let eastVec = $derived(scaleArrowVector(gizmo.east, ARROW_LEN));
	let northVec = $derived(scaleArrowVector(gizmo.north, ARROW_LEN));
	let upVec = $derived(scaleArrowVector(gizmo.up, ARROW_LEN));
	let hasEast = $derived(Math.hypot(gizmo.east[0], gizmo.east[1]) > 0.2);
	let hasNorth = $derived(Math.hypot(gizmo.north[0], gizmo.north[1]) > 0.2);
	let hasUp = $derived(Math.hypot(gizmo.up[0], gizmo.up[1]) > 0.2);

	function arrowHeadPoints(endX: number, endY: number, vx: number, vy: number): string {
		const len = Math.hypot(vx, vy);
		if (len < 1e-3) return '';
		const ux = vx / len;
		const uy = vy / len;
		const px = -uy;
		const py = ux;
		const tipX = endX + ux * 10;
		const tipY = endY + uy * 10;
		const base1X = endX - ux * 2 + px * 6;
		const base1Y = endY - uy * 2 + py * 6;
		const base2X = endX - ux * 2 - px * 6;
		const base2Y = endY - uy * 2 - py * 6;
		return `${tipX},${tipY} ${base1X},${base1Y} ${base2X},${base2Y}`;
	}

	function startDrag(event: PointerEvent, mode: DragMode) {
		if (!coordinates) return;
		event.preventDefault();
		event.stopPropagation();
		activeDrag = mode;
		dragStartX = event.clientX;
		dragStartY = event.clientY;
		startCoords = [...coordinates];
		startRotation = [...rotation];

		if (mode === 'x') startAxisVec = [...gizmo.east];
		else if (mode === 'z') startAxisVec = [...gizmo.north];
		else if (mode === 'y') startAxisVec = [...gizmo.up];
		else if (mode === 'ry') {
			const rect = map?.getContainer().getBoundingClientRect();
			const cx = (rect?.left || 0) + gizmo.origin[0];
			const cy = (rect?.top || 0) + gizmo.origin[1];
			dragStartAngle = Math.atan2(event.clientY - cy, event.clientX - cx);
		} else if (mode === 'ground' && map) {
			const rect = map.getContainer().getBoundingClientRect();
			const pointerLngLat = map.unproject([event.clientX - rect.left, event.clientY - rect.top]);
			startGroundOffset = [startCoords[0] - pointerLngLat.lng, startCoords[1] - pointerLngLat.lat];
		}

		window.addEventListener('pointermove', onDrag);
		window.addEventListener('pointerup', endDrag);
		window.addEventListener('pointercancel', endDrag);

		if (map) {
			map.dragPan.disable();
			map.dragRotate.disable();
			map.scrollZoom.disable();
		}
	}

	function onDrag(event: PointerEvent) {
		if (!activeDrag) return;
		const dx = event.clientX - dragStartX;
		const dy = event.clientY - dragStartY;

		if (activeDrag === 'ground' && map) {
			const rect = map.getContainer().getBoundingClientRect();
			const next = map.unproject([event.clientX - rect.left, event.clientY - rect.top]);
			onMove(next.lng + startGroundOffset[0], next.lat + startGroundOffset[1], startCoords[2]);
		} else if (activeDrag === 'x') {
			const meters = projectAxisDragMeters(dx, dy, startAxisVec);
			const [dLng] = metersToLngLatDelta(meters, 0, startCoords[1]);
			onMove(startCoords[0] + dLng, startCoords[1], startCoords[2]);
		} else if (activeDrag === 'z') {
			const meters = projectAxisDragMeters(dx, dy, startAxisVec);
			const [, dLat] = metersToLngLatDelta(0, meters, startCoords[1]);
			onMove(startCoords[0], startCoords[1] + dLat, startCoords[2]);
		} else if (activeDrag === 'y') {
			const meters = projectAxisDragMeters(dx, dy, startAxisVec);
			onMove(startCoords[0], startCoords[1], Math.round((startCoords[2] + meters) * 10) / 10);
		} else if (activeDrag === 'ry') {
			const rect = map?.getContainer().getBoundingClientRect();
			const cx = (rect?.left || 0) + gizmo.origin[0];
			const cy = (rect?.top || 0) + gizmo.origin[1];
			const angle = Math.atan2(event.clientY - cy, event.clientX - cx);
			// Screen Y points down, so clockwise screen drag is positive angle -> negative CCW yaw around +Y.
			onRotateYaw(startRotation, -(angle - dragStartAngle));
		}
	}

	function endDrag() {
		if (!activeDrag) return;
		activeDrag = null;
		window.removeEventListener('pointermove', onDrag);
		window.removeEventListener('pointerup', endDrag);
		window.removeEventListener('pointercancel', endDrag);
		if (map) {
			map.dragPan.enable();
			map.dragRotate.enable();
			map.scrollZoom.enable();
		}
	}

	onDestroy(() => {
		endDrag();
	});
</script>

{#if gizmo.visible && coordinates}
	<svg
		class="pointer-events-none fixed inset-0 z-30 h-full w-full overflow-visible select-none"
		aria-hidden="true"
	>
		<g transform={`translate(${gizmo.origin[0]}, ${gizmo.origin[1]})`}>
			<!-- Yaw Rotation Ring -->
			<circle
				role="presentation"
				cx="0"
				cy="0"
				r={RING_RADIUS}
				fill="none"
				stroke="transparent"
				stroke-width="16"
				class="pointer-events-auto cursor-grab active:cursor-grabbing"
				onpointerdown={(e) => startDrag(e, 'ry')}
			/>
			<circle
				cx="0"
				cy="0"
				r={RING_RADIUS}
				fill="none"
				stroke={activeDrag === 'ry' ? '#0075de' : 'rgba(0, 117, 222, 0.55)'}
				stroke-width={activeDrag === 'ry' ? 3 : 2}
				stroke-dasharray="6 4"
			/>

			<!-- X Axis (East - Red) -->
			{#if hasEast}
				<g
					role="presentation"
					class="pointer-events-auto cursor-ew-resize"
					onpointerdown={(e) => startDrag(e, 'x')}
				>
					<line
						x1="0"
						y1="0"
						x2={eastVec[0]}
						y2={eastVec[1]}
						stroke="transparent"
						stroke-width="18"
					/>
					<line
						x1="0"
						y1="0"
						x2={eastVec[0]}
						y2={eastVec[1]}
						stroke={activeDrag === 'x' ? '#dc2626' : '#ef4444'}
						stroke-width={activeDrag === 'x' ? 4 : 3}
						stroke-linecap="round"
					/>
					<polygon
						points={arrowHeadPoints(eastVec[0], eastVec[1], eastVec[0], eastVec[1])}
						fill={activeDrag === 'x' ? '#dc2626' : '#ef4444'}
					/>
				</g>
			{/if}

			<!-- Z Axis (North - Blue) -->
			{#if hasNorth}
				<g
					role="presentation"
					class="pointer-events-auto cursor-ns-resize"
					onpointerdown={(e) => startDrag(e, 'z')}
				>
					<line
						x1="0"
						y1="0"
						x2={northVec[0]}
						y2={northVec[1]}
						stroke="transparent"
						stroke-width="18"
					/>
					<line
						x1="0"
						y1="0"
						x2={northVec[0]}
						y2={northVec[1]}
						stroke={activeDrag === 'z' ? '#1d4ed8' : '#3b82f6'}
						stroke-width={activeDrag === 'z' ? 4 : 3}
						stroke-linecap="round"
					/>
					<polygon
						points={arrowHeadPoints(northVec[0], northVec[1], northVec[0], northVec[1])}
						fill={activeDrag === 'z' ? '#1d4ed8' : '#3b82f6'}
					/>
				</g>
			{/if}

			<!-- Y Axis (Altitude / Up - Green) -->
			{#if hasUp}
				<g
					role="presentation"
					class="pointer-events-auto cursor-ns-resize"
					onpointerdown={(e) => startDrag(e, 'y')}
				>
					<line
						x1="0"
						y1="0"
						x2={upVec[0]}
						y2={upVec[1]}
						stroke="transparent"
						stroke-width="18"
					/>
					<line
						x1="0"
						y1="0"
						x2={upVec[0]}
						y2={upVec[1]}
						stroke={activeDrag === 'y' ? '#15803d' : '#22c55e'}
						stroke-width={activeDrag === 'y' ? 4 : 3}
						stroke-linecap="round"
					/>
					<polygon
						points={arrowHeadPoints(upVec[0], upVec[1], upVec[0], upVec[1])}
						fill={activeDrag === 'y' ? '#15803d' : '#22c55e'}
					/>
				</g>
			{/if}

			<!-- Center Free Ground Drag Handle -->
			<circle
				role="presentation"
				cx="0"
				cy="0"
				r="12"
				fill="transparent"
				class="pointer-events-auto cursor-move"
				onpointerdown={(e) => startDrag(e, 'ground')}
			/>
			<circle
				cx="0"
				cy="0"
				r={activeDrag === 'ground' ? 7 : 6}
				fill="#ffffff"
				stroke="#0075de"
				stroke-width="2.5"
			/>
		</g>
	</svg>
{/if}
