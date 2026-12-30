import { downloadModel, prepareModel } from '$lib/state/model-loads';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { base } from '$app/paths';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Box3, Group, LoaderUtils, Mesh, Vector3, type BufferGeometry } from 'three';

type TopoModelSession = {
	setModelFile(file: File | Blob): void;
	ui: { modelOffset: [number, number, number] };
};

// Share the bounded worker pool across uploads and model views for this page's lifetime.
let draco: DRACOLoader | undefined;

export function createGltfLoader(): GLTFLoader {
	const loader = new GLTFLoader();
	loader.setMeshoptDecoder(MeshoptDecoder);
	draco ??= new DRACOLoader().setDecoderPath(`${base}/draco/`);
	loader.setDRACOLoader(draco);
	return loader;
}

// Blob identity is the model version. Replacing a model naturally invalidates the
// cache, and closing the draft lets its geometry, textures and bounds trees go.
const scenes = new WeakMap<Blob, Promise<Group>>();
const sharedGeometry = new WeakSet<BufferGeometry>();

function parsedScene(file: Blob, signal?: AbortSignal) {
	const cached = scenes.get(file);
	if (cached) return cached;
	const pending = prepareModel(async () => {
		const gltf = await createGltfLoader().parseAsync(await file.arrayBuffer(), '');
		return gltf.scene;
	}, signal).catch((error) => {
		scenes.delete(file);
		throw error;
	});
	scenes.set(file, pending);
	return pending;
}

export function editableGeometry(mesh: Mesh) {
	const source = mesh.geometry;
	if (sharedGeometry.has(source)) {
		mesh.geometry = source.clone();
		if (source.boundsTree) mesh.geometry.computeBoundsTree();
	}
	return mesh.geometry;
}

export async function loadGltf(source: Blob | string, signal?: AbortSignal) {
	if (typeof source === 'string') {
		const loader = createGltfLoader();
		if (/^(blob|data):/.test(source)) return prepareModel(() => loader.loadAsync(source), signal);
		const file = await downloadModel(() => fetch(source, { signal }));
		return prepareModel(async () => {
			return loader.parseAsync(await file.arrayBuffer(), LoaderUtils.extractUrlBase(source));
		}, signal);
	}
	// Renderers own the hierarchy and material settings. Mesh editing detaches
	// geometry on first write, so normal view switches share even the raycast BVH.
	const scene = clone(await parsedScene(source, signal)) as Group;
	scene.traverse((child) => {
		if (!(child instanceof Mesh)) return;
		sharedGeometry.add(child.geometry);
		child.material = Array.isArray(child.material)
			? child.material.map((material) => material.clone())
			: child.material.clone();
	});
	return { scene };
}

export async function loadGlbIntoEditorState(
	file: File | Blob,
	session: TopoModelSession,
	signal?: AbortSignal
): Promise<Group> {
	if (!session) throw new Error('A topo editor session is required to load a GLB');
	const { scene } = await loadGltf(file, signal);
	signal?.throwIfAborted();
	session.setModelFile(file);
	const box = new Box3().setFromObject(scene);
	if (!box.isEmpty()) session.ui.modelOffset = box.getCenter(new Vector3()).negate().toArray();
	return scene;
}
