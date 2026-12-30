import { downloadModel } from '$lib/state/model-loads';
import { downloadBlob } from './download';
import { authState } from './auth.svelte';

const API = (
	import.meta.env.VITE_FELSLAGER_URL || 'https://lager.felsverzeichnis.at/api/fs'
).replace(/\/fs\/?$/, '');
export type ReconstructionEngine = 'odm' | 'meshroom' | 'realityscan';
export type ProcessingStep = 'preparing' | 'reconstructing' | 'detecting' | 'positioning';
export type OptionValue = string | number | null | string[];
export type ProcessingOptions = Partial<Record<ProcessingStep, Record<string, OptionValue>>>;
export type ProcessingControl = {
	type: 'number' | 'integer' | 'string' | 'array';
	default: OptionValue;
	label: string;
	description?: string;
	unit?: string;
	minimum?: number;
	maximum?: number;
	enum?: (string | number)[];
	nullable?: boolean;
	advanced?: boolean;
	engines?: ReconstructionEngine[];
	when?: Record<string, OptionValue>;
	experimentalValues?: (string | number)[];
	advancedValues?: (string | number)[];
};
export type ProcessingControls = { version: number } & Record<
	ProcessingStep,
	Record<string, ProcessingControl>
>;
export type RestartOptions = {
	fromStep: ProcessingStep;
	options?: ProcessingOptions;
	engine?: ReconstructionEngine;
	runBoltDetection?: boolean;
	boltPlacementMethod?: BoltPlacementMethod;
	name?: string;
};
export type BoltPlacementMethod = 'triangle' | 'vertex' | 'multiview';
export type CaptureFile = { path: string; bytes: number };
export type Capture = {
	id: string;
	name: string;
	entryPath: string;
	createdAt: string;
	totalBytes: number;
	imageCount: number;
	uploadedCount?: number;
	files?: CaptureFile[];
	activeJobIds?: string[];
};
export type ProcessingRun = {
	id: string;
	name: string;
	sourceProcessingId?: string;
	startStep?: ProcessingStep;
	availableStartSteps?: ProcessingStep[];
	captureId: string;
	entryPath: string;
	engine: ReconstructionEngine;
	runBoltDetection: boolean;
	boltPlacementMethod?: BoltPlacementMethod;
	options?: ProcessingOptions;
	optionsVersion?: number;
	status: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
	phase: string;
	stage: string;
	progress: number;
	stageCurrent?: number;
	stageTotal?: number;
	createdAt: string;
	startedAt?: string;
	finishedAt?: string;
	cancelRequested?: boolean;
	error?: string;
};
export type ResultManifest = {
	processingId: string;
	captureId: string;
	entryPath: string;
	engine: ReconstructionEngine;
	runBoltDetection: boolean;
	boltPlacementMethod?: BoltPlacementMethod;
	options?: ProcessingOptions;
	optionsVersion?: number;
	files: { path: string; url: string }[];
};
async function request(path: string, init: RequestInit = {}) {
	const response = await fetch(`${API}${path}`, { ...init, credentials: 'include' });
	if (!response.ok) {
		if ([401, 403].includes(response.status)) authState.handleRejection(response.status);
		const data = await response.json().catch(() => ({}));
		throw Object.assign(
			new Error(data.message || data.code || `Request failed (${response.status})`),
			{ code: data.code, status: response.status }
		);
	}
	return response;
}
const json = async <T>(path: string, init?: RequestInit): Promise<T> =>
	(await request(path, init)).json();
const post = (body: unknown): RequestInit => ({
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify(body)
});
const idPath = (kind: string, id: string) => `/${kind}/${encodeURIComponent(id)}`;
const filter = (entryPath?: string) =>
	entryPath ? `?entryPath=${encodeURIComponent(entryPath)}` : '';
export const listCaptures = (entryPath?: string) =>
	json<Capture[]>(`/captures${filter(entryPath)}`);
export const getCapture = (id: string) => json<Capture>(idPath('captures', id));
export const createCapture = (entryPath: string, name: string) =>
	json<Capture>('/captures', post({ entryPath, name }));
export const uploadCaptureFile = (id: string, path: string, file: File) =>
	json<CaptureFile>(`${idPath('captures', id)}/files?path=${encodeURIComponent(path)}`, {
		method: 'PUT',
		headers: { 'Content-Type': file.type || 'application/octet-stream' },
		body: file
	});
export const downloadCaptureFile = async (id: string, path: string) =>
	(await request(`${idPath('captures', id)}/files?path=${encodeURIComponent(path)}`)).blob();
export const deleteCapture = async (id: string) => {
	await request(idPath('captures', id), { method: 'DELETE' });
};
export const listProcessing = (entryPath?: string) =>
	json<ProcessingRun[]>(`/processing${filter(entryPath)}`);
export const getProcessingControls = () => json<ProcessingControls>('/processing/options');
export const getProcessing = (id: string) => json<ProcessingRun>(idPath('processing', id));
export const startProcessing = (
	captureId: string,
	engine: ReconstructionEngine,
	runBoltDetection: boolean,
	name?: string,
	boltPlacementMethod: BoltPlacementMethod = 'triangle',
	options?: ProcessingOptions
) =>
	json<ProcessingRun>(
		'/processing',
		post({
			captureId,
			engine,
			runBoltDetection,
			name,
			...(options ? { options } : { boltPlacementMethod })
		})
	);
export const restartProcessing = (id: string, options: RestartOptions) =>
	json<ProcessingRun>(`${idPath('processing', id)}/runs`, post(options));
export const cancelProcessing = (id: string) =>
	json<ProcessingRun>(`${idPath('processing', id)}/cancel`, { method: 'POST' });
export const deleteProcessing = async (id: string) => {
	await request(idPath('processing', id), { method: 'DELETE' });
};
export const getProcessingResults = (id: string, signal?: AbortSignal) =>
	json<ResultManifest>(`${idPath('processing', id)}/results`, signal ? { signal } : {});
// Construct URLs from manifest paths so credentials never follow an arbitrary manifest URL.
export function downloadResultFile(
	id: string,
	path: string,
	signal?: AbortSignal,
	onProgress?: () => void
) {
	const getResponse = () =>
		request(
			`${idPath('processing', id)}/results/files?path=${encodeURIComponent(path)}`,
			signal ? { signal } : {}
		);
	return /\.glb$/i.test(path) ? downloadModel(getResponse, onProgress) : downloadBlob(getResponse);
}

export type PhotoResult = {
	width: number;
	height: number;
	detections: {
		bbox: [number, number, number, number];
		class: 'bolt' | 'anchor' | 'belay';
		confidence: number;
	}[];
};

export type PhotoFeedbackOutcome = 'accepted' | 'corrected' | 'rejected';

export type PhotoFeedbackItem = {
	outcome: PhotoFeedbackOutcome;
	originalClass: 'bolt' | 'anchor' | 'belay';
	finalClass: 'bolt' | 'belay' | null;
	confidence: number;
	originalBbox: [number, number, number, number];
	finalBbox: [number, number, number, number] | null;
	moved: boolean;
	reclassified: boolean;
};

export type PhotoFeedbackPayload = {
	version: 1;
	license: 'CC0-1.0';
	imageWidth: number;
	imageHeight: number;
	imageSha256?: string;
	sourceKind: 'photo' | 'gap';
	detectionOptions: {
		confidence: number;
		iou: number;
		multiScale: boolean;
	};
	items: PhotoFeedbackItem[];
};

type PhotoJob<T> = Pick<ProcessingRun, 'id' | 'status' | 'progress'> & { result?: T };

function waitForPhoto(signal: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', cancel);
			resolve();
		}, 1000);
		function cancel() {
			clearTimeout(timer);
			reject(signal.reason);
		}
		signal.addEventListener('abort', cancel, { once: true });
	});
}

export function detectPhoto(
	source: string | Blob,
	options: { confidence: number; iou: number; multiScale: boolean },
	signal: AbortSignal,
	onProgress: (job: PhotoJob<PhotoResult>) => void
): Promise<PhotoResult> {
	const params = new URLSearchParams({
		confidence: String(options.confidence),
		iou: String(options.iou),
		multiScale: String(options.multiScale)
	});
	return processPhoto(source, params, signal, onProgress);
}

async function computeBlobSha256(blob: Blob): Promise<string | undefined> {
	try {
		if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
		const raw =
			typeof blob.arrayBuffer === 'function'
				? await blob.arrayBuffer()
				: await new Response(blob).arrayBuffer();
		const bytes = new Uint8Array(raw);
		const digest = await crypto.subtle.digest('SHA-256', bytes);
		return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
	} catch {
		return undefined;
	}
}

export async function submitPhotoFeedback(
	source: string | Blob,
	payload: PhotoFeedbackPayload,
	signal?: AbortSignal
): Promise<{ id?: string }> {
	let body: Blob;
	if (typeof source === 'string') {
		const image = await fetch(source, { signal });
		if (!image.ok) throw new Error('Photo could not be loaded');
		body = await image.blob();
	} else {
		body = source;
	}
	const imageSha256 = payload.imageSha256 ?? (await computeBlobSha256(body));
	const metadata: PhotoFeedbackPayload = imageSha256 ? { ...payload, imageSha256 } : payload;
	const form = new FormData();
	form.append('metadata', JSON.stringify(metadata));
	const ext = body.type === 'image/png' ? 'png' : body.type === 'image/webp' ? 'webp' : 'jpg';
	form.append('image', body, `photo.${ext}`);
	const response = await request('/processing/photos/feedback', {
		method: 'POST',
		body: form,
		signal
	});
	if (response.status === 204) return {};
	return response.json().catch(() => ({}));
}

export function segmentPhoto(
	source: string,
	points: [number, number, number][],
	signal: AbortSignal
) {
	return processPhoto<{ width: number; height: number; outline: [number, number][] }>(
		source,
		new URLSearchParams({ points: JSON.stringify(points) }),
		signal
	);
}

export type PhotoStructureGuide = { width: number; height: number; data: string };
export type PhotoStructuresResult = {
	width: number;
	height: number;
	lines: [number, number][][];
	guide?: PhotoStructureGuide;
};

export function detectPhotoStructures(
	source: string | Blob,
	signal: AbortSignal,
	onProgress?: (job: PhotoJob<PhotoStructuresResult>) => void
): Promise<PhotoStructuresResult> {
	return processPhoto<PhotoStructuresResult>(
		source,
		new URLSearchParams({ mode: 'structures' }),
		signal,
		onProgress
	);
}

export type StitchMode = 'auto' | 'panorama' | 'scans';
export type StitchResult = {
	width: number;
	height: number;
	count: number;
	detections?: PhotoResult['detections'];
	blob: Blob;
};

export async function stitchPhotos(
	files: Blob[],
	options: {
		stitchMode?: StitchMode;
		maxDimension?: number;
		detectBolts?: boolean;
		confidence?: number;
	},
	signal: AbortSignal,
	onProgress?: (info: { stage: string; progress: number }) => void
): Promise<StitchResult> {
	if (files.length < 2) throw new Error('At least two photos are required');
	const stitchMode = options.stitchMode ?? 'auto';
	const maxDimension = options.maxDimension ?? 6000;
	const payload: Record<string, unknown> = { stitchMode, maxDimension };
	if (options.detectBolts) {
		payload.detectBolts = true;
		if (options.confidence !== undefined) payload.confidence = options.confidence;
	}
	const base = '/processing/photos';
	type StitchJobPayload = {
		width: number;
		height: number;
		count: number;
		detections?: PhotoResult['detections'];
	};
	const created = await json<PhotoJob<StitchJobPayload>>(`${base}/stitch`, {
		...post(payload),
		signal
	});
	const path = `${base}/${encodeURIComponent(created.id)}`;
	let job = created;
	try {
		for (let i = 0; i < files.length; i++) {
			signal.throwIfAborted();
			const file = files[i];
			const type = ['image/jpeg', 'image/webp', 'image/png'].includes(file.type)
				? file.type
				: 'image/jpeg';
			await request(`${base}/stitch/${encodeURIComponent(created.id)}/files/${i}`, {
				method: 'PUT',
				headers: { 'Content-Type': type },
				body: file,
				signal
			});
			onProgress?.({ stage: 'uploading', progress: Math.round(((i + 1) / files.length) * 35) });
		}
		job = await json<PhotoJob<StitchJobPayload>>(
			`${base}/stitch/${encodeURIComponent(created.id)}/start`,
			{ method: 'POST', signal }
		);
		while (job.status === 'queued' || job.status === 'processing') {
			onProgress?.({ stage: job.status, progress: 35 + Math.round((job.progress || 0) * 0.6) });
			signal.throwIfAborted();
			await waitForPhoto(signal);
			job = await json<PhotoJob<StitchJobPayload>>(path, {
				signal
			});
		}
		if (job.status !== 'completed' || !job.result) throw new Error('Photo stitching failed');
		onProgress?.({ stage: 'downloading', progress: 98 });
		const blob = await (await request(`${path}/image`, { signal })).blob();
		onProgress?.({ stage: 'completed', progress: 100 });
		return { ...job.result, blob };
	} finally {
		if (job.status === 'queued' || job.status === 'processing') {
			void request(path + '/cancel', { method: 'POST', keepalive: true }).catch(() => {});
		} else {
			void request(path, { method: 'DELETE', keepalive: true }).catch(() => {});
		}
	}
}

async function processPhoto<T>(
	source: string | Blob,
	params: URLSearchParams,
	signal: AbortSignal,
	onProgress?: (job: PhotoJob<T>) => void
): Promise<T> {
	let body: Blob;
	if (typeof source === 'string') {
		const image = await fetch(source, { signal });
		if (!image.ok) throw new Error('Photo could not be loaded');
		body = await image.blob();
	} else body = source;
	if (!['image/jpeg', 'image/webp', 'image/png'].includes(body.type))
		throw new Error('Unsupported photo type');
	const base = '/processing/photos';
	const created = await json<PhotoJob<T>>(`${base}?${params}`, { method: 'POST', body, signal });
	const path = `${base}/${encodeURIComponent(created.id)}`;
	let job = created;
	try {
		while (job.status === 'queued' || job.status === 'processing') {
			onProgress?.(job);
			signal.throwIfAborted();
			await waitForPhoto(signal);
			job = await json<PhotoJob<T>>(path, { signal });
		}
		if (job.status !== 'completed' || !job.result) throw new Error('Photo processing failed');
		return job.result;
	} finally {
		// Interrupt running work on cancellation, teardown or polling failure.
		if (job.status === 'queued' || job.status === 'processing') {
			void request(path + '/cancel', { method: 'POST', keepalive: true }).catch(() => {});
		} else {
			void request(path, { method: 'DELETE', keepalive: true }).catch(() => {});
		}
	}
}
