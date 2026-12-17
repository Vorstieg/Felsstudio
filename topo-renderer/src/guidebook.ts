import type { CustomTopoIcon, FelsTopoDocument, Route } from '@vorstieg/fels-types/types';
import { topoSymbols } from './symbols.js';
import type { SymbolMeta } from './index.js';

function escapeHtml(value: unknown): string {
	return String(value ?? '')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

async function hrefToDataUrl(href: string): Promise<string | null> {
	if (!href || href.startsWith('data:')) return href;
	try {
		const res = await fetch(href);
		if (!res.ok) return null;
		const blob = await res.blob();
		return await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onerror = () => reject(new Error('Failed to encode asset'));
			reader.onload = () => resolve(String(reader.result));
			reader.readAsDataURL(blob);
		});
	} catch {
		return null;
	}
}

export async function buildCleanTopoSvgMarkup(
	svgElement: SVGSVGElement,
	{
		baseWidth,
		baseHeight,
		includeBackground = true
	}: { baseWidth: number; baseHeight: number; includeBackground?: boolean }
): Promise<string> {
	const clone = svgElement.cloneNode(true) as SVGSVGElement;
	clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
	clone.setAttribute('viewBox', `0 0 ${baseWidth} ${baseHeight}`);
	clone.setAttribute('width', String(Math.round(baseWidth)));
	clone.setAttribute('height', String(Math.round(baseHeight)));

	const rootG = clone.querySelector(':scope > g');
	if (rootG) rootG.removeAttribute('transform');

	const stripSelectors = [
		'g.layer-handles',
		'g.layer-current',
		'g.layer-selection',
		'.hit-area',
		'.outline-hit-area',
		'.text-hit-region',
		'.text-selection-box',
		'.bounding-box',
		'.rotation-stalk',
		'.selection-circle',
		'.gizmo',
		'rect.grid-bg',
		...(!includeBackground ? ['image.bg-image'] : [])
	];
	for (const selector of stripSelectors) {
		clone.querySelectorAll(selector).forEach((el) => el.remove());
	}

	// Ensure dimmed routes export at full crisp opacity.
	clone.querySelectorAll('g.route-group').forEach((el) => el.removeAttribute('opacity'));

	const blankBg = clone.querySelector('rect.blank-bg, rect.viewer-blank-background');
	if (blankBg) blankBg.setAttribute('fill', '#ffffff');

	const images = Array.from(clone.querySelectorAll('image'));
	await Promise.all(
		images.map(async (img) => {
			const href = img.getAttribute('href') || img.getAttribute('xlink:href');
			if (!href) return;
			const dataUrl = await hrefToDataUrl(href);
			if (dataUrl) {
				img.setAttribute('href', dataUrl);
				img.removeAttribute('xlink:href');
			}
		})
	);

	return new XMLSerializer().serializeToString(clone);
}

function formatGrade(grade: Route['grade'] | undefined | null): string {
	if (!grade) return '';
	if (typeof grade === 'string') return grade;
	return String(grade.value || grade.standardizedValue || '');
}

export type GuidebookExportOptions = {
	title: string;
	subtitle?: string;
	description?: string;
	author?: string;
	updated?: string;
	svgMarkup: string;
	routes?: Route[];
	usedSymbolTypes?: string[];
	symbols?: SymbolMeta[];
	customIcons?: CustomTopoIcon[];
};

/** Builds a self-contained A4 print-ready HTML document for vector PDF export via browser print. */
export function buildTopoGuidebookHtml({
	title,
	subtitle,
	description,
	author,
	updated,
	svgMarkup,
	routes = [],
	usedSymbolTypes = [],
	symbols = [],
	customIcons = []
}: GuidebookExportOptions): string {
	const metaParts = [author ? `Author: ${author}` : '', updated ? `Updated: ${updated}` : '']
		.filter(Boolean)
		.map(escapeHtml);

	const routeRows = routes
		.map((route, index) => {
			const name = escapeHtml(route.name?.trim() || `Route ${index + 1}`);
			const pitchSummary = route.pitches?.length
				? route.pitches
						.map((pitch, pitchIdx) => {
							const num = pitch.pitchNumber || pitchIdx + 1;
							const g = formatGrade(pitch.grade);
							const len = Number(pitch.length) > 0 ? `${pitch.length}m` : '';
							return [g, len].filter(Boolean).length
								? `${num}.SL (${[g, len].filter(Boolean).join(', ')})`
								: `${num}.SL`;
						})
						.join(' · ')
				: '';
			const gradeText = escapeHtml(
				formatGrade(route.grade) ||
					(route.pitches?.length
						? route.pitches
								.map((p) => formatGrade(p.grade))
								.filter(Boolean)
								.join(' / ')
						: '—')
			);
			const lengthText =
				typeof route.length === 'number' && route.length > 0 ? `${route.length} m` : '—';
			const boltsText =
				typeof route.boltAmount === 'number' && route.boltAmount > 0
					? `${route.boltAmount} QD`
					: route.pitches?.length
						? `${route.pitches.length} SL`
						: '—';
			return `<tr>
				<td class="num"><span>${index + 1}</span></td>
				<td class="name">
					<div>${name}</div>
					${pitchSummary ? `<div class="pitches">${escapeHtml(pitchSummary)}</div>` : ''}
				</td>
				<td class="grade">${gradeText}</td>
				<td class="metric">${escapeHtml(lengthText)}</td>
				<td class="metric">${escapeHtml(boltsText)}</td>
			</tr>`;
		})
		.join('');

	const usedSet = new Set(usedSymbolTypes);
	const legendEntries: Array<{ name: string; icon: string }> = [];
	const seen = new Set<string>();
	for (const sym of [...symbols, ...customIcons]) {
		if (!sym?.id || !sym.icon || seen.has(sym.id)) continue;
		if (usedSet.size > 0 && !usedSet.has(sym.id)) continue;
		seen.add(sym.id);
		legendEntries.push({ name: sym.name?.trim() || sym.id, icon: sym.icon });
	}

	const legendHtml = legendEntries.length
		? `<section class="legend">
			<h2>Legend</h2>
			<div class="legend-grid">
				${legendEntries
					.map(
						(entry) =>
							`<div class="legend-item"><img src="${escapeHtml(entry.icon)}" alt="" /><span>${escapeHtml(entry.name)}</span></div>`
					)
					.join('')}
			</div>
		</section>`
		: '';

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)} — Topo Guidebook</title>
<style>
	@page { size: A4 portrait; margin: 12mm; }
	* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
	body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 0; background: #fff; font-size: 11px; line-height: 1.4; }
	header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; border-bottom: 1.5px solid #111827; padding-bottom: 6px; margin-bottom: 10px; }
	h1 { font-size: 18px; font-weight: 800; margin: 0; letter-spacing: -0.01em; }
	.subtitle { font-size: 11px; color: #4b5563; margin-top: 2px; }
	.meta { font-size: 10px; color: #6b7280; white-space: nowrap; }
	.description { margin: 0 0 10px; color: #374151; font-size: 11px; }
	.topo-frame { border: 1px solid #d1d5db; border-radius: 6px; overflow: hidden; margin-bottom: 12px; background: #fff; page-break-inside: avoid; }
	.topo-frame svg { display: block; width: 100%; height: auto; max-height: 138mm; }
	h2 { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #374151; margin: 0 0 6px; }
	table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
	th { text-align: left; font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280; border-bottom: 1px solid #d1d5db; padding: 4px 6px; }
	td { padding: 4px 6px; border-bottom: 1px solid #f3f4f6; vertical-align: middle; }
	td.num { width: 28px; }
	td.num span { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 999px; background: #111827; color: #fff; font-size: 10px; font-weight: 800; }
	td.name { font-weight: 600; }
	td.name .pitches { font-size: 9.5px; font-weight: 400; color: #6b7280; margin-top: 1px; }
	td.grade { font-weight: 700; white-space: nowrap; width: 72px; }
	td.metric { color: #4b5563; white-space: nowrap; width: 58px; text-align: right; }
	th.metric { text-align: right; }
	.legend { page-break-inside: avoid; }
	.legend-grid { display: flex; flex-wrap: wrap; gap: 6px 14px; }
	.legend-item { display: inline-flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 600; }
	.legend-item img { width: 16px; height: 16px; object-fit: contain; }
</style>
</head>
<body>
	<header>
		<div>
			<h1>${escapeHtml(title)}</h1>
			${subtitle ? `<div class="subtitle">${escapeHtml(subtitle)}</div>` : ''}
		</div>
		${metaParts.length ? `<div class="meta">${metaParts.join(' · ')}</div>` : ''}
	</header>
	${description ? `<p class="description">${escapeHtml(description)}</p>` : ''}
	<div class="topo-frame">${svgMarkup}</div>
	${
		routes.length
			? `<section>
		<h2>Routes (${routes.length})</h2>
		<table>
			<thead><tr><th>#</th><th>Route</th><th>Grade</th><th class="metric">Length</th><th class="metric">Info</th></tr></thead>
			<tbody>${routeRows}</tbody>
		</table>
	</section>`
			: ''
	}
	${legendHtml}
</body>
</html>`;
}

/** Opens the browser print / Save-as-PDF dialog for a generated guidebook HTML document. */
export async function printTopoGuidebook(html: string): Promise<void> {
	const iframe = document.createElement('iframe');
	iframe.setAttribute('aria-hidden', 'true');
	iframe.style.position = 'fixed';
	iframe.style.right = '0';
	iframe.style.bottom = '0';
	iframe.style.width = '0';
	iframe.style.height = '0';
	iframe.style.border = '0';
	document.body.appendChild(iframe);

	const cleanup = () => {
		if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
	};

	const win = iframe.contentWindow;
	const doc = iframe.contentDocument;
	if (!win || !doc) {
		cleanup();
		throw new Error('Unable to open print frame');
	}

	doc.open();
	doc.write(html);
	doc.close();

	const images = Array.from(doc.querySelectorAll('img'));
	await Promise.race([
		Promise.all(
			images.map((img) =>
				img.complete
					? Promise.resolve()
					: new Promise<void>((resolve) => {
							img.addEventListener('load', () => resolve(), { once: true });
							img.addEventListener('error', () => resolve(), { once: true });
						})
			)
		),
		new Promise<void>((resolve) => setTimeout(resolve, 800))
	]);

	win.addEventListener('afterprint', cleanup, { once: true });
	win.focus();
	win.print();
	setTimeout(cleanup, 60_000);
}

/** High-level helper shared by Felsstudio and Felsverzeichnis to print/save a 2D topo as an A4 PDF guidebook. */
export async function exportTopoGuidebookPdf(
	svgElement: SVGSVGElement,
	{
		topo,
		routes,
		title,
		subtitle,
		description,
		baseWidth,
		baseHeight,
		includeBackground = true,
		symbols = topoSymbols
	}: {
		topo: Partial<FelsTopoDocument>;
		routes?: Route[];
		title: string;
		subtitle?: string;
		description?: string;
		baseWidth: number;
		baseHeight: number;
		includeBackground?: boolean;
		symbols?: SymbolMeta[];
	}
): Promise<void> {
	const svgMarkup = await buildCleanTopoSvgMarkup(svgElement, {
		baseWidth,
		baseHeight,
		includeBackground
	});
	const usedSymbolTypes = Array.from(
		new Set((topo.fixPoints || []).map((fp) => fp.type).filter(Boolean))
	);
	const usedSet = new Set(usedSymbolTypes);
	const inlineIconList = async <T extends { id: string; icon?: string }>(
		items: T[]
	): Promise<T[]> =>
		Promise.all(
			items.map(async (item) => {
				if (!item.icon || (usedSet.size > 0 && !usedSet.has(item.id))) return item;
				const dataUrl = await hrefToDataUrl(item.icon);
				return dataUrl ? { ...item, icon: dataUrl } : item;
			})
		);
	const [inlinedSymbols, inlinedCustomIcons] = await Promise.all([
		inlineIconList(symbols),
		inlineIconList(topo.customIcons || [])
	]);
	const html = buildTopoGuidebookHtml({
		title,
		subtitle,
		description:
			description ?? (typeof topo.description === 'string' ? topo.description : undefined),
		author: topo.author,
		updated: topo.updated || topo.date,
		svgMarkup,
		routes: routes ?? topo.routes ?? [],
		usedSymbolTypes,
		symbols: inlinedSymbols,
		customIcons: inlinedCustomIcons
	});
	await printTopoGuidebook(html);
}
