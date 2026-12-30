import { EditorSession, takeEditorSession } from '$lib/state/editor-session.svelte';
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { createProcessingAssetLoader } from '$lib/assets/js/processing-assets';
import { getContext, onMount, setContext } from 'svelte';
import { beforeNavigate, goto } from '$app/navigation';
import { base } from '$app/paths';
import { draftsState } from '$lib/state/drafts.svelte';
import {
	createDraft,
	draftNode,
	workspaceNodes,
	type EditorMode,
	type SharedDraft
} from '$lib/state/shared-draft';
import { workspaceNodeDocumentPaths, workspaceNodePath } from '$lib/assets/js/workspace-paths';
import { loadCragEditorEntry } from '$lib/assets/js/load-crag-editor-entry';
import { fileUrl } from '$lib/api/felslager';
import { initializeIdCounters } from '$lib/assets/js/id-utils';
import { loadGlbIntoEditorState } from '$lib/assets/js/gltf-loader';
import { validateWorkspaceHierarchy } from '$lib/state/crag-session.svelte';
import {
	summarizeReviewSubmission,
	type ReviewSubmissionPreview
} from './review-submission-summary';
import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte';
import type { FelsEntryWorkspace, CragEditorSession } from '$lib/types/crag';

export type TrackReviewPreparation = {
	autoFinalizedTrack: boolean;
	blockedMessage?: string;
	discardTrack?: () => void;
};

export type DraftAdapter = {
	load(draft: SharedDraft, session?: EditorSession): void | Promise<void>;
	capture(draft: SharedDraft): void;
	signature(): unknown;
	dispose?(): void;
};
export function topoDraftAdapter(
	editor: ReturnType<typeof createTopo2DEditorState>,
	mode: '2d' | '3d'
): DraftAdapter {
	return {
		async load(draft, session) {
			const node = draftNode(draft);
			const context = draft.contexts[node.clientId!] || {};
			const paths = draft.placed ? workspaceNodeDocumentPaths(node) : null;
			node.topo ||= { routes: [] };
			if (!node.topo.image2D) {
				const names = [
					`${node.entry?.properties.name}.jpg`,
					`${node.entry?.properties.name}.png`,
					'topo.jpg'
				];
				const image = (node.auxiliaryFiles || []).find((path) =>
					names.includes(path.split('/').at(-1)!)
				);
				if (image) node.topo.image2D = fileUrl(image);
			}
			let model = context.glbBlob;
			if (!model && mode === '3d' && node.modelPath) {
				const url = fileUrl(node.modelSourcePath || node.modelPath);
				if (!session) throw new Error(get(_)('editor.error_could_not_load_the_entry_model'));
				model = await session.modelFile(url);
			}
			editor.loadSession({
				...context,
				topo: node.topo,
				editorMode: mode,
				name: context.name || node.entry?.properties.name || draft.name,
				glbBlob: model,
				topoFileName: paths?.topo,
				entryPath: paths?.topo.replace(/-topo\.json$/, ''),
				has3DTopoAvailable: !!model || !!node.modelPath
			});
			if (model && !context.modelOffset && mode === '3d')
				await loadGlbIntoEditorState(model, editor);
			initializeIdCounters(editor.topo);
		},
		capture(draft) {
			const node = draftNode(draft);
			node.topo = editor.getSaveSnapshot() as FelsEntryWorkspace['topo'];
			const {
				topo: _topo,
				entryPath: _path,
				topoFileName: _file,
				editorMode: _mode,
				...context
			} = editor.getSaveSession();
			draft.contexts[node.clientId!] = context;
			draft.name = context.name || node.entry?.properties.name || 'Unnamed draft';
			const path = workspaceNodeDocumentPaths(node).topo;
			if (!node.dirtyPaths.includes(path)) node.dirtyPaths.push(path);
		},
		dispose() {
			if (editor.transient.modelUrl) URL.revokeObjectURL(editor.transient.modelUrl);
		},
		signature: () =>
			JSON.stringify({
				...editor.getSaveSession(),
				topo: editor.getSaveSnapshot(),
				modelRevision: editor.transient.modelRevision
			})
	};
}
export function cragDraftAdapter(editor: CragEditorSession): DraftAdapter {
	return {
		load(draft) {
			editor.reset();
			editor.workspace = draft.workspace;
			const path = workspaceNodePath(draftNode(draft));
			editor.activeWorkspaceEntryPath = path;
			editor.activeMetadataTarget =
				draft.lastEditor === 'crag' ? draft.activeMetadataTarget || path : path;
			for (const node of workspaceNodes(draft.workspace))
				for (const image of [...(node.pendingImages || [])])
					if (image) editor.addPendingImage(node, image);
		},
		capture(draft) {
			draft.workspace = editor.workspace!;
			for (const node of workspaceNodes(draft.workspace)) {
				node.clientId ||= crypto.randomUUID();
				if (draft.contexts[node.clientId])
					draft.contexts[node.clientId].name = node.entry?.properties.name;
			}
			draft.activeNodeId = editor.getActiveWorkspaceEntry()!.clientId!;
			draft.activeMetadataTarget = editor.activeMetadataTarget;
			draft.name = editor.getActiveEntry()?.properties.name || 'Unnamed draft';
			draft.placed = true;
		},
		signature: () =>
			JSON.stringify({
				workspace: editor.workspace,
				active: editor.activeWorkspaceEntryPath,
				metadata: editor.activeMetadataTarget
			})
	};
}

/** One lifecycle for every editing surface, including model upload. */
export function useDraftEditor({
	mode,
	adapter,
	entryPath,
	resume = mode !== 'crag',
	loadProcessingAssets = false,
	onReady,
	beforeReview,
	prepareTrackForReview
}: {
	mode: EditorMode;
	adapter: DraftAdapter;
	entryPath?: string | null;
	resume?: boolean;
	loadProcessingAssets?: boolean;
	onReady?: () => void | Promise<void>;
	beforeReview?: () => void;
	prepareTrackForReview?: () => TrackReviewPreparation;
}) {
	let draft = $state<SharedDraft | null>(null);
	let contextRevision = $state(0);
	let ready = $state(false);
	let error = $state('');
	let navigating = $state(false);
	let reviewing = $state(false);
	let bypass = false;
	let timeout: ReturnType<typeof setTimeout> | undefined;
	let session = $state.raw(new EditorSession());
	let assetLoader: ReturnType<typeof createProcessingAssetLoader> | undefined;
	let assetFrame: number | undefined;
	const fail = (cause: unknown) => {
		error = cause instanceof Error ? cause.message : String(cause);
	};
	function capture() {
		clearTimeout(timeout);
		if (!ready || !draft) throw new Error(get(_)('editor.error_draft_is_still_loading'));
		adapter.capture(draft);
		draft.lastEditor = mode;
		return draft;
	}
	async function flush() {
		await session.save(capture());
		error = '';
	}
	const controller = {
		mode,
		modelFile(url: string) {
			return session.modelFile(url);
		},
		loadProcessingCrop(source: string) {
			return (
				assetLoader?.load(source) ||
				Promise.reject(new Error(get(_)('editor.error_images_are_still_loading')))
			);
		},
		get entryPath() {
			return draft ? workspaceNodePath(draftNode(draft)) : null;
		},
		get id() {
			return draft?.id || null;
		},
		get name() {
			return draft?.name || '';
		},
		get nodeId() {
			return draft?.activeNodeId || null;
		},
		get ready() {
			return ready;
		},
		get error() {
			return error || session.saveError;
		},
		get busy() {
			return navigating || reviewing;
		},
		get reviewId() {
			return draft?.reviewId;
		},
		get reviewProductionSaved() {
			return draft?.reviewProductionSaved || false;
		},
		async previewReview(): Promise<{
			preview: ReviewSubmissionPreview;
			discardTrack?: () => void;
		}> {
			if (!ready || !draft) throw new Error(get(_)('editor.error_draft_is_still_loading'));
			const trackPrep = prepareTrackForReview?.() || { autoFinalizedTrack: false };
			if (!trackPrep.blockedMessage) {
				await flush();
			} else {
				adapter.capture(draft);
			}
			const stored = (await draftsState.get(draft.id)) || draft;
			const hierarchyErrors = validateWorkspaceHierarchy(stored.workspace);
			let actions: Awaited<
				ReturnType<typeof import('$lib/assets/js/review-package').reviewActions>
			> = [];
			if (hierarchyErrors.length === 0 && !trackPrep.blockedMessage) {
				const { reviewActions } = await import('$lib/assets/js/review-package');
				actions = await reviewActions(stored);
			}
			return {
				preview: summarizeReviewSubmission({
					draft: stored,
					actions,
					hierarchyErrors,
					autoFinalizedTrack: trackPrep.autoFinalizedTrack,
					trackBlockedMessage: trackPrep.blockedMessage
				}),
				discardTrack: trackPrep.discardTrack
			};
		},
		async submitReview() {
			if (reviewing) return;
			reviewing = true;
			try {
				beforeReview?.();
				await flush();
				const { createReviewPackage } = await import('$lib/assets/js/review-package');
				const { submitReview } = await import('$lib/api/reviews');
				return await submitReview(await createReviewPackage((await draftsState.get(draft!.id))!));
			} finally {
				reviewing = false;
			}
		},
		async publishReview() {
			if (reviewing) return false;
			reviewing = true;
			try {
				// A cleanup retry must not recapture or republish subsequent editor changes.
				if (!draft?.reviewProductionSaved) {
					beforeReview?.();
					await flush();
				}
				const { publishReview } = await import('$lib/assets/js/publish-review');
				const saved = session.resources.restore((await draftsState.get(draft!.id))!);
				try {
					return await publishReview(saved, () => draftsState.save(saved));
				} finally {
					draft = saved;
					await adapter.load(draft, session);
					await draftsState.save(draft);
				}
			} finally {
				reviewing = false;
			}
		},
		flush,
		get contextRevision() {
			return contextRevision;
		},
		getNodeContext(nodeId: string | null | undefined) {
			if (!draft || !nodeId) return null;
			return draft.contexts[nodeId] || null;
		},
		patchNodeContext(
			nodeId: string | null | undefined,
			patch: Partial<SharedDraft['contexts'][string]>
		) {
			if (!draft || !nodeId) return;
			draft.contexts[nodeId] = {
				...(draft.contexts[nodeId] || {}),
				...patch
			};
			contextRevision += 1;
		},
		href(route: string) {
			adapter.capture(draft!);
			return `${base}/${route}?draft=${encodeURIComponent(draft!.id)}`;
		}
	};
	onMount(() => {
		let disposed = false;
		void (async () => {
			const url = new URL(window.location.href);
			let id = url.searchParams.get('draft');
			if (!id && !entryPath && resume) {
				await draftsState.load();
				id = draftsState.drafts.find((item) => item.lastEditor === mode)?.id || null;
			}
			const incoming = takeEditorSession(id);
			if (incoming) {
				session.release();
				session = incoming.session;
				draft = incoming.draft;
			} else {
				const source = !id && entryPath ? await loadCragEditorEntry(entryPath) : null;
				if (entryPath && !id && !source) throw new Error(get(_)('editor.error_entry_not_found'));
				const stored = id ? await draftsState.get(id) : null;
				if (id && !stored) throw new Error(get(_)('editor.error_draft_not_found'));
				if (disposed) return;
				draft = stored ? session.resources.restore(stored) : createDraft(mode, source);
			}

			await adapter.load(draft, session);
			if (disposed) return;
			// Only the 3D hit inspector needs the processing images.
			if (loadProcessingAssets) {
				assetLoader = createProcessingAssetLoader(draft, (nodeId, files) => {
					const result = draft?.processingImports?.[nodeId];
					if (!draft || !result) return;
					Object.assign(result.files, files);
					result.pendingFiles = result.pendingFiles?.filter((path) => !result.files[path]);
					session.schedule(draft);
				});
			}
			ready = true;
			if (!id) await flush();
			url.searchParams.set('draft', draft.id);
			url.searchParams.delete('node');
			window.history.replaceState(window.history.state, '', url);
			await onReady?.();
			if (!assetLoader || disposed) return;
			// Keep flight telemetry available offline. CropImage requests individual
			// detection images only when selected or visible in the inspector.
			assetFrame = requestAnimationFrame(() => {
				if (disposed) return;
				assetFrame = requestAnimationFrame(() => {
					if (!disposed) assetLoader?.start((path) => path.startsWith('telemetry/'));
				});
			});
		})().catch(fail);
		const onHide = () => {
			if (ready && !reviewing && document.visibilityState === 'hidden') void flush().catch(fail);
		};
		document.addEventListener('visibilitychange', onHide);
		window.addEventListener('pagehide', onHide);
		return () => {
			disposed = true;
			if (assetFrame !== undefined) cancelAnimationFrame(assetFrame);
			assetLoader?.stop();
			clearTimeout(timeout);
			adapter.dispose?.();
			session.release();
			document.removeEventListener('visibilitychange', onHide);
			window.removeEventListener('pagehide', onHide);
		};
	});
	$effect(() => {
		if (!ready || reviewing) {
			clearTimeout(timeout);
			return;
		}
		adapter.signature();
		void contextRevision;
		clearTimeout(timeout);
		timeout = setTimeout(() => void flush().catch(fail), 2000);
	});
	beforeNavigate((navigation) => {
		if (bypass) {
			bypass = false;
			return;
		}
		if (!ready || navigation.willUnload || !navigation.to) return;
		const target = navigation.to.url;
		const sameDraft = target.searchParams.get('draft') === draft?.id;
		const editorRoute = [
			'crags/editor',
			'topos/2d/editor',
			'topos/3d/editor',
			'topos/3d/upload'
		].some((route) => target.pathname === `${base}/${route}`);
		if (sameDraft && editorRoute && !reviewing && !navigating) {
			try {
				const current = capture();
				session.schedule(current);
				const finish = session.offer(current);
				void navigation.complete.then(finish, finish);
			} catch (cause) {
				navigation.cancel();
				fail(cause);
			}
			return;
		}
		navigation.cancel();
		if (reviewing) return;
		if (navigating) return;
		navigating = true;
		assetLoader?.setPaused(true);
		error = '';
		void flush()
			.then(() => {
				bypass = true;
				return goto(navigation.to!.url, {
					replaceState: navigation.type === 'popstate'
				});
			})
			.catch((cause) => {
				bypass = false;
				fail(cause);
			})
			.finally(() => {
				navigating = false;
				assetLoader?.setPaused(false);
			});
	});
	setContext(draftEditorKey, controller);
	return controller;
}
export type DraftController = ReturnType<typeof useDraftEditor>;

const draftEditorKey = Symbol('draft-editor');
export const getDraftEditor = () => getContext<DraftController | undefined>(draftEditorKey);
