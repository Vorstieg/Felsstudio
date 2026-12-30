import { afterEach, expect, it, vi } from 'vitest';
import { EditorSession, takeEditorSession } from './editor-session.svelte';
import { createDraft } from './shared-draft';

afterEach(() => vi.unstubAllGlobals());

it('shares in-flight model downloads within a session and releases them on last close', async () => {
	const file = new Blob(['model']);
	const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => file });
	vi.stubGlobal('fetch', fetch);
	const session = new EditorSession();
	const draft = createDraft('crag');
	const release = vi.spyOn(session.resources, 'release');
	const first = session.modelFile('wall.glb');
	const finish = session.offer(draft);
	session.release();
	expect(takeEditorSession('another')).toBeUndefined();
	const next = takeEditorSession(draft.id)!;
	finish();
	expect(release).not.toHaveBeenCalled();
	expect(next.session.modelFile('wall.glb')).toBe(first);
	expect(await first).toBe(file);
	expect(fetch).toHaveBeenCalledOnce();
	next.session.release();
	expect(release).toHaveBeenCalledOnce();
	expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
});

it('allows retry after a failed download and cleans up cancelled navigation', async () => {
	const fetch = vi
		.fn()
		.mockResolvedValueOnce({ ok: false, status: 404 })
		.mockResolvedValueOnce({ ok: true, blob: async () => new Blob(['model']) });
	vi.stubGlobal('fetch', fetch);
	const session = new EditorSession();
	await expect(session.modelFile('wall.glb')).rejects.toThrow('404');
	await expect(session.modelFile('wall.glb')).resolves.toBeInstanceOf(Blob);
	const draft = createDraft('crag');
	const finish = session.offer(draft);
	finish();
	expect(takeEditorSession(draft.id)).toBeUndefined();
	session.release();
	expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
});
