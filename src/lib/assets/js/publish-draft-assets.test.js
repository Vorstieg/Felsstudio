// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ writeFile: vi.fn(), writeJson: vi.fn(), get: vi.fn() }));
vi.mock('$lib/api/felslager', () => ({
	...mocks,
	fileUrl: (path) => `https://lager.test/api/fs/${path}`
}));
vi.mock('$lib/state/drafts.svelte', () => ({ draftsState: { get: mocks.get } }));
import { publishDraftModels, publishTopoDocument } from './publish-draft-assets';

beforeEach(() => {
	vi.clearAllMocks();
});

it('uploads a local background and writes a durable URL into the production topo', async () => {
	const blob = new Blob(['image'], { type: 'image/png' });
	const url = URL.createObjectURL(blob);
	const topo = { routes: [], image2D: url };
	try {
		await publishTopoDocument('wall/wall-topo.json', topo);
		expect(mocks.writeFile).toHaveBeenCalledWith(
			'wall/wall-background.png',
			expect.any(Blob),
			'image/png'
		);
		expect(mocks.writeJson).toHaveBeenCalledWith('wall/wall-topo.json', {
			routes: [],
			image2D: 'https://lager.test/api/fs/wall/wall-background.png'
		});
		expect(topo.image2D).toBe(url);
	} finally {
		URL.revokeObjectURL(url);
	}
});

it('uploads custom icons and overlay images as standalone files without mutating the live topo', async () => {
	const iconDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`;
	const overlayBlob = new Blob(['overlay-bytes'], { type: 'image/webp' });
	const overlayUrl = URL.createObjectURL(overlayBlob);
	const topo = {
		routes: [],
		customIcons: [
			{ id: 'custom-star', name: 'Star', icon: iconDataUrl, width: 28, height: 28 },
			{
				id: 'existing-icon',
				name: 'Existing',
				icon: 'https://lager.test/api/fs/wall/wall-icon-existing.png',
				width: 24,
				height: 24
			}
		],
		overlayImages: [
			{
				id: 'overlay/1',
				name: 'Diagram',
				src: overlayUrl,
				position2D: [0.5, 0.5],
				width: 240,
				height: 160,
				placement: 'above'
			},
			{
				id: 'remote-overlay',
				name: 'Remote',
				src: 'https://lager.test/api/fs/wall/wall-overlay-remote.png',
				position2D: [0.2, 0.3],
				width: 120,
				height: 80,
				placement: 'behind'
			}
		]
	};
	try {
		await publishTopoDocument('wall/wall-topo.json', topo);
		expect(mocks.writeFile).toHaveBeenCalledTimes(2);
		expect(mocks.writeFile).toHaveBeenCalledWith(
			'wall/wall-icon-custom-star.svg',
			expect.any(Blob),
			'image/svg+xml'
		);
		expect(mocks.writeFile).toHaveBeenCalledWith(
			'wall/wall-overlay-overlay-1.webp',
			expect.any(Blob),
			'image/webp'
		);
		expect(mocks.writeJson).toHaveBeenCalledWith('wall/wall-topo.json', {
			routes: [],
			customIcons: [
				{
					id: 'custom-star',
					name: 'Star',
					icon: 'https://lager.test/api/fs/wall/wall-icon-custom-star.svg',
					width: 28,
					height: 28
				},
				{
					id: 'existing-icon',
					name: 'Existing',
					icon: 'https://lager.test/api/fs/wall/wall-icon-existing.png',
					width: 24,
					height: 24
				}
			],
			overlayImages: [
				{
					id: 'overlay/1',
					name: 'Diagram',
					src: 'https://lager.test/api/fs/wall/wall-overlay-overlay-1.webp',
					position2D: [0.5, 0.5],
					width: 240,
					height: 160,
					placement: 'above'
				},
				{
					id: 'remote-overlay',
					name: 'Remote',
					src: 'https://lager.test/api/fs/wall/wall-overlay-remote.png',
					position2D: [0.2, 0.3],
					width: 120,
					height: 80,
					placement: 'behind'
				}
			]
		});
		expect(topo.customIcons[0].icon).toBe(iconDataUrl);
		expect(topo.overlayImages[0].src).toBe(overlayUrl);
	} finally {
		URL.revokeObjectURL(overlayUrl);
	}
});

it('publishes a model at its current workspace destination and skips removed documents', async () => {
	const blob = new Blob(['glb']);
	mocks.get.mockResolvedValue({
		contexts: { node: { glbBlob: blob } },
		workspace: { clientId: 'node', modelPath: 'renamed/renamed.glb', childEntries: [] }
	});
	await publishDraftModels('draft');
	expect(mocks.writeFile).toHaveBeenCalledOnce();
	expect(mocks.writeFile).toHaveBeenCalledWith('renamed/renamed.glb', blob, 'model/gltf-binary');
});
