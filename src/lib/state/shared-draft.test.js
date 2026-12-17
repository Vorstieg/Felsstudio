// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createDraft, draftNode, encodeDraft, createDraftResources } from './shared-draft';
afterEach(() => vi.unstubAllGlobals());
it('encodes only explicit media fields and restores previews without changing stored data', async () => {
	const fetch = vi.fn(async () => new Response(new Blob(['image'], { type: 'image/png' })));
	vi.stubGlobal('fetch', fetch);
	const draft = createDraft('2d');
	draftNode(draft).topo = {
		routes: [],
		image2D: 'blob:background',
		description: 'blob:literal-text'
	};
	draft.contexts[draft.activeNodeId] = {
		glbBlob: new Blob(['model']),
		clustering: {
			rawHits: [],
			cropsMap: { a: 'blob:crop', b: 'blob:crop', remote: 'https://example.test/image' }
		}
	};
	const stored = await encodeDraft(draft);
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(stored.workspace.topo.image2D).toBeNull();
	expect(stored.workspace.topo.description).toBe('blob:literal-text');
	const resources = createDraftResources();
	const restored = resources.restore(stored);
	expect(restored.workspace.topo.image2D).toMatch(/^blob:/);
	expect(restored.contexts[draft.activeNodeId].clustering.cropsMap.a).toMatch(/^blob:/);
	expect(restored.contexts[draft.activeNodeId].clustering.cropsMap.remote).toBe(
		'https://example.test/image'
	);
	expect(await restored.contexts[draft.activeNodeId].glbBlob.text()).toBe('model');
	expect(stored.workspace.topo.image2D).toBeNull();
	resources.release();
});
it('encodes and restores custom icon and overlay image blobs while leaving remote URLs intact', async () => {
	const fetch = vi.fn(async (url) => {
		if (String(url).includes('svg')) {
			return new Response(new Blob(['<svg/>'], { type: 'image/svg+xml' }));
		}
		return new Response(new Blob(['overlay'], { type: 'image/webp' }));
	});
	vi.stubGlobal('fetch', fetch);
	const draft = createDraft('2d');
	draftNode(draft).topo = {
		routes: [],
		customIcons: [
			{
				id: 'custom-star',
				name: 'Star',
				icon: 'data:image/svg+xml;base64,PHN2Zy8+',
				width: 28,
				height: 28
			},
			{
				id: 'remote-icon',
				name: 'Remote',
				icon: 'https://lager.test/api/fs/wall/wall-icon-remote.svg',
				width: 24,
				height: 24
			}
		],
		overlayImages: [
			{
				id: 'overlay-1',
				name: 'Inset',
				src: 'blob:overlay-1',
				position2D: [0.5, 0.5],
				width: 200,
				height: 120,
				placement: 'above'
			},
			{
				id: 'overlay-remote',
				name: 'Published',
				src: 'https://lager.test/api/fs/wall/wall-overlay-published.png',
				position2D: [0.2, 0.2],
				width: 100,
				height: 100,
				placement: 'behind'
			}
		]
	};
	const stored = await encodeDraft(draft);
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(stored.workspace.topo.customIcons[0].icon).toBe('');
	expect(stored.workspace.topo.customIcons[1].icon).toBe(
		'https://lager.test/api/fs/wall/wall-icon-remote.svg'
	);
	expect(stored.workspace.topo.overlayImages[0].src).toBe('');
	expect(stored.workspace.topo.overlayImages[1].src).toBe(
		'https://lager.test/api/fs/wall/wall-overlay-published.png'
	);
	expect(await stored.media[draft.activeNodeId].customIcons['custom-star'].text()).toBe('<svg/>');
	expect(await stored.media[draft.activeNodeId].overlayImages['overlay-1'].text()).toBe('overlay');

	const resources = createDraftResources();
	const restored = resources.restore(stored);
	expect(restored.workspace.topo.customIcons[0].icon).toMatch(/^blob:/);
	expect(restored.workspace.topo.customIcons[1].icon).toBe(
		'https://lager.test/api/fs/wall/wall-icon-remote.svg'
	);
	expect(restored.workspace.topo.overlayImages[0].src).toMatch(/^blob:/);
	expect(restored.workspace.topo.overlayImages[1].src).toBe(
		'https://lager.test/api/fs/wall/wall-overlay-published.png'
	);
	expect(stored.workspace.topo.customIcons[0].icon).toBe('');
	expect(stored.workspace.topo.overlayImages[0].src).toBe('');
	resources.release();
});

it('rejects expired resources without silently dropping uploads', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new Error('Expired asset');
		})
	);
	const draft = createDraft('2d');
	draft.workspace.topo = { routes: [], image2D: 'blob:expired' };
	await expect(encodeDraft(draft)).rejects.toThrow('Expired asset');
});
