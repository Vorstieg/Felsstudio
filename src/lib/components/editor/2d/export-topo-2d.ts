import { buildCleanTopoSvgMarkup, exportTopoGuidebookPdf } from '@vorstieg/topo-renderer';

export { buildCleanTopoSvgMarkup, exportTopoGuidebookPdf };

function triggerDownload(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportTopoAsSvg(
	svgElement: SVGSVGElement,
	{
		baseWidth,
		baseHeight,
		filename = 'topo.svg',
		includeBackground = true
	}: { baseWidth: number; baseHeight: number; filename?: string; includeBackground?: boolean }
): Promise<void> {
	const markup = await buildCleanTopoSvgMarkup(svgElement, {
		baseWidth,
		baseHeight,
		includeBackground
	});
	const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
	triggerDownload(blob, filename);
}

export async function exportTopoAsPng(
	svgElement: SVGSVGElement,
	{
		baseWidth,
		baseHeight,
		scale = 2,
		filename = 'topo.png',
		includeBackground = true
	}: {
		baseWidth: number;
		baseHeight: number;
		scale?: number;
		filename?: string;
		includeBackground?: boolean;
	}
): Promise<void> {
	const markup = await buildCleanTopoSvgMarkup(svgElement, {
		baseWidth,
		baseHeight,
		includeBackground
	});
	const svgBlob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
	const svgUrl = URL.createObjectURL(svgBlob);
	try {
		const img = await new Promise<HTMLImageElement>((resolve, reject) => {
			const image = new Image();
			image.onerror = () => reject(new Error('Failed to rasterize SVG'));
			image.onload = () => resolve(image);
			image.src = svgUrl;
		});
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(baseWidth * scale);
		canvas.height = Math.round(baseHeight * scale);
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
		const pngBlob = await new Promise<Blob>((resolve, reject) => {
			canvas.toBlob((blob) => {
				if (blob) resolve(blob);
				else reject(new Error('Failed to encode PNG'));
			}, 'image/png');
		});
		triggerDownload(pngBlob, filename);
	} finally {
		URL.revokeObjectURL(svgUrl);
	}
}
