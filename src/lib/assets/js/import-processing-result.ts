import { listDir, readJson } from '$lib/api/felslager';
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { processingCropSource } from './processing-assets';
import { getProcessingResults, downloadResultFile } from '$lib/api/processing';
import {
	parse3DUploadProject,
	getUploadCameraPositions,
	getUploadModelTransform
} from '$lib/components/editor/wizard/parse-3d-upload-project';
import { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte';
import {
	createDraft,
	createDraftResources,
	draftNode,
	type SharedDraft
} from '$lib/state/shared-draft';
import { draftsState } from '$lib/state/drafts.svelte';
import { createFelsEntry } from '$lib/state/crag-session.svelte';
import { topoDraftAdapter } from '$lib/components/editor/use-draft-editor.svelte';
import { loadGlbIntoEditorState } from './gltf-loader';
import { loadCragEditorEntry } from './load-crag-editor-entry';
import { splitEntryPath } from './editor-entry-paths';
import { workspaceNodeDocumentPaths, workspaceNodePath } from './workspace-paths';

function isMissingEntryError(error: unknown): boolean {
	return error instanceof Error && /Failed to (?:read|list) .*: 404(?:\s|$)/.test(error.message);
}

function hasCoordinates(coords: number[] | null | undefined): boolean {
	return Array.isArray(coords) && coords.length >= 2 && (coords[0] !== 0 || coords[1] !== 0);
}

export function validateResultPath(path: string) {
	if (
		!path ||
		path.includes('\\') ||
		path.startsWith('/') ||
		path.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))
	)
		throw new Error('Invalid result file path');
	return path;
}
export type ImportStage = 'manifest' | 'files' | 'entry' | 'prepare' | 'save' | 'open';
type ReportStage = (stage: ImportStage) => void;

/** Only the model and metadata block opening the editor. Remaining files are resumable. */
export async function downloadProcessingBundle(
	id: string,
	report?: ReportStage,
	signal?: AbortSignal
) {
	report?.('manifest');
	const manifest = await getProcessingResults(id, signal);
	validateResultPath(manifest.entryPath);
	const files: Record<string, Blob> = Object.create(null);
	const paths = manifest.files.map((file) => validateResultPath(file.path));
	if (
		new Set(paths).size !== paths.length ||
		!paths.includes('model.glb') ||
		!paths.includes('project.json')
	)
		throw new Error('Invalid processing result manifest');
	report?.('files');
	await Promise.all(
		['model.glb', 'project.json'].map(async (path) => {
			files[path] = await downloadResultFile(id, path, signal, () => report?.('files'));
		})
	);
	const project = parse3DUploadProject(JSON.parse(await files['project.json'].text()));
	for (const item of [...project.hits, ...project.detectionRays])
		if (!paths.includes(validateResultPath(item.crop)))
			throw new Error(`Missing detection crop: ${item.crop}`);
	return {
		manifest,
		files,
		project,
		pendingFiles: paths.filter((path) => !files[path])
	};
}
export async function importProcessingResult(
	id: string,
	sourceId?: string | null,
	report?: ReportStage,
	signal?: AbortSignal,
	sessionResources?: ReturnType<typeof createDraftResources>
) {
	const { manifest, files, project, pendingFiles } = await downloadProcessingBundle(
		id,
		report,
		signal
	);
	report?.('entry');
	const resources = sessionResources ?? createDraftResources();
	try {
		const stored = sourceId ? await draftsState.get(sourceId) : null;
		if (sourceId && !stored) throw new Error(get(_)('editor.error_draft_not_found'));
		let draft: SharedDraft;
		let entryModified = false;
		if (stored) {
			draft = resources.restore(stored);
			const target = draftNode(draft);
			if (workspaceNodePath(target) !== manifest.entryPath)
				throw new Error(get(_)('editor.error_capture_belongs_to_another_entry'));
		} else {
			let source = null;
			try {
				source = await loadCragEditorEntry(
					manifest.entryPath,
					<T>(path: string) => readJson<T>(path, signal),
					(path, options) => listDir(path, options, signal)
				);
			} catch (error) {
				if (!isMissingEntryError(error)) throw error;
			}
			if (source) {
				draft = createDraft('3d', source);
			} else {
				draft = createDraft('3d');
				const target = draftNode(draft);
				const { path, id: entryId } = splitEntryPath(manifest.entryPath);
				target.path = path;
				target.entry = createFelsEntry('sector', {
					id: entryId,
					name: project.name || entryId
				});
				target.entry.geometry = { type: 'Point', coordinates: [0, 0] };
				target.dirtyPaths = [];
				draft.placed = true;
				entryModified = true;
			}
		}

		const target = draftNode(draft);
		const existingContext = draft.contexts[target.clientId!] || {};
		const paths = draft.placed ? workspaceNodeDocumentPaths(target) : null;
		const editor = createTopo2DEditorState();
		editor.loadSession({
			...existingContext,
			glbBlob: undefined,
			clustering: undefined,
			modelOffset: undefined,
			modelRotation: undefined,
			modelScale: undefined,
			topo: target.topo || { routes: [] },
			editorMode: '3d',
			name:
				target.entry?.properties.name ||
				existingContext.name ||
				project.name ||
				target.id ||
				draft.name,
			topoFileName: paths?.topo,
			entryPath: paths?.topo.replace(/-topo\.json$/, ''),
			has3DTopoAvailable: true
		});
		signal?.throwIfAborted();
		report?.('prepare');
		try {
			await loadGlbIntoEditorState(files['model.glb'], editor, signal);
		} finally {
			// Only the mounted editor needs a preview URL.
			if (editor.transient.modelUrl) URL.revokeObjectURL(editor.transient.modelUrl);
		}
		editor.clustering.rawHits = project.hits;
		editor.clustering.detectionRays = project.detectionRays;
		editor.clustering.cameraPositions = getUploadCameraPositions(project);
		Object.assign(editor.ui, getUploadModelTransform(project, editor.ui.modelOffset));
		for (const gps of project.gps) {
			const key = gps.frame_index ?? gps.img?.match(/[fF](\d+)/)?.[1];
			if (key !== undefined) editor.clustering.gpsData[key] = gps;
		}
		const gps = project.gps.find((value) => value.latitude !== 0 && value.longitude !== 0);
		if (gps) {
			if (!hasCoordinates(editor.topo.coordinates)) {
				editor.topo.coordinates = [gps.longitude, gps.latitude, gps.abs_alt || gps.rel_alt || 0];
			}
			const geometryCoords =
				target.entry?.geometry?.type === 'Point' ? target.entry.geometry.coordinates : undefined;
			if (target.entry && !hasCoordinates(geometryCoords)) {
				target.entry.geometry = {
					type: 'Point',
					coordinates: [gps.longitude, gps.latitude]
				};
				entryModified = true;
			}
		}
		const crops: Record<string, string> = {};
		for (const item of [...project.hits, ...project.detectionRays]) {
			const url = processingCropSource(id, item.crop);
			crops[item.crop] = url;
			crops[item.crop.toLowerCase()] = url;
		}
		editor.clustering.cropsMap = crops;
		topoDraftAdapter(editor, '3d').capture(draft);
		if (entryModified && target.entry) {
			const entryFile = workspaceNodeDocumentPaths(target).entry;
			if (!target.dirtyPaths.includes(entryFile)) target.dirtyPaths.push(entryFile);
		}
		draft.processingImports ||= {};
		draft.processingImports[draft.activeNodeId] = {
			processingId: id,
			captureId: manifest.captureId,
			entryPath: manifest.entryPath,
			engine: manifest.engine,
			files,
			pendingFiles
		};
		draft.lastEditor = '3d';
		signal?.throwIfAborted();
		report?.('save');
		await draftsState.save(draft, signal, { mergeCachedFiles: !!sourceId });
		return { id: draft.id, nodeId: draft.activeNodeId, draft };
	} finally {
		if (!sessionResources) resources.release();
	}
}
