// @vitest-environment node
import { expect, it, vi, beforeEach } from 'vitest';
import { createProcessingAssetLoader, processingCropSource } from './processing-assets';
import type { SharedDraft } from '$lib/state/shared-draft';
const api = vi.hoisted(() => ({ downloadResultFile: vi.fn() }));
vi.mock('$lib/api/processing', () => api);
beforeEach(() => vi.resetAllMocks());
const draft = (count = 200) =>
	({
		processingImports: {
			node: {
				processingId: 'run',
				files: {},
				pendingFiles: Array.from({ length: count }, (_, i) => `crops/${i}.jpg`)
			}
		}
	}) as unknown as SharedDraft;

it('reserves capacity for selected crops and deduplicates foreground/background requests', async () => {
	const pending = new Map<string, (blob: Blob) => void>();
	api.downloadResultFile.mockImplementation(
		(_id, path) => new Promise((resolve) => pending.set(path, resolve))
	);
	const loader = createProcessingAssetLoader(draft());
	loader.start();
	expect(api.downloadResultFile.mock.calls.map((call) => call[1])).toEqual([
		'crops/0.jpg',
		'crops/1.jpg'
	]);
	const selected = loader.load(processingCropSource('run', 'crops/199.jpg'));
	const again = loader.load(processingCropSource('run', 'crops/199.jpg'));
	expect(again).toBe(selected);
	expect(api.downloadResultFile).toHaveBeenCalledTimes(3);
	pending.get('crops/199.jpg')!(new Blob(['selected']));
	expect(await (await selected).text()).toBe('selected');
	expect(await (await loader.load(processingCropSource('run', 'crops/199.jpg'))).text()).toBe(
		'selected'
	);
	expect(api.downloadResultFile).toHaveBeenCalledTimes(3);
	loader.stop();
	pending.get('crops/0.jpg')!(new Blob());
	pending.get('crops/1.jpg')!(new Blob());
});

it('reuses persistent blobs offline and materializes all pending files for review packages', async () => {
	const saved = draft(2);
	saved.processingImports!.node.files['crops/0.jpg'] = new Blob(['cached']);
	api.downloadResultFile.mockResolvedValue(new Blob(['downloaded']));
	const loader = createProcessingAssetLoader(saved);
	await loader.complete();
	expect(api.downloadResultFile).toHaveBeenCalledTimes(1);
	expect(await saved.processingImports!.node.files['crops/0.jpg'].text()).toBe('cached');
	expect(await saved.processingImports!.node.files['crops/1.jpg'].text()).toBe('downloaded');
	expect(saved.processingImports!.node.pendingFiles).toEqual([]);
});

it('allows a failed background download to retry when selected', async () => {
	api.downloadResultFile
		.mockRejectedValueOnce(new Error('Offline'))
		.mockResolvedValue(new Blob(['retry']));
	const loader = createProcessingAssetLoader(draft(1));
	await expect(loader.load(processingCropSource('run', 'crops/0.jpg'), false)).rejects.toThrow(
		'Offline'
	);
	expect(await (await loader.load(processingCropSource('run', 'crops/0.jpg'))).text()).toBe(
		'retry'
	);
});

it('leaves cached model and crop bytes untouched until requested', async () => {
	const saved = draft(0);
	const model = new Blob(['model']);
	const crop = new Blob(['image']);
	const modelRead = vi.spyOn(model, 'arrayBuffer');
	const cropRead = vi.spyOn(crop, 'arrayBuffer');
	saved.processingImports!.node.files = { 'model.glb': model, 'crop.jpg': crop };
	const loader = createProcessingAssetLoader(saved);
	loader.start();
	expect(modelRead).not.toHaveBeenCalled();
	expect(cropRead).not.toHaveBeenCalled();
	await loader.load(processingCropSource('run', 'crop.jpg'));
	expect(cropRead).toHaveBeenCalledOnce();
	expect(api.downloadResultFile).not.toHaveBeenCalled();
});

it('aborts active downloads and ignores late results when leaving the editor', async () => {
	const cache = vi.fn();
	api.downloadResultFile.mockResolvedValue(new Blob(['image']));
	const loader = createProcessingAssetLoader(draft(5), cache);
	loader.start();
	const pending = loader.load(processingCropSource('run', 'crops/0.jpg'));
	loader.stop();
	await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
	expect(api.downloadResultFile).toHaveBeenCalledTimes(2);
	for (const call of api.downloadResultFile.mock.calls) expect(call[2].aborted).toBe(true);
	expect(cache).not.toHaveBeenCalled();
});

it('pauses queued downloads during navigation and can resume after a failed switch', async () => {
	api.downloadResultFile.mockResolvedValue(new Blob(['image']));
	const loader = createProcessingAssetLoader(draft(5));
	loader.start();
	loader.setPaused(true);
	await loader.load(processingCropSource('run', 'crops/0.jpg'));
	await loader.load(processingCropSource('run', 'crops/1.jpg'));
	expect(api.downloadResultFile).toHaveBeenCalledTimes(2);
	loader.setPaused(false);
	await loader.complete();
	expect(api.downloadResultFile).toHaveBeenCalledTimes(5);
});
