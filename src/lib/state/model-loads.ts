import { writable, readonly } from 'svelte/store';
import { downloadBlob, type DownloadProgress } from '$lib/api/download';

type ModelLoad = { download: DownloadProgress | null };
const active = writable<ModelLoad[]>([]);
export const modelLoads = readonly(active);

async function track<T>(load: ModelLoad, work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
	signal?.throwIfAborted();
	const remove = () => active.update((items) => items.filter((item) => item !== load));
	signal?.addEventListener('abort', remove, { once: true });
	active.update((items) => [...items, load]);
	try {
		return await work();
	} finally {
		signal?.removeEventListener('abort', remove);
		remove();
	}
}

export function downloadModel(getResponse: () => Promise<Response>, onProgress?: () => void) {
	const load: ModelLoad = { download: { received: 0, total: null, retrying: false } };
	return track(load, () =>
		downloadBlob(getResponse, (progress) => {
			onProgress?.();
			load.download = progress;
			active.update((items) => [...items]);
		})
	);
}

export function prepareModel<T>(work: () => Promise<T>, signal?: AbortSignal) {
	return track({ download: null }, work, signal);
}
