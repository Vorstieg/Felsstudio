const MIME_EXTENSIONS: Record<string, string> = {
	'image/png': 'png',
	'image/webp': 'webp',
	'image/jpeg': 'jpg',
	'image/svg+xml': 'svg',
	'image/gif': 'gif'
};

export function isLocalMediaUrl(url: string | null | undefined): url is string {
	return typeof url === 'string' && (url.startsWith('blob:') || url.startsWith('data:image/'));
}

export function mimeTypeFromDataUrl(url: string | null | undefined): string | null {
	if (!url || !url.startsWith('data:')) return null;
	const match = /^data:([^;,]+)/i.exec(url);
	return match?.[1]?.trim().toLowerCase() || null;
}

export function normalizeImageMimeType(
	blobType: string | null | undefined,
	sourceUrl?: string | null
): string {
	const raw = blobType || mimeTypeFromDataUrl(sourceUrl) || 'image/png';
	return raw.split(';')[0].trim().toLowerCase() || 'image/png';
}

export function imageExtensionFromMime(mimeType: string | null | undefined): string {
	const normalized = String(mimeType || '')
		.split(';')[0]
		.trim()
		.toLowerCase();
	return MIME_EXTENSIONS[normalized] || 'png';
}

export function sanitizeTopoAssetId(id: string | number | null | undefined): string {
	const cleaned = String(id ?? '')
		.trim()
		.replace(/[^a-zA-Z0-9_-]+/g, '-')
		.replace(/^-+|-+$/g, '');
	return cleaned || 'asset';
}

function topoStemPath(topoPath: string): string {
	return topoPath.replace(/(?:-topo)?\.json$/, '');
}

export function topoBackgroundAssetPath(topoPath: string, mimeType?: string | null): string {
	return `${topoStemPath(topoPath)}-background.${imageExtensionFromMime(mimeType)}`;
}

export function topoCustomIconAssetPath(
	topoPath: string,
	id: string | number,
	mimeType?: string | null
): string {
	return `${topoStemPath(topoPath)}-icon-${sanitizeTopoAssetId(id)}.${imageExtensionFromMime(mimeType)}`;
}

export function topoOverlayImageAssetPath(
	topoPath: string,
	id: string | number,
	mimeType?: string | null
): string {
	return `${topoStemPath(topoPath)}-overlay-${sanitizeTopoAssetId(id)}.${imageExtensionFromMime(mimeType)}`;
}
