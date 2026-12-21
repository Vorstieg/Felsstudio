import {
	decodeTerrarium,
	geographicCoordinate,
	mercatorPixel,
	snapshotElevationAt,
	TILE_SIZE,
	WORLD_METERS,
	type TerrainSnapshot
} from './flight-plan-snapshot.ts';

export type SeasonSunWindow = {
	hours: number;
	morningHours: number;
	afternoonHours: number;
	startHour: number | null;
	endHour: number | null;
};

export type TerrainSunAnalysis = {
	longitude: number;
	latitude: number;
	elevationMeters: number;
	wallAzimuth: number;
	estimatedAzimuth: number;
	slopeDegrees: number;
	wallHeightMeters: number;
	seasons: {
		summer: SeasonSunWindow;
		equinox: SeasonSunWindow;
		winter: SeasonSunWindow;
	};
	suggestedTags: Array<'Morgensonne' | 'Abendsonne' | 'Schattig'>;
};

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

/** Convert solar hour (e.g. 8.5) to HH:MM string (e.g. "08:30"). */
export function formatSolarHour(hour: number | null): string {
	if (hour === null || !Number.isFinite(hour)) return '—';
	const totalMinutes = Math.round(hour * 60);
	const h = Math.floor(totalMinutes / 60) % 24;
	const m = totalMinutes % 60;
	return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Compute solar azimuth (0 = N, 90 = E, 180 = S, 270 = W) and altitude (degrees above horizon)
 * for a given latitude, day-of-year (1..365), and local solar hour (0..24).
 */
export function solarPosition(
	latitudeDeg: number,
	dayOfYear: number,
	solarHour: number
): { azimuthDeg: number; altitudeDeg: number } {
	const lat = latitudeDeg * DEG;
	// Standard approximate solar declination in radians
	const decl = 23.44 * DEG * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
	const hourAngle = (solarHour - 12) * 15 * DEG;
	const sinAlt =
		Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
	const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
	const cosAlt = Math.max(1e-6, Math.cos(alt));
	const sinAz = (-Math.cos(decl) * Math.sin(hourAngle)) / cosAlt;
	const cosAz =
		(Math.sin(decl) - Math.sin(lat) * sinAlt) / (Math.max(1e-6, Math.cos(lat)) * cosAlt);
	const az = (Math.atan2(sinAz, cosAz) * RAD + 360) % 360;
	return { azimuthDeg: az, altitudeDeg: alt * RAD };
}

function safeElevation(snapshot: TerrainSnapshot, lng: number, lat: number): number | null {
	try {
		return snapshotElevationAt(snapshot, lng, lat);
	} catch {
		return null;
	}
}

/**
 * Estimate local wall aspect (downhill facing azimuth, 0 = N, 90 = E, 180 = S, 270 = W),
 * slope angle, and local vertical relief around (longitude, latitude) from a TerrainSnapshot.
 */
export function estimateWallAspectAndHeight(
	snapshot: TerrainSnapshot,
	longitude: number,
	latitude: number
): {
	elevationMeters: number;
	wallAzimuth: number;
	slopeDegrees: number;
	wallHeightMeters: number;
} {
	const centerZ = snapshotElevationAt(snapshot, longitude, latitude);
	const scale = WORLD_METERS / 360;
	const cosLat = Math.max(0.1, Math.cos(latitude * DEG));
	const dLng = (m: number) => m / (scale * cosLat);
	const dLat = (m: number) => m / scale;

	// Central difference over +-20 m for robust local wall aspect
	const step = 20;
	const zE = safeElevation(snapshot, longitude + dLng(step), latitude) ?? centerZ;
	const zW = safeElevation(snapshot, longitude - dLng(step), latitude) ?? centerZ;
	const zN = safeElevation(snapshot, longitude, latitude + dLat(step)) ?? centerZ;
	const zS = safeElevation(snapshot, longitude, latitude - dLat(step)) ?? centerZ;

	const dzDx = (zE - zW) / (2 * step); // East gradient
	const dzDy = (zN - zS) / (2 * step); // North gradient
	// Downhill vector points in the direction the cliff face looks out toward: (-dzDx, -dzDy)
	const gradMag = Math.hypot(dzDx, dzDy);
	const slopeDegrees = Math.atan(gradMag) * RAD;
	// Compass azimuth: atan2(east, north)
	const wallAzimuth = gradMag > 1e-4 ? (Math.atan2(-dzDx, -dzDy) * RAD + 360) % 360 : 180;

	// Approximate local wall relief within +-30 m
	let minZ = centerZ;
	let maxZ = centerZ;
	for (const dy of [-30, -15, 0, 15, 30]) {
		for (const dx of [-30, -15, 0, 15, 30]) {
			const z = safeElevation(snapshot, longitude + dLng(dx), latitude + dLat(dy));
			if (z !== null) {
				if (z < minZ) minZ = z;
				if (z > maxZ) maxZ = z;
			}
		}
	}

	return {
		elevationMeters: Math.round(centerZ),
		wallAzimuth: Math.round(wallAzimuth) % 360,
		slopeDegrees: Math.round(slopeDegrees),
		wallHeightMeters: Math.max(0, Math.round(maxZ - minZ))
	};
}

/** Cast terrain horizon rays around (longitude, latitude) for each azimuth bin. */
export function computeHorizonProfile(
	snapshot: TerrainSnapshot,
	longitude: number,
	latitude: number,
	numBins = 72,
	maxDistanceMeters = 1000
): Float32Array {
	const horizon = new Float32Array(numBins);
	const baseZ = snapshotElevationAt(snapshot, longitude, latitude) + 2; // +2 m observer height
	const distances = [30, 60, 100, 160, 240, 360, 520, 720, 960].filter(
		(d) => d <= maxDistanceMeters
	);
	const scale = WORLD_METERS / 360;
	const cosLat = Math.max(0.1, Math.cos(latitude * DEG));

	for (let bin = 0; bin < numBins; bin++) {
		const az = (bin / numBins) * 360 * DEG;
		const sinAz = Math.sin(az);
		const cosAz = Math.cos(az);
		let maxAngle = 0;
		for (const dist of distances) {
			const lng = longitude + (dist * sinAz) / (scale * cosLat);
			const lat = latitude + (dist * cosAz) / scale;
			const z = safeElevation(snapshot, lng, lat);
			if (z === null) break;
			const angle = Math.atan2(z - baseZ, dist) * RAD;
			if (angle > maxAngle) maxAngle = angle;
		}
		horizon[bin] = maxAngle;
	}
	return horizon;
}

function evaluateSeason(
	latitudeDeg: number,
	dayOfYear: number,
	wallAzimuth: number,
	horizon: Float32Array
): SeasonSunWindow {
	const stepHours = 0.25; // 15-minute resolution
	const numBins = horizon.length;
	let hours = 0;
	let morningHours = 0;
	let afternoonHours = 0;
	let startHour: number | null = null;
	let endHour: number | null = null;

	for (let h = 4; h <= 21; h += stepHours) {
		const { azimuthDeg, altitudeDeg } = solarPosition(latitudeDeg, dayOfYear, h);
		if (altitudeDeg <= 1) continue;
		const bin = Math.round((azimuthDeg / 360) * numBins) % numBins;
		if (altitudeDeg <= horizon[bin]) continue;
		// Check whether the sun is in front of the wall face (within ~85° of wall normal)
		const diffRad = (azimuthDeg - wallAzimuth) * DEG;
		if (Math.cos(diffRad) <= 0.08) continue;

		if (startHour === null) startHour = h;
		endHour = h + stepHours;
		hours += stepHours;
		if (h < 12) morningHours += stepHours;
		if (h >= 13) afternoonHours += stepHours;
	}

	return {
		hours: Number(hours.toFixed(1)),
		morningHours: Number(morningHours.toFixed(1)),
		afternoonHours: Number(afternoonHours.toFixed(1)),
		startHour,
		endHour
	};
}

/** Analyze wall aspect, relief, seasonal sun windows, and suggested tags from a TerrainSnapshot. */
export function analyzeSunExposure(
	snapshot: TerrainSnapshot,
	longitude: number,
	latitude: number,
	overrideAzimuth?: number | null
): TerrainSunAnalysis {
	const aspect = estimateWallAspectAndHeight(snapshot, longitude, latitude);
	const wallAzimuth =
		typeof overrideAzimuth === 'number' && Number.isFinite(overrideAzimuth)
			? ((Math.round(overrideAzimuth) % 360) + 360) % 360
			: aspect.wallAzimuth;
	const horizon = computeHorizonProfile(snapshot, longitude, latitude);
	const summer = evaluateSeason(latitude, 172, wallAzimuth, horizon);
	const equinox = evaluateSeason(latitude, 80, wallAzimuth, horizon);
	const winter = evaluateSeason(latitude, 355, wallAzimuth, horizon);

	const suggestedTags: Array<'Morgensonne' | 'Abendsonne' | 'Schattig'> = [];
	if (equinox.hours < 2 || summer.hours < 3.5) {
		suggestedTags.push('Schattig');
	} else {
		if (summer.morningHours >= 2.5 && equinox.morningHours >= 1.5) {
			suggestedTags.push('Morgensonne');
		}
		if (summer.afternoonHours >= 2.5 && equinox.afternoonHours >= 1.5) {
			suggestedTags.push('Abendsonne');
		}
	}

	return {
		longitude,
		latitude,
		elevationMeters: aspect.elevationMeters,
		wallAzimuth,
		estimatedAzimuth: aspect.wallAzimuth,
		slopeDegrees: aspect.slopeDegrees,
		wallHeightMeters: aspect.wallHeightMeters,
		seasons: { summer, equinox, winter },
		suggestedTags
	};
}

async function decodeTileWebp(blob: Blob): Promise<Float64Array> {
	const bitmap = await createImageBitmap(blob);
	try {
		const canvas =
			typeof OffscreenCanvas !== 'undefined'
				? new OffscreenCanvas(TILE_SIZE, TILE_SIZE)
				: Object.assign(document.createElement('canvas'), {
						width: TILE_SIZE,
						height: TILE_SIZE
					});
		const ctx = canvas.getContext('2d') as
			CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		ctx.drawImage(bitmap, 0, 0, TILE_SIZE, TILE_SIZE);
		return decodeTerrarium(ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data);
	} finally {
		bitmap.close();
	}
}

/** Fetch Mapterhorn DEM Terrarium tiles around a single crag point. */
export async function loadPointTerrainSnapshot(
	longitude: number,
	latitude: number,
	radiusMeters = 1000,
	zoom = 14,
	signal?: AbortSignal
): Promise<TerrainSnapshot> {
	const scale = WORLD_METERS / 360;
	const cosLat = Math.max(0.1, Math.cos(latitude * DEG));
	const dLng = radiusMeters / (scale * cosLat);
	const dLat = radiusMeters / scale;

	const topLeft = mercatorPixel(longitude - dLng, latitude + dLat, zoom);
	const bottomRight = mercatorPixel(longitude + dLng, latitude - dLat, zoom);
	const firstPixelX = Math.floor(topLeft[0]);
	const firstPixelY = Math.floor(topLeft[1]);
	const lastPixelX = Math.ceil(bottomRight[0]);
	const lastPixelY = Math.ceil(bottomRight[1]);
	const width = lastPixelX - firstPixelX + 1;
	const height = lastPixelY - firstPixelY + 1;

	const tileCount = 2 ** zoom;
	const minTileX = Math.floor(firstPixelX / TILE_SIZE);
	const maxTileX = Math.floor(lastPixelX / TILE_SIZE);
	const minTileY = Math.max(0, Math.floor(firstPixelY / TILE_SIZE));
	const maxTileY = Math.min(tileCount - 1, Math.floor(lastPixelY / TILE_SIZE));

	const elevations = new Float64Array(width * height).fill(NaN);
	const tasks: Promise<void>[] = [];
	for (let ty = minTileY; ty <= maxTileY; ty++) {
		for (let tx = minTileX; tx <= maxTileX; tx++) {
			const wrappedX = ((tx % tileCount) + tileCount) % tileCount;
			tasks.push(
				(async () => {
					const res = await fetch(`https://tiles.mapterhorn.com/${zoom}/${wrappedX}/${ty}.webp`, {
						signal
					});
					if (!res.ok) throw new Error(`Terrain tile fetch failed (${res.status})`);
					const tile = await decodeTileWebp(await res.blob());
					const tileOriginX = tx * TILE_SIZE;
					const tileOriginY = ty * TILE_SIZE;
					const startX = Math.max(firstPixelX, tileOriginX);
					const endX = Math.min(lastPixelX, tileOriginX + TILE_SIZE - 1);
					const startY = Math.max(firstPixelY, tileOriginY);
					const endY = Math.min(lastPixelY, tileOriginY + TILE_SIZE - 1);
					for (let py = startY; py <= endY; py++) {
						const srcRow = (py - tileOriginY) * TILE_SIZE;
						const dstRow = (py - firstPixelY) * width;
						for (let px = startX; px <= endX; px++) {
							elevations[dstRow + (px - firstPixelX)] = tile[srcRow + (px - tileOriginX)];
						}
					}
				})()
			);
		}
	}
	await Promise.all(tasks);

	return {
		zoom,
		firstPixelX,
		firstPixelY,
		width,
		height,
		origin: [longitude, latitude],
		elevations
	};
}

export { geographicCoordinate };
