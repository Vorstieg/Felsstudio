import { createDraftResources, type SharedDraft } from './shared-draft';
import { draftsState } from './drafts.svelte';
import { downloadModel } from '$lib/state/model-loads';

type Handoff = { draft: SharedDraft; session: EditorSession };
// Only populated during client-side navigation. Never restore an unrelated or stale draft.
let handoff: Handoff | undefined;

export function takeEditorSession(id: string | null) {
	if (!handoff || handoff.draft.id !== id) return;
	const next = handoff;
	handoff = undefined;
	return next;
}

/** Resources owned by the open draft, independent of the currently mounted editor. */
export class EditorSession {
	readonly resources = createDraftResources();
	private readonly downloads = new Map<string, Promise<Blob>>();
	private readonly controller = new AbortController();
	private owners = 1;
	private revision = 0;
	private scheduled?: ReturnType<typeof setTimeout>;
	saveError = $state('');

	offer(draft: SharedDraft) {
		const next = { draft, session: this };
		this.owners++;
		handoff?.session.release();
		handoff = next;
		// If routing failed or redirected, nobody took the extra reference.
		return () => {
			if (handoff === next) {
				handoff = undefined;
				this.release();
			}
		};
	}

	modelFile(url: string) {
		const cached = this.downloads.get(url);
		if (cached) return cached;
		const pending = downloadModel(() => fetch(url, { signal: this.controller.signal })).catch(
			(error) => {
				this.downloads.delete(url);
				throw error;
			}
		);
		this.downloads.set(url, pending);
		return pending;
	}

	// Coalesce quick switches and crop arrivals without holding up the next editor.
	schedule(draft: SharedDraft) {
		if (this.scheduled !== undefined) return;
		this.scheduled = setTimeout(() => {
			void this.save(draft).catch(() => {
				// saveError is visible in whichever editor currently owns the draft.
			});
		}, 500);
	}

	async save(draft: SharedDraft) {
		clearTimeout(this.scheduled);
		this.scheduled = undefined;
		const revision = ++this.revision;
		try {
			// The active loader merges each fetched file into this live draft synchronously.
			await draftsState.save(draft, undefined, { mergeCachedFiles: false });
			if (revision === this.revision) this.saveError = '';
		} catch (error) {
			if (revision === this.revision)
				this.saveError = error instanceof Error ? error.message : String(error);
			throw error;
		}
	}

	release() {
		if (--this.owners) return;
		this.controller.abort();
		this.downloads.clear();
		this.resources.release();
	}
}
