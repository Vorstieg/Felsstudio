export type DownloadProgress = { received: number; total: number | null; retrying: boolean };

async function readBlob(response: Response, report?: (progress: DownloadProgress) => void) {
	if (!report || !response.body) return response.blob();
	// Fetch exposes decoded bytes, while Content-Length may count compressed bytes.
	const length = Number(response.headers.get('content-length'));
	const encoding = response.headers.get('content-encoding');
	const total = length > 0 && (!encoding || encoding === 'identity') ? length : null;
	let received = 0;
	let lastUpdate = 0;
	report({ received, total, retrying: false });
	const stream = response.body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				received += chunk.byteLength;
				const now = performance.now();
				if (!lastUpdate || now - lastUpdate >= 100 || received === total) {
					report({ received, total: total && received <= total ? total : null, retrying: false });
					lastUpdate = now;
				}
				controller.enqueue(chunk);
			}
		})
	);
	return new Response(stream, { headers: response.headers }).blob();
}

// A network change can interrupt the body even after fetch resolves with HTTP 200.
// Only use this for GETs. Keep parsing and mutations outside the retry.
export async function downloadBlob(
	getResponse: () => Promise<Response>,
	report?: (progress: DownloadProgress) => void
): Promise<Blob> {
	for (let attempt = 0; ; attempt++) {
		try {
			const response = await getResponse();
			if (!response.ok) throw new Error(`Download failed (${response.status})`);
			return await readBlob(response, report);
		} catch (error) {
			if (!(error instanceof TypeError) || attempt >= 2) throw error;
			report?.({ received: 0, total: null, retrying: true });
			await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
		}
	}
}
