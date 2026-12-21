import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { fileUrl, writeFile, writeJson } from '$lib/api/felslager';
import { draftsState } from '$lib/state/drafts.svelte';
import { workspaceNodes } from '$lib/state/shared-draft';
import { workspaceNodeDocumentPaths } from './workspace-paths';
import {
	isLocalMediaUrl,
	normalizeImageMimeType,
	topoBackgroundAssetPath,
	topoCustomIconAssetPath,
	topoOverlayImageAssetPath
} from './topo-asset-paths';
import type { Topo2DEditorDocument } from '$lib/state/topo-2d-editor-initial-state';
import type { FelsTopoDocument } from '@vorstieg/fels-types/types';
import { stripImageExif } from './photo-exif';

async function readLocalAssetBlob(url: string) {
	const response = await fetch(url);
	if (!response.ok) throw new Error(get(_)('editor.error_could_not_read_the_topo_background'));
	const rawBlob = await response.blob();
	const mimeType = normalizeImageMimeType(rawBlob.type, url);
	const blob = await stripImageExif(rawBlob);
	return { blob, mimeType };
}

/** Preview URLs and inline data URIs belong to the browser and are published as standalone files. */
export async function publishTopoDocument(
	path: string,
	topo: FelsTopoDocument | Topo2DEditorDocument
) {
	const source = topo as Topo2DEditorDocument;
	const document: Topo2DEditorDocument = {
		...source,
		...(source.customIcons ? { customIcons: source.customIcons.map((icon) => ({ ...icon })) } : {}),
		...(source.overlayImages
			? { overlayImages: source.overlayImages.map((image) => ({ ...image })) }
			: {})
	};
	if (isLocalMediaUrl(document.image2D)) {
		const { blob, mimeType } = await readLocalAssetBlob(document.image2D);
		const imagePath = topoBackgroundAssetPath(path, mimeType);
		await writeFile(imagePath, blob, mimeType);
		document.image2D = fileUrl(imagePath);
	}
	if (document.customIcons?.length) {
		for (const icon of document.customIcons) {
			if (!isLocalMediaUrl(icon.icon)) continue;
			const { blob, mimeType } = await readLocalAssetBlob(icon.icon);
			const iconPath = topoCustomIconAssetPath(path, icon.id, mimeType);
			await writeFile(iconPath, blob, mimeType);
			icon.icon = fileUrl(iconPath);
		}
	}
	if (document.overlayImages?.length) {
		for (const image of document.overlayImages) {
			if (!isLocalMediaUrl(image.src)) continue;
			const { blob, mimeType } = await readLocalAssetBlob(image.src);
			const overlayPath = topoOverlayImageAssetPath(path, image.id, mimeType);
			await writeFile(overlayPath, blob, mimeType);
			image.src = fileUrl(overlayPath);
		}
	}
	return writeJson(path, document);
}

/** Crag publishing also includes models added in the 3D editor. */
export async function publishDraftModels(id: string) {
	const draft = await draftsState.get(id);
	if (!draft) throw new Error(get(_)('editor.error_draft_not_found'));
	for (const node of workspaceNodes(draft.workspace)) {
		const model = draft.contexts[node.clientId!]?.glbBlob;
		if (!model) continue;
		const path = node.modelPath || workspaceNodeDocumentPaths(node).model;
		await writeFile(path, model, 'model/gltf-binary');
	}
}
