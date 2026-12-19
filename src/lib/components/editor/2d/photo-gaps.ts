import { photoPlacement } from './photo-geometry.ts';
import type { Link } from './photo-routes.ts';

type Rect = { x: number; y: number; width: number; height: number };

export type Gap = Rect & { from: Link['anchor']; to: Link['anchor'] };

// The crop includes contextual rock on both sides of the gap. Only review
// centers in the interior corridor, measured in the same units as the chain.
export function insideGap(
	{ from, to }: Gap,
	point: { x: number; y: number },
	viewport: { baseWidth: number; baseHeight: number }
) {
	const dx = to[0] - from[0],
		dy = to[1] - from[1];
	const length2 = dx * dx + dy * dy;
	const x = point.x * viewport.baseWidth - from[0],
		y = -point.y * viewport.baseHeight - from[1];
	const along = (x * dx + y * dy) / length2;
	return along >= 0.1 && along <= 0.9 && Math.abs(x * dy - y * dx) <= 0.3 * length2;
}

function expectedStep(steps: number[], i: number) {
	// Interpolate proportional changes in apparent spacing. At an endpoint
	// allow the trend to continue, but never shrink the reference interval
	// because of another large gap just beyond the nearest neighbour.
	if (i > 0 && i < steps.length - 1) return Math.sqrt(steps[i - 1] * steps[i + 1]);
	const increment = i === 0 ? 1 : -1;
	const near = steps[i + increment];
	const far = steps[i + 2 * increment];
	return near * Math.max(1, near / far);
}

/** Candidate search rectangles only. An unusual step is not evidence of hardware. */
export function routeGaps(chain: Link[]): Gap[] {
	if (chain.length < 4) return [];
	const steps = chain
		.slice(1)
		.map(({ anchor: [x, y] }, i) => Math.hypot(x - chain[i].anchor[0], y - chain[i].anchor[1]));
	const gaps = [];
	for (const [i, distance] of steps.entries()) {
		const expected = expectedStep(steps, i);
		const ratio = distance / expected;
		if (!Number.isFinite(ratio) || ratio < 1.7) continue;
		const [ax, ay] = chain[i].position;
		const [bx, by] = chain[i + 1].position;
		// Leave room for a bend and for detector context around the suspected
		// missing hardware. Keep the search inside the visible canvas.
		const padding = Math.max(Math.abs(ax - bx), Math.abs(ay - by)) * 0.3;
		const x = Math.max(0, Math.min(ax, bx) - padding);
		const y = Math.max(0, Math.min(ay, by) - padding);
		const width = Math.min(1, Math.max(ax, bx) + padding) - x;
		const height = Math.min(1, Math.max(ay, by) + padding) - y;
		if (width > 0 && height > 0)
			gaps.push({
				ratio,
				gap: { x, y, width, height, from: chain[i].anchor, to: chain[i + 1].anchor }
			});
	}
	return gaps.sort((a, b) => b.ratio - a.ratio).map(({ gap }) => gap);
}

/** Invert the rendered background placement in upright, original image pixels. */
export function gapCrop(
	gap: Rect,
	image: { width: number; height: number },
	viewport: { baseWidth: number; baseHeight: number },
	fit?: 'cover' | 'contain'
): Rect {
	const rect = photoPlacement(image, viewport, fit);
	const pixelX = (v: number) => ((v * viewport.baseWidth - rect.x) * image.width) / rect.width;
	const pixelY = (v: number) => ((v * viewport.baseHeight - rect.y) * image.height) / rect.height;
	const x = Math.max(0, Math.floor(pixelX(gap.x)));
	const y = Math.max(0, Math.floor(pixelY(gap.y)));
	const width = Math.min(image.width, Math.ceil(pixelX(gap.x + gap.width))) - x;
	const height = Math.min(image.height, Math.ceil(pixelY(gap.y + gap.height))) - y;
	if (
		![x, y, width, height].every(Number.isInteger) ||
		!(gap.width > 0 && gap.height > 0 && width > 0 && height > 0)
	)
		throw new Error('Search region outside the photograph');
	return { x, y, width, height };
}
