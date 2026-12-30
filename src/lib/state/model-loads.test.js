// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { modelLoads, downloadModel, prepareModel } from './model-loads';

it.each([
	[{ 'content-length': '4' }, 4],
	[{}, null],
	[{ 'content-length': '2', 'content-encoding': 'gzip' }, null]
])('tracks streamed bytes with headers %j', async (headers, total) => {
	let stream;
	const response = new Response(
		new ReadableStream({
			start(controller) {
				stream = controller;
			}
		}),
		{ headers }
	);
	const download = downloadModel(async () => response);
	stream.enqueue(new Uint8Array([0, 1]));
	await vi.waitFor(() =>
		expect(get(modelLoads)[0].download).toEqual({ received: 2, total, retrying: false })
	);
	stream.enqueue(new Uint8Array([2, 3]));
	stream.close();
	expect(new Uint8Array(await (await download).arrayBuffer())).toEqual(
		new Uint8Array([0, 1, 2, 3])
	);
	expect(get(modelLoads)).toEqual([]);
});

it('keeps concurrent loads visible and clears failed downloads and parsing', async () => {
	let finish;
	const parsing = prepareModel(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			})
	);
	const download = downloadModel(async () => new Response(null, { status: 404 }));
	expect(get(modelLoads)).toHaveLength(2);
	await expect(download).rejects.toThrow('404');
	expect(get(modelLoads)).toEqual([{ download: null }]);
	finish();
	await parsing;
	await expect(
		prepareModel(async () => {
			throw new Error('Invalid model');
		})
	).rejects.toThrow('Invalid model');
	expect(get(modelLoads)).toEqual([]);
});
