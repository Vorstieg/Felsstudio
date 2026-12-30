<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ToolOptions from '$lib/components/editor/tools/ToolOptions.svelte';
	import type { FelsProperties } from '@vorstieg/fels-types/types';
	import type { Point2D } from '@vorstieg/fels-types/types';
	import { getCragEditorSession } from '$lib/state/crag-session.svelte.ts';
	import { getCragEditorTools } from '$lib/state/crag-controller-context.svelte.ts';
	import {
		createPolygonAround,
		getGeometryCenter,
		isAreaGeometry,
		translateGeometryTo
	} from '$lib/assets/js/sector-utils.ts';

	type Props = {
		open?: boolean;
		mapStyle?: 'transport' | 'satellite' | 'terrain';
		onSelectSatellite?: () => void;
		onClose?: (() => void) | null;
	};
	let {
		open = true,
		mapStyle = 'transport',
		onSelectSatellite = () => {},
		onClose = null
	}: Props = $props();
	const cragEditorState = getCragEditorSession();
	const { geometryEditor, model3DEditor } = getCragEditorTools();
	let metadata = $derived<Partial<FelsProperties>>(
		cragEditorState.getMetadataTarget() || cragEditorState.getActiveEntry()?.properties || {}
	);
	let geometryCenter = $derived<Point2D>(getGeometryCenter(metadata.geometry) || [0, 0]);
	let selectedGeometryVertex = $derived(geometryEditor.selectedVertex);
	let isArea = $derived(isAreaGeometry(metadata.geometry));
	let has3DModel = $derived(model3DEditor.hasActiveModel);
	let modelCoords = $derived(model3DEditor.activeCoordinates || [geometryCenter[0], geometryCenter[1], 0]);
	let yawDegrees = $derived(Math.round(model3DEditor.activeYawDegrees * 10) / 10);
	let modelScale = $derived(model3DEditor.activeUniformScale);
	let terrainAlt = $derived(model3DEditor.terrainElevation);

	function setGeometryType(type: string) {
		if (type === 'Polygon' && isArea) return;
		if (type === 'Point' && metadata.geometry?.type === 'Point') return;
		const center: Point2D = getGeometryCenter(metadata.geometry) ||
			getGeometryCenter(cragEditorState.getActiveEntry()?.geometry) || [0, 0];
		cragEditorState.commitGeometry(
			cragEditorState.activeMetadataTarget,
			type === 'Polygon'
				? createPolygonAround(center)
				: { type: 'Point', coordinates: [...center] },
			`Convert geometry to ${type}`
		);
		geometryEditor.clearSelection();
	}

	function setGeometryCoordinate(index: 0 | 1, value: string) {
		if (!metadata.geometry) return;
		const center: Point2D = [...(getGeometryCenter(metadata.geometry) || [0, 0])];
		const coordinate = Number(value);
		if (!Number.isFinite(coordinate)) return;
		center[index] = coordinate;
		cragEditorState.commitGeometry(
			cragEditorState.activeMetadataTarget,
			translateGeometryTo(metadata.geometry, center),
			$_('editor.update_geometry_coordinates')
		);
		if (has3DModel) model3DEditor.setActiveCoordinates(center[0], center[1], modelCoords[2]);
	}

	function moveToMapCenter() {
		geometryEditor.moveTargetToMapCenter();
		if (has3DModel) model3DEditor.moveToMapCenter();
	}

	function updateAltitude(raw: string) {
		const value = Number(raw);
		if (!Number.isFinite(value)) return;
		model3DEditor.setActiveAltitude(value);
	}

	function updateYaw(raw: string) {
		const value = Number(raw);
		if (!Number.isFinite(value)) return;
		model3DEditor.setActiveYawDegrees(value);
	}

	function updateScale(raw: string) {
		const value = Number(raw);
		if (!Number.isFinite(value) || value <= 0) return;
		model3DEditor.setActiveUniformScale(value);
	}
</script>

<ToolOptions title={$_('editor.edit_geometry')} {open} {onClose}>
	<div class="rounded-sm border border-black/10 bg-black/[0.03] p-2">
		<p class="text-ui-label !m-0 truncate">
			{metadata.name || metadata.id || $_('editor.active_target')}
		</p>
		<p class="mt-0.5 text-micro-data text-warm-gray-400">{$_('editor.entry')}</p>
	</div>

	<div class="grid grid-cols-2 gap-1 rounded-sm border border-black/10 bg-black/5 p-0.5">
		{#each ['Point', 'Polygon'] as type}
			<button
				type="button"
				class="rounded-sm py-2 text-ui-label transition-none {(
					type === 'Polygon' ? isArea : metadata.geometry?.type === type
				)
					? 'bg-white text-creator-blue shadow-sm'
					: 'text-warm-gray-500 hover:bg-black/5'}"
				onclick={() => setGeometryType(type)}
				>{$_(type === 'Point' ? 'editor.geometry_point' : 'editor.geometry_polygon')}</button
			>
		{/each}
	</div>

	<div class="rounded-sm border border-black/10 bg-black/[0.03] p-2">
		<div class="flex items-center justify-between gap-2">
			<p class="text-ui-label !m-0">{$_('editor.position')}</p>
			<button
				type="button"
				onclick={moveToMapCenter}
				class="rounded-sm border border-black/10 bg-white px-2 py-1 text-micro-data font-bold text-creator-blue hover:bg-creator-blue/5"
				title={$_('editor.move_this_geometry_to_the_current_center_of_the_map')}
			>
				<i class="fa-solid fa-crosshairs"></i>
				{$_('editor.move_to_map_center')}
			</button>
		</div>
		<p class="mt-1 text-micro-data text-warm-gray-400">
			{$_(
				isArea
					? 'editor.drag_handles_or_pin_to_adjust_area'
					: 'editor.click_map_or_drag_pin_to_place'
			)}
		</p>
		<div class="mt-2 grid grid-cols-2 gap-2">
			<div>
				<label for="geometry-tool-longitude" class="text-micro-data text-warm-gray-500"
					>{$_('editor.longitude')}</label
				>
				<input
					id="geometry-tool-longitude"
					type="number"
					step="any"
					value={geometryCenter[0]}
					onchange={(event) => setGeometryCoordinate(0, event.currentTarget.value)}
					class="input-studio w-full font-mono"
				/>
			</div>
			<div>
				<label for="geometry-tool-latitude" class="text-micro-data text-warm-gray-500"
					>{$_('editor.latitude')}</label
				>
				<input
					id="geometry-tool-latitude"
					type="number"
					step="any"
					value={geometryCenter[1]}
					onchange={(event) => setGeometryCoordinate(1, event.currentTarget.value)}
					class="input-studio w-full font-mono"
				/>
			</div>
		</div>
	</div>

	{#if has3DModel}
		<div class="space-y-2 rounded-sm border border-black/10 bg-black/[0.03] p-2">
			<div class="flex items-center justify-between gap-2">
				<p class="text-ui-label !m-0">{$_('editor.geospatial_placement')}</p>
				<button
					type="button"
					onclick={() => model3DEditor.resetTransform()}
					class="rounded-sm border border-black/10 bg-white px-2 py-0.5 text-micro-data font-semibold text-warm-gray-500 hover:bg-black/5 hover:text-near-black transition-none"
				>
					{$_('editor.reset_transform')}
				</button>
			</div>

			{#if mapStyle !== 'satellite'}
				<button
					type="button"
					onclick={onSelectSatellite}
					class="flex w-full items-center justify-center gap-1.5 rounded-sm border border-creator-blue/30 bg-creator-blue/5 px-2 py-1.5 text-micro-data font-semibold text-creator-blue hover:bg-creator-blue/10 transition-none"
				>
					<i class="fa-solid fa-satellite" aria-hidden="true"></i>
					{$_('editor.switch_to_3d_satellite')}
				</button>
			{/if}

			<div class="grid grid-cols-2 gap-2">
				<div>
					<label for="model-3d-alt" class="text-micro-data text-warm-gray-500">
						{$_('editor.altitude_m')}
					</label>
					<input
						id="model-3d-alt"
						type="number"
						step="0.5"
						value={Number(modelCoords[2].toFixed(1))}
						onchange={(e) => updateAltitude(e.currentTarget.value)}
						class="input-studio w-full font-mono"
					/>
				</div>
				<div>
					<label for="model-3d-yaw" class="text-micro-data text-warm-gray-500">
						{$_('editor.rotation_deg')}
					</label>
					<input
						id="model-3d-yaw"
						type="number"
						step="1"
						min="0"
						max="360"
						value={yawDegrees}
						onchange={(e) => updateYaw(e.currentTarget.value)}
						class="input-studio w-full font-mono"
					/>
				</div>
			</div>

			<button
				type="button"
				onclick={() => model3DEditor.snapToTerrain()}
				disabled={terrainAlt === null}
				class="flex w-full items-center justify-center gap-1.5 rounded-sm border border-black/15 bg-white px-2 py-1.5 text-micro-data font-semibold text-near-black hover:bg-black/5 disabled:opacity-40 transition-none"
			>
				<i class="fa-solid fa-mountain text-creator-blue" aria-hidden="true"></i>
				{$_('editor.snap_to_terrain')}
			</button>

			<div>
				<div class="flex items-center justify-between">
					<label for="model-3d-scale" class="text-micro-data text-warm-gray-500">
						{$_('editor.scale')}
					</label>
					<span class="text-micro-data font-mono font-bold text-near-black">
						{modelScale.toFixed(2)}x
					</span>
				</div>
				<input
					id="model-3d-scale"
					type="range"
					min="0.1"
					max="5"
					step="0.05"
					value={modelScale}
					oninput={(e) => updateScale(e.currentTarget.value)}
					class="mt-1 w-full accent-creator-blue"
				/>
			</div>
		</div>
	{/if}

	{#if isArea}
		{#if selectedGeometryVertex}
			<button
				type="button"
				onclick={() => geometryEditor.deleteSelectedVertex()}
				class="flex min-h-10 w-full items-center justify-center gap-2 rounded-sm border border-rose-200 bg-rose-50 px-3 py-2 text-ui-label font-bold text-rose-700 hover:bg-rose-100"
			>
				<i class="fa-solid fa-trash-can"></i>
				{$_('editor.delete_selected_vertex')}
			</button>
		{/if}
	{/if}
</ToolOptions>
