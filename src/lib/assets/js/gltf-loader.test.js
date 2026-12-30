import { expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
	createGltfLoader,
	loadGltf,
	loadGlbIntoEditorState,
	editableGeometry
} from './gltf-loader.ts';

it('reuses the Draco worker pool across independent model loaders', () => {
	const uploadLoader = createGltfLoader();
	const viewLoader = createGltfLoader();
	expect(uploadLoader).not.toBe(viewLoader);
	expect(uploadLoader.dracoLoader).toBeTruthy();
	expect(viewLoader.dracoLoader).toBe(uploadLoader.dracoLoader);
});

it('parses once per immutable file and isolates transforms, materials and mesh edits', async () => {
	const template = new Group();
	const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
	template.add(mesh);
	const parse = vi.spyOn(GLTFLoader.prototype, 'parseAsync').mockResolvedValue({ scene: template });
	try {
		const file = { arrayBuffer: vi.fn().mockResolvedValue(new ArrayBuffer(4)) };
		const editor = { setModelFile: vi.fn(), ui: {} };
		const [, map, topo] = await Promise.all([
			loadGlbIntoEditorState(file, editor),
			loadGltf(file),
			loadGltf(file)
		]);
		expect(parse).toHaveBeenCalledOnce();
		expect(editor.setModelFile).toHaveBeenCalledWith(file);
		const first = map.scene.children[0];
		const second = topo.scene.children[0];
		expect(first.geometry).toBe(second.geometry);
		map.scene.position.x = 2;
		first.material.opacity = 0.1;
		expect(topo.scene.position.x).toBe(0);
		expect(second.material.opacity).toBe(1);
		const before = first.geometry.attributes.position.getX(0);
		editableGeometry(second).translate(10, 0, 0);
		expect(first.geometry.attributes.position.getX(0)).toBe(before);
		expect(second.geometry.attributes.position.getX(0)).toBeCloseTo(before + 10);
		expect((await loadGltf(file)).scene.children[0].geometry).toBe(first.geometry);
		await loadGltf({ ...file });
		expect(parse).toHaveBeenCalledTimes(2);
	} finally {
		parse.mockRestore();
	}
});

it('does not cache a failed model read', async () => {
	const file = { arrayBuffer: vi.fn().mockRejectedValue(new Error('Read failed')) };
	await expect(loadGltf(file)).rejects.toThrow('Read failed');
	await expect(loadGltf(file)).rejects.toThrow('Read failed');
	expect(file.arrayBuffer).toHaveBeenCalledTimes(2);
});
