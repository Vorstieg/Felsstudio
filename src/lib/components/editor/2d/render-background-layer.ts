import type { TopoRenderContext } from './topo-render-context.ts';

/** Renders the static image/grid canvas layer. */
export function renderBackgroundLayer({
	svg,
	layers,
	topo,
	baseWidth,
	baseHeight,
	backgroundOpacity = 1,
	previewMode = false,
	layerStates
}: Pick<
	TopoRenderContext,
	| 'svg'
	| 'layers'
	| 'topo'
	| 'baseWidth'
	| 'baseHeight'
	| 'backgroundOpacity'
	| 'previewMode'
	| 'layerStates'
>): void {
	const layer = layers.background;
	const bgVisible = layerStates?.background?.visible ?? true;
	const image = bgVisible && typeof topo.image2D === 'string' ? topo.image2D : null;
	const fit = topo.backgroundFit === 'cover' ? 'slice' : 'meet';
	const opacity = Math.max(0, Math.min(1, Number(backgroundOpacity ?? 1)));

	layer
		.selectAll<SVGRectElement, number>('rect.blank-bg')
		.data([1])
		.join(
			(enter) => enter.append('rect').attr('class', 'blank-bg'),
			(update) => update,
			(exit) => exit.remove()
		)
		.attr('width', baseWidth)
		.attr('height', baseHeight)
		.attr('fill', previewMode ? '#ffffff' : '#f9fafb');

	layer
		.selectAll<SVGImageElement, string>('image.bg-image')
		.data(image ? [image] : [])
		.join(
			(enter) => enter.append('image').attr('class', 'bg-image'),
			(update) => update,
			(exit) => exit.remove()
		)
		.attr('href', (value) => value)
		.attr('x', 0)
		.attr('y', 0)
		.attr('width', baseWidth)
		.attr('height', baseHeight)
		.attr('opacity', opacity)
		// The image is a background asset, not the coordinate system. Never stretch it
		// to a new canvas aspect ratio because that would mislead annotation placement.
		.attr('preserveAspectRatio', `xMidYMid ${fit}`);

	const showGrid = !image && !previewMode;
	if (showGrid) {
		let defs = svg.select<SVGDefsElement>('defs');
		if (defs.empty()) defs = svg.append('defs');
		if (defs.select('#grid-pattern').empty()) {
			defs
				.append('pattern')
				.attr('id', 'grid-pattern')
				.attr('width', 50)
				.attr('height', 50)
				.attr('patternUnits', 'userSpaceOnUse')
				.append('path')
				.attr('d', 'M 50 0 L 0 0 0 50')
				.attr('fill', 'none')
				.attr('stroke', '#e5e7eb')
				.attr('stroke-width', 1);
		}
	}

	layer
		.selectAll<SVGRectElement, number>('rect.grid-bg')
		.data(showGrid ? [1] : [])
		.join(
			(enter) => enter.append('rect').attr('class', 'grid-bg'),
			(update) => update,
			(exit) => exit.remove()
		)
		.attr('width', baseWidth)
		.attr('height', baseHeight)
		.attr('fill', 'url(#grid-pattern)');
}
