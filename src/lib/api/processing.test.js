import { beforeEach, expect, it, vi } from 'vitest';
const auth = vi.hoisted(() => ({ handleRejection: vi.fn() }));
vi.mock('./auth.svelte', () => ({ authState: auth }));
import {
	detectPhoto,
	detectPhotoStructures,
	segmentPhoto,
	stitchPhotos,
	submitPhotoFeedback,
	uploadCaptureFile,
	getProcessingControls,
	restartProcessing,
	startProcessing,
	deleteProcessing,
	downloadResultFile
} from './processing';
beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal(
		'fetch',
		vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({}),
			blob: async () => new Blob(['result'])
		})
	);
});
it('uploads unchanged originals with encoded relative paths and cookies', async () => {
	const file = new File(['video bytes'], 'flight.mp4');
	await uploadCaptureFile('capture', 'flight one/video.mp4', file);
	expect(fetch).toHaveBeenCalledWith(
		expect.stringContaining('/api/captures/capture/files?path=flight%20one%2Fvideo.mp4'),
		expect.objectContaining({ credentials: 'include', method: 'PUT', body: file })
	);
});
it('queues runs from captures without publishing paths or upload counts', async () => {
	await startProcessing('capture', 'meshroom', false, 'Wall');
	expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
		captureId: 'capture',
		engine: 'meshroom',
		runBoltDetection: false,
		name: 'Wall',
		boltPlacementMethod: 'triangle'
	});
});
it('accepts empty deletion responses', async () => {
	fetch.mockResolvedValue({ ok: true, status: 204 });
	await expect(deleteProcessing('run')).resolves.toBeUndefined();
});
it('downloads results privately', async () => {
	await downloadResultFile('run', 'crops/a b.jpg');
	expect(fetch).toHaveBeenCalledWith(
		expect.stringContaining('/processing/run/results/files?path=crops%2Fa%20b.jpg'),
		{ credentials: 'include' }
	);
});
it('reports session expiry without replaying requests', async () => {
	fetch.mockResolvedValue({
		ok: false,
		status: 401,
		json: async () => ({ code: 'AUTH_REQUIRED' })
	});
	await expect(startProcessing('capture', 'odm', true)).rejects.toMatchObject({
		code: 'AUTH_REQUIRED',
		status: 401
	});
	expect(auth.handleRejection).toHaveBeenCalledWith(401);
	expect(fetch).toHaveBeenCalledOnce();
});

it.each(['triangle', 'vertex', 'multiview'])(
	'submits %s bolt placement to Felslager',
	async (method) => {
		await startProcessing('capture', 'odm', true, undefined, method);
		expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
			boltPlacementMethod: method,
			runBoltDetection: true
		});
	}
);

it.each(['preparing', 'reconstructing', 'detecting', 'positioning'])(
	'restarts from %s with inherited options',
	async (fromStep) => {
		await restartProcessing('source run', { fromStep, boltPlacementMethod: 'multiview' });
		expect(fetch).toHaveBeenCalledWith(
			expect.stringContaining('/processing/source%20run/runs'),
			expect.objectContaining({ credentials: 'include', method: 'POST' })
		);
		expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
			fromStep,
			boltPlacementMethod: 'multiview'
		});
	}
);

it('passes explicit reconstruction restart options to the new run endpoint', async () => {
	const options = {
		fromStep: 'reconstructing',
		engine: 'realityscan',
		runBoltDetection: false,
		name: 'Retry reconstruction'
	};
	await restartProcessing('failed-run', options);
	expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(options);
});

it('sends structured step options without the legacy placement alias', async () => {
	const options = {
		preparing: { videoFrameIntervalSeconds: 2 },
		positioning: { method: 'multiview', minViews: 5 }
	};
	await startProcessing('capture', 'odm', true, 'Wall', undefined, options);
	expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
		captureId: 'capture',
		engine: 'odm',
		runBoltDetection: true,
		name: 'Wall',
		options
	});
});

it('loads processing control metadata with the session cookie', async () => {
	await getProcessingControls();
	expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/processing/options'), {
		credentials: 'include'
	});
});

const settings = { confidence: 0.35, iou: 0.5, multiScale: true };
function mockPhoto() {
	const image = new Blob(['original'], { type: 'image/jpeg' });
	fetch
		.mockResolvedValueOnce({ ok: true, blob: async () => image })
		.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'job', status: 'queued' }) });
	return image;
}

it('uploads the original bytes with thresholds and cancels pending photo detection', async () => {
	const image = mockPhoto();
	const controller = new AbortController();
	const task = detectPhoto('blob:source', settings, controller.signal, () =>
		queueMicrotask(() => controller.abort())
	);
	await expect(task).rejects.toMatchObject({ name: 'AbortError' });
	expect(fetch).toHaveBeenNthCalledWith(
		2,
		expect.stringContaining('/processing/photos?confidence=0.35&iou=0.5&multiScale=true'),
		expect.objectContaining({ body: image, method: 'POST', credentials: 'include' })
	);
	expect(fetch).toHaveBeenLastCalledWith(
		expect.stringContaining('/processing/photos/job/cancel'),
		expect.objectContaining({ method: 'POST' })
	);
});

it.each(['completed', 'failed'])(
	'deletes %s photo jobs after review data is read',
	async (status) => {
		vi.useFakeTimers();
		try {
			mockPhoto();
			const result = { width: 32, height: 48, detections: [] };
			fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ status, result }) });
			const task = detectPhoto('blob:source', settings, new AbortController().signal, vi.fn());
			const assertion =
				status === 'completed'
					? expect(task).resolves.toEqual(result)
					: expect(task).rejects.toThrow();
			await vi.advanceTimersByTimeAsync(1000);
			await assertion;
			expect(fetch).toHaveBeenLastCalledWith(
				expect.stringContaining('/processing/photos/job'),
				expect.objectContaining({ method: 'DELETE' })
			);
		} finally {
			vi.useRealTimers();
		}
	}
);

it('sends positive and negative segmentation prompts on a photo job', async () => {
	const points = [
		[0.125, 0.5, 1],
		[0.25, 0.75, 0]
	];
	mockPhoto();
	const controller = new AbortController();
	const task = segmentPhoto('blob:source', points, controller.signal);
	await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
	controller.abort();
	await expect(task).rejects.toMatchObject({ name: 'AbortError' });
	const url = new URL(fetch.mock.calls[1][0], 'http://localhost');
	expect(url.searchParams.get('points')).toBe(JSON.stringify(points));
	expect(url.searchParams.has('confidence')).toBe(false);
});

it('requests depth structure detection with mode=structures on a photo job', async () => {
	mockPhoto();
	const controller = new AbortController();
	const task = detectPhotoStructures('blob:source', controller.signal);
	await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
	controller.abort();
	await expect(task).rejects.toMatchObject({ name: 'AbortError' });
	const url = new URL(fetch.mock.calls[1][0], 'http://localhost');
	expect(url.searchParams.get('mode')).toBe('structures');
	expect(url.searchParams.has('points')).toBe(false);
});

it('uploads multiple photos to stitch, downloads the stitched JPEG, and deletes the job', async () => {
	const stitchedBlob = new Blob(['jpeg-bytes'], { type: 'image/jpeg' });
	fetch
		.mockResolvedValueOnce({
			ok: true,
			json: async () => ({ id: 'stitch-1', status: 'uploading' })
		})
		.mockResolvedValueOnce({ ok: true, status: 204 })
		.mockResolvedValueOnce({ ok: true, status: 204 })
		.mockResolvedValueOnce({
			ok: true,
			json: async () => ({
				id: 'stitch-1',
				status: 'completed',
				progress: 100,
				result: { width: 2400, height: 1200, count: 2 }
			})
		})
		.mockResolvedValueOnce({ ok: true, blob: async () => stitchedBlob })
		.mockResolvedValueOnce({ ok: true, status: 204 });

	const files = [new Blob(['a'], { type: 'image/jpeg' }), new Blob(['b'], { type: 'image/png' })];
	const res = await stitchPhotos(files, { stitchMode: 'auto' }, new AbortController().signal);
	expect(res).toEqual({ width: 2400, height: 1200, count: 2, blob: stitchedBlob });
	expect(fetch.mock.calls[0][0]).toContain('/processing/photos/stitch');
	expect(fetch.mock.calls[1][0]).toContain('/processing/photos/stitch/stitch-1/files/0');
	expect(fetch.mock.calls[2][0]).toContain('/processing/photos/stitch/stitch-1/files/1');
	expect(fetch.mock.calls[3][0]).toContain('/processing/photos/stitch/stitch-1/start');
	expect(fetch.mock.calls[4][0]).toContain('/processing/photos/stitch-1/image');
	expect(fetch.mock.calls[5][1]).toMatchObject({ method: 'DELETE' });
});

it('submits photo bolt feedback as multipart FormData with image hash and CC0 license', async () => {
	fetch.mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ id: 'fb-1' }) });
	const blob = new Blob(['jpeg-bytes'], { type: 'image/jpeg' });
	const payload = {
		version: 1,
		license: 'CC0-1.0',
		imageWidth: 4000,
		imageHeight: 3000,
		sourceKind: 'photo',
		detectionOptions: { confidence: 0.3, iou: 0.5, multiScale: false },
		items: [
			{
				outcome: 'rejected',
				originalClass: 'bolt',
				finalClass: null,
				confidence: 0.42,
				originalBbox: [100, 200, 140, 240],
				finalBbox: null,
				moved: false,
				reclassified: false
			}
		]
	};

	const res = await submitPhotoFeedback(blob, payload);
	expect(res).toEqual({ id: 'fb-1' });
	expect(fetch).toHaveBeenCalledOnce();
	expect(fetch.mock.calls[0][0]).toContain('/processing/photos/feedback');
	expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'include' });
	const form = fetch.mock.calls[0][1].body;
	expect(form).toBeInstanceOf(FormData);
	const sentMeta = JSON.parse(form.get('metadata'));
	expect(sentMeta).toMatchObject({
		version: 1,
		license: 'CC0-1.0',
		imageWidth: 4000,
		imageHeight: 3000,
		items: payload.items
	});
	expect(sentMeta.imageSha256).toMatch(/^[a-f0-9]{64}$/);
	expect(form.get('image')).toBeTruthy();
});

it('restarts an interrupted result body after HTTP 200', async () => {
	vi.useFakeTimers();
	try {
		fetch.mockResolvedValueOnce({
			ok: true,
			status: 200,
			blob: async () => {
				throw new TypeError('Failed to fetch');
			}
		});
		const download = downloadResultFile('run', 'model.glb');
		await vi.runAllTimersAsync();
		expect((await download).size).toBe(6);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(fetch.mock.calls[1]).toEqual(fetch.mock.calls[0]);
	} finally {
		vi.useRealTimers();
	}
});

it('limits network retries and leaves HTTP failures alone', async () => {
	vi.useFakeTimers();
	try {
		fetch.mockRejectedValue(new TypeError('Failed to fetch'));
		const failed = expect(downloadResultFile('run', 'model.glb')).rejects.toThrow(
			'Failed to fetch'
		);
		await vi.runAllTimersAsync();
		await failed;
		expect(fetch).toHaveBeenCalledTimes(3);
		fetch.mockClear().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
		await expect(downloadResultFile('run', 'model.glb')).rejects.toMatchObject({ status: 404 });
		expect(fetch).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
});
