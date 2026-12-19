import { bboxClip, polygon } from '@turf/turf';
import type { Point2D } from '@vorstieg/fels-types/types';
import { photoPlacement } from './photo-geometry.ts';

export function outlinePoints(
	result: { width: number; height: number; outline: Point2D[] },
	viewport: { baseWidth: number; baseHeight: number },
	fit?: 'cover' | 'contain'
): Point2D[] {
	const { width, height, outline } = result;
	if (
		!(width > 0 && height > 0) ||
		outline.length < 3 ||
		outline.some(([x, y]) => !(x >= 0 && x <= width && y >= 0 && y <= height))
	)
		return [];
	const rect = photoPlacement(result, viewport, fit);
	const ring = outline.map(([x, y]) => [
		(rect.x + (x * rect.width) / width) / viewport.baseWidth,
		(rect.y + (y * rect.height) / height) / viewport.baseHeight
	]);
	ring.push([...ring[0]]);
	// A cover background may extend beyond the page. Intersect edges at the crop boundary.
	const clipped = bboxClip(polygon([ring]), [0, 0, 1, 1]).geometry;
	if (clipped.type !== 'Polygon') return [];
	return clipped.coordinates[0]?.map(([x, y]): Point2D => [x, y]) ?? [];
}
