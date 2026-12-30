<script lang="ts">
	import { editableGeometry } from '$lib/assets/js/gltf-loader';
	import { T, useThrelte } from '@threlte/core';
	import { MeshLineGeometry, MeshLineMaterial, interactivity } from '@threlte/extras';
	import * as THREE from 'three';
	import { CatmullRomCurve3, Vector3, TubeGeometry } from 'three';
	import { transformClusteringGeometry } from '$lib/assets/js/model-view.ts';
	import { filterUnplacedClusters } from '$lib/assets/js/clustering.ts';
	import { localizeDetectionRays } from '$lib/assets/js/localize-bolts.ts';
	import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
	import { onMount, type Snippet } from 'svelte';
	import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
	import CssObject from '../CssObject.svelte';
	import { getTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import { Topo3DInteractionManager } from './3d/InteractionManager.svelte.ts';
	import { topoSymbols } from '@vorstieg/topo-renderer';
	import type { Point3D } from '@vorstieg/fels-types/types';

	type Point3 = [number, number, number];
	type Props = {
		gltfScene?: THREE.Group | null;
		activeTool: string | null;
		chainPreview?: Point3[];
		chainPreviewNodes?: Point3[];
		selectedIndicesMap?: Map<string, Set<number>>;
		children?: Snippet;
	};
	const topoSession = getTopo2DEditorState();
	const point3 = (value: unknown, fallback: Point3): Point3 =>
		Array.isArray(value) &&
		value.length >= 3 &&
		value.slice(0, 3).every((n) => typeof n === 'number')
			? [value[0], value[1], value[2]]
			: fallback;

	interactivity();

	// Apply BVH extension to THREE
	if (typeof window !== 'undefined' && !THREE.BufferGeometry.prototype.computeBoundsTree) {
		THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
		THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
		THREE.Mesh.prototype.raycast = acceleratedRaycast;
	}

	// --- Props ---
	let {
		gltfScene = null,
		activeTool,
		chainPreview = [],
		chainPreviewNodes = [],
		selectedIndicesMap = $bindable(new Map()),
		children
	}: Props = $props();

	function isOnChainPreview(pos: Point3): boolean {
		return chainPreviewNodes.some(
			(n) => Math.hypot(n[0] - pos[0], n[1] - pos[1], n[2] - pos[2]) < 0.05
		);
	}

	// --- Interaction Manager ---
	const interaction = new Topo3DInteractionManager(topoSession);
	type MeshHitEvent = Parameters<typeof interaction.handleMeshDblClick>[0];
	type RouteHitEvent = Parameters<typeof interaction.handleRouteDblClick>[0];
	type PropagationEvent = { stopPropagation(): void };
	const topo3DFixpointTypes = new Set(
		topoSymbols.filter((symbol) => symbol.type === 'fixpoint').map((symbol) => symbol.id)
	);

	// --- Export Functionality Binding ---
	export const downloadModel = (filename = 'model.glb') => {
		if (!gltfScene) return;

		const exporter = new GLTFExporter();
		const sceneClone = gltfScene.clone();

		const scaleArray = point3(topoSession.ui.modelScale, [1, 1, 1]);
		sceneClone.scale.set(scaleArray[0], scaleArray[1], scaleArray[2]);

		const offset = topoSession.ui.modelOffset || [0, 0, 0];
		sceneClone.position.set(offset[0], offset[1], offset[2]);

		const rot = point3(topoSession.ui.modelRotation, [0, 0, 0]);
		sceneClone.rotation.set(rot[0], rot[1], rot[2]);

		sceneClone.updateMatrixWorld(true);

		exporter.parse(
			sceneClone,
			(glb) => {
				if (!(glb instanceof ArrayBuffer)) return;
				const blob = new Blob([glb], { type: 'application/octet-stream' });
				const url = URL.createObjectURL(blob);
				const a = document.createElement('a');
				a.href = url;
				a.download = filename;
				a.click();
				URL.revokeObjectURL(url);
			},
			(err) => console.error(err),
			{ binary: true }
		);
	};

	export const clearLassoSelection = () => {
		gltfScene?.traverse((child) => {
			if (child instanceof THREE.Mesh && child.geometry?.attributes.color) {
				const colorAttr = editableGeometry(child).attributes.color;
				for (let i = 0; i < colorAttr.count; i++) {
					colorAttr.setXYZ(i, 1, 1, 1);
				}
				colorAttr.needsUpdate = true;
			}
		});
		selectedIndicesMap = new Map();
	};

	export function relocalizeDetectionRays() {
		if (!gltfScene || !topoSession.clustering.detectionRays.length) return 0;
		const hits = localizeDetectionRays(gltfScene, topoSession.clustering.detectionRays);
		topoSession.clustering.rawHits = hits;
		topoSession.clustering.initializedHits = 0;
		if (!hits.length) {
			topoSession.clustering.clusters = [];
			topoSession.clustering.selectedClusterId = null;
			topoSession.clustering.lockedClusterId = null;
		}
		return hits.length;
	}

	export function bakeTransforms() {
		if (!gltfScene) return false;

		const scaleArray = point3(topoSession.ui.modelScale, [1, 1, 1]);
		const offset = topoSession.ui.modelOffset || [0, 0, 0];
		const rot = point3(topoSession.ui.modelRotation, [0, 0, 0]);

		// Only bake if there's an actual transformation
		if (
			scaleArray[0] === 1 &&
			scaleArray[1] === 1 &&
			scaleArray[2] === 1 &&
			offset[0] === 0 &&
			offset[1] === 0 &&
			offset[2] === 0 &&
			rot[0] === 0 &&
			rot[1] === 0 &&
			rot[2] === 0
		) {
			return false;
		}

		const bakeMatrix = new THREE.Matrix4();
		bakeMatrix.compose(
			new THREE.Vector3(0, 0, 0), // NEVER bake translation!
			new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
			new THREE.Vector3(scaleArray[0], scaleArray[1], scaleArray[2])
		);

		// Temporarily detach gltfScene from its parent so matrixWorld only contains local transforms
		const parent = gltfScene.parent;
		if (parent) parent.remove(gltfScene);

		// Update all world matrices first
		gltfScene.updateMatrixWorld(true);

		// Transform the geometry and flatten the scene graph
		gltfScene.traverse((child) => {
			if (child instanceof THREE.Mesh && child.geometry) {
				// 1. Bake the mesh's existing world transform into its geometry
				editableGeometry(child).applyMatrix4(child.matrixWorld);
				// 2. Apply the new rotation/scale
				child.geometry.applyMatrix4(bakeMatrix);

				// 3. Reset local transforms
				child.position.set(0, 0, 0);
				child.rotation.set(0, 0, 0);
				child.scale.set(1, 1, 1);
				child.quaternion.identity();
				child.updateMatrix();

				child.geometry.computeVertexNormals();
				if (child.geometry.boundsTree) child.geometry.computeBoundsTree();
			} else if (
				child instanceof THREE.Group ||
				child.type === 'Object3D' ||
				child.type === 'Scene'
			) {
				// Reset group transforms as well, since they are now baked into the mesh children
				child.position.set(0, 0, 0);
				child.rotation.set(0, 0, 0);
				child.scale.set(1, 1, 1);
				child.quaternion.identity();
				child.updateMatrix();
			}
		});

		// Reattach to parent
		if (parent) parent.add(gltfScene);

		// Transform all routes
		(topoSession.topo.routes || []).forEach((route) => {
			if (route.points3D) {
				route.points3D.forEach((p) => {
					const vec = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(bakeMatrix);
					p[0] = Number(vec.x.toFixed(4));
					p[1] = Number(vec.y.toFixed(4));
					p[2] = Number(vec.z.toFixed(4));
				});
			}
			if (route.pitches) {
				route.pitches.forEach((pitch) => {
					if (pitch.points3D) {
						pitch.points3D.forEach((p) => {
							const vec = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(bakeMatrix);
							p[0] = Number(vec.x.toFixed(4));
							p[1] = Number(vec.y.toFixed(4));
							p[2] = Number(vec.z.toFixed(4));
						});
					}
				});
			}
		});

		// Transform all fixpoints
		(topoSession.topo.fixPoints || []).forEach((fp) => {
			if (fp.position3D) {
				const vec = new THREE.Vector3(...fp.position3D).applyMatrix4(bakeMatrix);
				fp.position3D = [
					Number(vec.x.toFixed(4)),
					Number(vec.y.toFixed(4)),
					Number(vec.z.toFixed(4))
				];
			}
		});

		Object.assign(
			topoSession.clustering,
			transformClusteringGeometry(topoSession.clustering, bakeMatrix)
		);

		// Reset state transformations
		topoSession.ui.modelRotation = [0, 0, 0];
		topoSession.ui.modelScale = [1, 1, 1];
		topoSession.ui.modelOffset = [0, 0, 0];

		// Persist new GLB blob
		const exporter = new GLTFExporter();
		const exportClone = gltfScene.clone();
		exportClone.position.set(0, 0, 0);
		exportClone.rotation.set(0, 0, 0);
		exportClone.scale.set(1, 1, 1);
		exportClone.updateMatrixWorld(true);

		return new Promise((resolve) => {
			exporter.parse(
				exportClone,
				(glb) => {
					if (!(glb instanceof ArrayBuffer)) {
						resolve(false);
						return;
					}
					const blob = new Blob([glb], { type: 'application/octet-stream' });
					topoSession.setModelFile(blob);
					resolve(true);
				},
				(err) => {
					console.error(err);
					resolve(false);
				},
				{ binary: true }
			);
		});
	}

	export function applyLassoCut() {
		if (!gltfScene || selectedIndicesMap.size === 0) return;

		gltfScene.traverse((child) => {
			if (child instanceof THREE.Mesh && child.geometry && selectedIndicesMap.has(child.uuid)) {
				const geometry = editableGeometry(child);
				const position = geometry.attributes.position;
				const color = geometry.attributes.color;
				const index = geometry.index;
				const meshSelection = selectedIndicesMap.get(child.uuid);
				if (!meshSelection) return;

				if (index) {
					const oldIndices = index.array;
					const newIndices: number[] = [];
					for (let i = 0; i < oldIndices.length; i += 3) {
						const a = oldIndices[i],
							b = oldIndices[i + 1],
							c = oldIndices[i + 2];
						if (!(meshSelection.has(a) && meshSelection.has(b) && meshSelection.has(c))) {
							newIndices.push(a, b, c);
						}
					}
					geometry.setIndex(newIndices);
				} else {
					const posArray = position.array;
					const colArray = color ? color.array : null;
					const newPositions: number[] = [];
					const newColors: number[] = [];
					for (let i = 0; i < position.count; i += 3) {
						const a = i,
							b = i + 1,
							c = i + 2;
						if (!(meshSelection.has(a) && meshSelection.has(b) && meshSelection.has(c))) {
							const i3 = i * 3;
							newPositions.push(
								posArray[i3],
								posArray[i3 + 1],
								posArray[i3 + 2],
								posArray[i3 + 3],
								posArray[i3 + 4],
								posArray[i3 + 5],
								posArray[i3 + 6],
								posArray[i3 + 7],
								posArray[i3 + 8]
							);
							if (colArray) {
								newColors.push(
									colArray[i3],
									colArray[i3 + 1],
									colArray[i3 + 2],
									colArray[i3 + 3],
									colArray[i3 + 4],
									colArray[i3 + 5],
									colArray[i3 + 6],
									colArray[i3 + 7],
									colArray[i3 + 8]
								);
							}
						}
					}
					geometry.setAttribute('position', new THREE.Float32BufferAttribute(newPositions, 3));
					if (colArray) {
						const newColorAttr = new THREE.Float32BufferAttribute(newColors, 3);
						geometry.setAttribute('color', newColorAttr);
					}
				}

				if (index && geometry.attributes.color) {
					const colorAttr = geometry.attributes.color;
					for (let i = 0; i < colorAttr.count; i++) colorAttr.setXYZ(i, 1, 1, 1);
					colorAttr.needsUpdate = true;
				}

				geometry.attributes.position.needsUpdate = true;
				if (geometry.index) geometry.index.needsUpdate = true;
				geometry.computeVertexNormals();
				if (geometry.boundsTree) geometry.computeBoundsTree();
			}
		});

		selectedIndicesMap = new Map();

		// Check if we need to bake existing transforms first
		const scaleArray = point3(topoSession.ui.modelScale, [1, 1, 1]);
		const offset = topoSession.ui.modelOffset || [0, 0, 0];
		const rot = point3(topoSession.ui.modelRotation, [0, 0, 0]);

		if (
			scaleArray[0] !== 1 ||
			scaleArray[1] !== 1 ||
			scaleArray[2] !== 1 ||
			offset[0] !== 0 ||
			offset[1] !== 0 ||
			offset[2] !== 0 ||
			rot[0] !== 0 ||
			rot[1] !== 0 ||
			rot[2] !== 0
		) {
			bakeTransforms();
			relocalizeDetectionRays();
			return;
		}

		relocalizeDetectionRays();

		// PERSIST
		const exporter = new GLTFExporter();
		const exportClone = gltfScene.clone();
		exportClone.position.set(0, 0, 0);
		exportClone.rotation.set(0, 0, 0);
		exportClone.scale.set(1, 1, 1);
		exportClone.updateMatrixWorld(true);

		exporter.parse(
			exportClone,
			(glb) => {
				if (!(glb instanceof ArrayBuffer)) return;
				const blob = new Blob([glb], { type: 'application/octet-stream' });
				topoSession.setModelFile(blob);
			},
			(err) => console.error(err),
			{ binary: true }
		);
	}

	export function selectFloatingGeometry() {
		if (!gltfScene) return;
		selectedIndicesMap = new Map();
		const allMeshes: THREE.Mesh[] = [];
		gltfScene.traverse((child) => {
			if (child instanceof THREE.Mesh && child.geometry) allMeshes.push(child);
		});
		if (allMeshes.length === 0) return;

		const globalNodeMap = new Map<string, number>();
		let globalNodeCount = 0;
		const vReusable = new THREE.Vector3();
		const meshVertexData = allMeshes.map((mesh) => {
			const pos = mesh.geometry.attributes.position;
			const vertexToGlobalNode = new Int32Array(pos.count);
			mesh.updateMatrixWorld(true);
			const m = mesh.matrixWorld;
			for (let i = 0; i < pos.count; i++) {
				vReusable.fromBufferAttribute(pos, i).applyMatrix4(m);
				const key = `${Math.round(vReusable.x * 100)},${Math.round(vReusable.y * 100)},${Math.round(vReusable.z * 100)}`;
				if (!globalNodeMap.has(key)) globalNodeMap.set(key, globalNodeCount++);
				vertexToGlobalNode[i] = globalNodeMap.get(key)!;
			}
			return { mesh, vertexToGlobalNode };
		});

		const nodeToFacesHead = new Int32Array(globalNodeCount).fill(-1);
		const totalFaces = allMeshes.reduce(
			(sum, m) =>
				sum +
				(m.geometry.index ? m.geometry.index.count / 3 : m.geometry.attributes.position.count / 3),
			0
		);
		const next = new Int32Array(totalFaces * 3);
		const data = new Int32Array(totalFaces * 3);
		let ptr = 0;
		const allFaces: Array<{ mIdx: number; fIdx: number; nodes: number[] }> = [];
		meshVertexData.forEach(({ mesh, vertexToGlobalNode }, mIdx) => {
			const index = mesh.geometry.index;
			const pos = mesh.geometry.attributes.position;
			const faceCount = index ? index.count / 3 : pos.count / 3;
			const indices = index ? index.array : null;
			for (let f = 0; f < faceCount; f++) {
				const i3 = f * 3;
				const vA = indices ? indices[i3] : i3;
				const vB = indices ? indices[i3 + 1] : i3 + 1;
				const vC = indices ? indices[i3 + 2] : i3 + 2;
				const gfIdx = allFaces.length;
				const nodes = [vertexToGlobalNode[vA], vertexToGlobalNode[vB], vertexToGlobalNode[vC]];
				allFaces.push({ mIdx, fIdx: f, nodes });
				for (const n of nodes) {
					next[ptr] = nodeToFacesHead[n];
					data[ptr] = gfIdx;
					nodeToFacesHead[n] = ptr++;
				}
			}
		});

		const visited = new Uint8Array(allFaces.length);
		const islands: number[][] = [];
		for (let i = 0; i < allFaces.length; i++) {
			if (visited[i]) continue;
			const island: number[] = [];
			const queue = new Int32Array(allFaces.length);
			let h = 0,
				t = 0;
			queue[t++] = i;
			visited[i] = 1;
			while (h < t) {
				const idx = queue[h++];
				island.push(idx);
				for (const n of allFaces[idx].nodes) {
					let p = nodeToFacesHead[n];
					while (p !== -1) {
						const neighbor = data[p];
						if (!visited[neighbor]) {
							visited[neighbor] = 1;
							queue[t++] = neighbor;
						}
						p = next[p];
					}
				}
			}
			islands.push(island);
		}
		if (islands.length <= 1) return;
		islands.sort((a, b) => b.length - a.length);
		allMeshes.forEach((mesh) => {
			const geo = editableGeometry(mesh);
			if (!geo.attributes.color) {
				geo.setAttribute(
					'color',
					new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3)
				);
			}
			const colors = geo.attributes.color;
			for (let i = 0; i < colors.count; i++) colors.setXYZ(i, 1, 1, 1);
			if (mesh.material) {
				const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
				mats.forEach((m) => {
					m.vertexColors = true;
					m.needsUpdate = true;
				});
			}
		});
		for (let i = 1; i < islands.length; i++) {
			for (const gfIdx of islands[i]) {
				const face = allFaces[gfIdx];
				const mesh = allMeshes[face.mIdx];
				const indices = mesh.geometry.index ? mesh.geometry.index.array : null;
				const colors = mesh.geometry.attributes.color;
				if (!selectedIndicesMap.has(mesh.uuid)) selectedIndicesMap.set(mesh.uuid, new Set());
				const selection = selectedIndicesMap.get(mesh.uuid)!;
				const i3 = face.fIdx * 3;
				const vs = indices ? [indices[i3], indices[i3 + 1], indices[i3 + 2]] : [i3, i3 + 1, i3 + 2];
				for (const vIdx of vs) {
					selection.add(vIdx);
					colors.setXYZ(vIdx, 1.0, 0.2, 0.2);
				}
				colors.needsUpdate = true;
			}
		}
	}

	// --- State Sync ---
	let visualRoutes = $derived.by(() => {
		return topoSession.topo.routes.flatMap((route) => {
			const processPoints = (
				points: Point3D[] | undefined,
				subId: string | number,
				label?: string
			) => {
				let normal: Vector3 | null = null;
				let displacement = new Vector3(0, 0, 0);
				if (route.orientation3D) {
					normal = new Vector3(...route.orientation3D);
					displacement = normal.clone().multiplyScalar(0.05);
				}
				const vecPoints = (points || []).map((p) =>
					new Vector3(p[0], p[1], p[2]).add(displacement)
				);
				const curve =
					vecPoints.length >= 2 ? new CatmullRomCurve3(vecPoints, false, 'catmullrom', 0) : null;
				return {
					id: subId,
					rawPoints: vecPoints,
					curve,
					normal,
					label: label || route.id,
					parentId: route.id
				};
			};
			if (route.type === 'multi-pitch' && route.pitches) {
				return route.pitches.map((pitch, idx) =>
					processPoints(
						pitch.points3D || [],
						pitch.id || `${route.id}_p${idx}`,
						`${route.id}.${idx + 1}`
					)
				);
			} else return [processPoints(route.points3D, route.id)];
		});
	});

	let visualFixPoints = $derived.by(() => {
		return topoSession.topo.fixPoints.flatMap((pt) => {
			if (!pt.position3D || !topo3DFixpointTypes.has(pt.type)) return [];
			return [
				{
					...pt,
					rawPosition: pt.position3D,
					isAssigned: topoSession.ui.selectedRouteId
						? topoSession.topo.routes
								.find((r) => r.id === topoSession.ui.selectedRouteId)
								?.fixPoints?.includes(pt.id)
						: false
				}
			];
		});
	});

	let visualRawHits = $derived.by(() => {
		const clusterId = topoSession.clustering.lockedClusterId;
		const cluster = topoSession.clustering.clusters.find((c) => c.id === clusterId);
		if (!cluster) return [];
		return cluster.members.map((h, i) => ({
			id: `hit-${clusterId}-${i}`,
			pos: h.pos,
			color: cluster.color
		}));
	});

	let visualCameras = $derived.by(() => {
		if (!topoSession.clustering.showCameraTrail) return [];
		return Object.entries(topoSession.clustering.cameraPositions).map(([idx, pos]) => ({
			id: `cam-${idx}`,
			pos
		}));
	});

	let visualClusters = $derived.by(() =>
		filterUnplacedClusters(topoSession.clustering.clusters, topoSession.topo.fixPoints).map(
			(c) => ({
				...c,
				anchor: c.anchor
			})
		)
	);

	let debugRayMembers = $derived.by(() => {
		if (!topoSession.clustering.showDebugRays) return [];
		const targetId =
			topoSession.clustering.lockedClusterId ?? topoSession.clustering.selectedClusterId;
		if (targetId === null) return [];
		const cluster = topoSession.clustering.clusters.find((c) => c.id === targetId);
		if (!cluster) return [];
		return cluster.members.map((hit, idx) => ({
			id: `${cluster.id}-ray-${idx}`,
			camPos: hit.cam_pos,
			hitPos: hit.pos,
			points: [new Vector3(...hit.cam_pos), new Vector3(...hit.pos)]
		}));
	});

	$effect(() => {
		interaction.gltfScene = gltfScene;
		interaction.modelPosition = topoSession.ui.modelOffset || [0, 0, 0];
		interaction.visualRoutes = visualRoutes;
		interaction.visualFixPoints = visualFixPoints;
		interaction.visualClusters = visualClusters;
	});

	// Compute BVH for the loaded scene to accelerate raycasting, then localize any raw detection rays
	$effect(() => {
		if (gltfScene) {
			gltfScene.traverse((child) => {
				if (child instanceof THREE.Mesh && child.geometry && !child.geometry.boundsTree) {
					child.geometry.computeBoundsTree();
				}
			});
			if (
				topoSession.clustering.detectionRays.length > 0 &&
				topoSession.clustering.rawHits.length === 0
			) {
				relocalizeDetectionRays();
			}
		}
	});

	onMount(() => {
		const handleKey = (e: KeyboardEvent) => interaction.handleKeyDown(e, activeTool);
		window.addEventListener('keydown', handleKey);
		return () => window.removeEventListener('keydown', handleKey);
	});

	const { size } = useThrelte();
</script>

<T.Group
	position={topoSession.ui.modelOffset || [0, 0, 0]}
	rotation={point3(topoSession.ui.modelRotation, [0, 0, 0])}
	scale={point3(topoSession.ui.modelScale, [1, 1, 1])}
>
	{#if gltfScene}
		<T
			is={gltfScene}
			onclick={() => interaction.handleMeshClick()}
			ondblclick={(e: MeshHitEvent) => interaction.handleMeshDblClick(e, activeTool)}
			onpointermove={(e: MeshHitEvent) => interaction.handleMeshPointerMove(e, activeTool)}
			dispose={false}
		/>
	{/if}

	{@render children?.()}

	{#if interaction.previewLineSegment}
		<T.Mesh>
			<MeshLineGeometry points={interaction.previewLineSegment.points} />
			<MeshLineMaterial
				color={'#ffeb3b'}
				width={0.1}
				resolution={[$size.width, $size.height]}
				transparent
				opacity={0.7}
			/>
		</T.Mesh>
	{/if}

	{#each interaction.currentLineSegments as segment (segment.id)}
		<T.Mesh>
			<MeshLineGeometry points={segment.points} />
			<MeshLineMaterial color={'#ff00ff'} width={0.15} resolution={[$size.width, $size.height]} />
		</T.Mesh>
	{/each}

	{#each visualFixPoints as point (point.id)}
		{@const hasChainPreview = chainPreviewNodes.length > 0}
		{@const onPreviewChain = hasChainPreview && isOnChainPreview(point.rawPosition)}
		<CssObject position={point.rawPosition} scaleWithZoom={true} pointerEvents={true}>
			<div
				class="flex items-center justify-center w-6 h-6 -m-3 transition-all cursor-pointer group {hasChainPreview &&
				!onPreviewChain
					? 'opacity-35'
					: ''}"
				onclick={(e) => {
					interaction.handleFixPointClick(e, point.id);
				}}
				ondblclick={(e) => interaction.handleFixPointDblClick(e, point.id, activeTool)}
				role="button"
				tabindex="0"
				onkeydown={(event) => {
					if (event.key === 'Enter' || event.key === ' ') {
						event.preventDefault();
						interaction.handleFixPointClick(event, point.id);
					}
				}}
			>
				<div
					class="w-3 h-3 shadow-sm border-2 border-white transition-all
                    {point.type === 'belay'
						? 'rotate-45 rounded-[2px] bg-orange-500'
						: point.type === 'bolt'
							? 'rounded-full bg-creator-blue'
							: 'rounded-full bg-near-black'}
                    {point.isAssigned ? 'ring-2 ring-green-500 ring-offset-1' : ''} 
                    {onPreviewChain
						? 'ring-2 ring-creator-blue ring-offset-1 scale-150'
						: topoSession.ui.selectedFixpointId === point.id
							? 'ring-2 ring-yellow-400 ring-offset-1 scale-150'
							: 'group-hover:scale-125'}"
				></div>
			</div>
		</CssObject>
	{/each}

	{#each visualRoutes as route (route.id)}
		{#if route.rawPoints && route.rawPoints.length > 0}
			<CssObject position={route.rawPoints[0]} pointerEvents={true}>
				<div
					class={'route-label ' +
						(topoSession.ui.selectedRouteId === route.parentId ? 'selected' : '')}
					onclick={(e: PropagationEvent) => {
						e.stopPropagation();
						topoSession.ui.selectedRouteId =
							topoSession.ui.selectedRouteId === route.parentId ? null : route.parentId;
					}}
					role="button"
					tabindex="0"
					onkeydown={(event) => {
						if (event.key === 'Enter' || event.key === ' ') {
							event.preventDefault();
							event.stopPropagation();
							topoSession.ui.selectedRouteId =
								topoSession.ui.selectedRouteId === route.parentId ? null : route.parentId;
						}
					}}
				>
					{route.label}
				</div>
			</CssObject>
		{/if}

		{#if route.rawPoints}
			<!-- Main Route Line -->
			<T.Mesh>
				<MeshLineGeometry points={route.rawPoints} />
				<MeshLineMaterial
					width={topoSession.ui.selectedRouteId === route.parentId
						? 0.12
						: interaction.lastSnappedRouteId === route.parentId
							? 0.1
							: 0.06}
					color={topoSession.ui.selectedRouteId === route.parentId
						? '#0075de'
						: interaction.lastSnappedRouteId === route.parentId
							? '#f59e0b'
							: '#0075de'}
					resolution={[$size.width, $size.height]}
					transparent
					opacity={topoSession.ui.selectedRouteId === route.parentId ? 1 : 0.4}
				/>
			</T.Mesh>

			<!-- Vertex Dots (only for selected/hovered routes to reduce clutter) -->
			{#if topoSession.ui.selectedRouteId === route.parentId || interaction.hoverSnappedRouteId === route.parentId}
				{#each route.rawPoints as p}
					<T.Mesh position={[p.x, p.y, p.z]}>
						<T.SphereGeometry args={[0.015]} />
						<T.MeshBasicMaterial
							color={topoSession.ui.selectedRouteId === route.parentId ? '#0075de' : '#f59e0b'}
						/>
					</T.Mesh>
				{/each}
			{/if}
			{#if route.curve}
				<T.Mesh
					onclick={(e: PropagationEvent) => {
						e.stopPropagation();
						topoSession.ui.selectedRouteId =
							topoSession.ui.selectedRouteId === route.parentId ? null : route.parentId;
					}}
					ondblclick={(e: RouteHitEvent) =>
						interaction.handleRouteDblClick(e, route.parentId, activeTool)}
					onpointermove={(e: MeshHitEvent) => interaction.handleMeshPointerMove(e, activeTool)}
				>
					<T is={TubeGeometry} args={[route.curve, route.rawPoints.length, 0.15, 4, false]} />
					<T.MeshBasicMaterial transparent opacity={0} depthWrite={false} />
				</T.Mesh>
			{/if}
		{/if}
	{/each}

	{#if activeTool === 'ai-bolts'}
		{#each debugRayMembers as ray (ray.id)}
			<T.Mesh renderOrder={11}>
				<MeshLineGeometry points={ray.points} />
				<MeshLineMaterial
					color="#0075de"
					width={1.5}
					attenuate={false}
					resolution={[$size.width, $size.height]}
					transparent
					opacity={0.75}
				/>
			</T.Mesh>
			<T.Mesh position={ray.camPos} renderOrder={12}>
				<T.SphereGeometry args={[0.06]} />
				<T.MeshBasicMaterial color="#f59e0b" />
			</T.Mesh>
			<T.Mesh position={ray.hitPos} renderOrder={12}>
				<T.SphereGeometry args={[0.03]} />
				<T.MeshBasicMaterial color="#0075de" />
			</T.Mesh>
		{/each}
		{#if chainPreview.length > 1}
			<T.Mesh renderOrder={10}>
				<MeshLineGeometry points={chainPreview.map((point) => new Vector3(...point))} />
				<MeshLineMaterial
					color="#0075de"
					width={4}
					attenuate={false}
					depthTest={false}
					depthWrite={false}
					transparent
				/>
			</T.Mesh>
		{/if}
		{#each visualClusters as cluster (cluster.id)}
			{@const isSelected = topoSession.clustering.selectedClusterId === cluster.id}
			{@const isLocked = topoSession.clustering.lockedClusterId === cluster.id}
			{@const isAnchor = cluster.class === 'anchor' || cluster.class === 'belay'}
			{@const hasChainPreview = chainPreviewNodes.length > 0}
			{@const onPreviewChain = hasChainPreview && isOnChainPreview(cluster.anchor)}
			{@const dimmed = hasChainPreview && !onPreviewChain}
			<T.Group position={cluster.anchor} scale={onPreviewChain ? 1.65 : isSelected || isLocked ? 1.5 : 1}>
				<T.Mesh
					onpointerenter={(e: PropagationEvent) => {
						e.stopPropagation();
						topoSession.clustering.selectedClusterId = cluster.id;
					}}
					onpointerleave={(e: PropagationEvent) => {
						e.stopPropagation();
						if (topoSession.clustering.selectedClusterId === cluster.id) {
							topoSession.clustering.selectedClusterId = null;
						}
					}}
					onclick={(e: PropagationEvent) => {
						e.stopPropagation();
						if (topoSession.clustering.lockedClusterId === cluster.id) {
							topoSession.clustering.lockedClusterId = null;
						} else {
							topoSession.clustering.lockedClusterId = cluster.id;
						}
						topoSession.clustering.selectedClusterId = cluster.id;
					}}
				>
					<T.SphereGeometry args={[0.15]} />
					<T.MeshBasicMaterial transparent opacity={0} depthWrite={false} />
				</T.Mesh>

				{#if isAnchor}
					<T.Mesh>
						<T.BoxGeometry args={[0.12, 0.12, 0.12]} />
						<T.MeshBasicMaterial
							color={cluster.color}
							transparent={dimmed}
							opacity={dimmed ? 0.3 : 1}
						/>
					</T.Mesh>
				{:else}
					<T.Mesh>
						<T.SphereGeometry args={[0.08]} />
						<T.MeshBasicMaterial
							color={cluster.color}
							transparent={dimmed}
							opacity={dimmed ? 0.3 : 1}
						/>
					</T.Mesh>
				{/if}
			</T.Group>
			{#if topoSession.clustering.showAnnotations}
				<CssObject position={cluster.anchor} scaleWithZoom={true}>
					<div
						class="annotation !bg-black/50 !text-white !p-1 !rounded-sm !text-[8px] border border-white/20 {topoSession
							.clustering.selectedClusterId === cluster.id
							? '!border-cyan-400 !bg-cyan-900/80'
							: ''}"
					>
						{cluster.members.length}
					</div>
				</CssObject>
			{/if}
		{/each}

		{#each visualRawHits as hit (hit.id)}
			<T.Mesh position={hit.pos}>
				<T.SphereGeometry args={[0.02]} />
				<T.MeshBasicMaterial color={hit.color} transparent opacity={0.6} />
			</T.Mesh>
		{/each}

		{#each visualCameras as cam (cam.id)}
			<T.Mesh position={cam.pos}>
				<T.SphereGeometry args={[0.05]} />
				<T.MeshBasicMaterial color="#0075de" />
			</T.Mesh>
		{/each}
	{/if}
</T.Group>
