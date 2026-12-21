export type PhotoExifMetadata = {
	gps?: { longitude: number; latitude: number; altitude?: number };
	/** Compass direction the camera was pointing (0 = N, 90 = E, 180 = S, 270 = W). */
	compassHeading?: number;
	/** Estimated wall-facing direction opposite the camera heading (0..360). */
	wallAzimuth?: number;
	/** Capture date formatted as YYYY-MM-DD when available. */
	date?: string;
	focalLength35mm?: number;
};

function readAscii(view: DataView, offset: number, length: number): string {
	let out = '';
	const end = Math.min(view.byteLength, offset + length);
	for (let i = offset; i < end; i++) {
		const code = view.getUint8(i);
		if (code === 0) break;
		out += String.fromCharCode(code);
	}
	return out.trim();
}

function readRational(view: DataView, offset: number, little: boolean, signed = false): number {
	if (offset + 8 > view.byteLength) return NaN;
	const num = signed ? view.getInt32(offset, little) : view.getUint32(offset, little);
	const den = signed ? view.getInt32(offset + 4, little) : view.getUint32(offset + 4, little);
	return den ? num / den : NaN;
}

function readTagValueOffset(
	view: DataView,
	entryOffset: number,
	type: number,
	count: number,
	tiffStart: number,
	little: boolean
): number {
	const typeSizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
	const byteSize = (typeSizes[type] || 1) * count;
	if (byteSize <= 4) return entryOffset + 8;
	return tiffStart + view.getUint32(entryOffset + 8, little);
}

function parseIfd(
	view: DataView,
	ifdOffset: number,
	tiffStart: number,
	little: boolean
): Map<number, { type: number; count: number; valueOffset: number }> {
	const map = new Map<number, { type: number; count: number; valueOffset: number }>();
	if (ifdOffset < tiffStart || ifdOffset + 2 > view.byteLength) return map;
	const entries = view.getUint16(ifdOffset, little);
	for (let i = 0; i < entries; i++) {
		const entry = ifdOffset + 2 + i * 12;
		if (entry + 12 > view.byteLength) break;
		const tag = view.getUint16(entry, little);
		const type = view.getUint16(entry + 2, little);
		const count = view.getUint32(entry + 4, little);
		const valueOffset = readTagValueOffset(view, entry, type, count, tiffStart, little);
		map.set(tag, { type, count, valueOffset });
	}
	return map;
}

function readDms(view: DataView, offset: number, little: boolean): number {
	const d = readRational(view, offset, little);
	const m = readRational(view, offset + 8, little);
	const s = readRational(view, offset + 16, little);
	if (!Number.isFinite(d) || !Number.isFinite(m) || !Number.isFinite(s)) return NaN;
	return d + m / 60 + s / 3600;
}

function normalizeExifDate(raw: string): string | undefined {
	const match = /^(\d{4})[:\-](\d{2})[:\-](\d{2})/.exec(raw);
	if (!match) return undefined;
	return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Parse GPS coordinates, compass heading, capture date, and 35mm focal length
 * from a JPEG ArrayBuffer's EXIF APP1 segment. Returns null if no useful EXIF is found.
 */
export function readPhotoExif(buffer: ArrayBuffer): PhotoExifMetadata | null {
	const view = new DataView(buffer);
	if (view.byteLength < 12 || view.getUint16(0) !== 0xffd8) return null;

	let offset = 2;
	let tiffStart = -1;
	while (offset + 4 <= view.byteLength) {
		if (view.getUint8(offset) !== 0xff) break;
		const marker = view.getUint8(offset + 1);
		if (marker === 0xda || marker === 0xd9) break; // SOS or EOI
		const segLen = view.getUint16(offset + 2);
		if (segLen < 2 || offset + 2 + segLen > view.byteLength) break;
		if (marker === 0xe1 && segLen >= 8 && readAscii(view, offset + 4, 6) === 'Exif') {
			tiffStart = offset + 10;
			break;
		}
		offset += 2 + segLen;
	}
	if (tiffStart < 0 || tiffStart + 8 > view.byteLength) return null;

	const byteOrder = view.getUint16(tiffStart);
	const little = byteOrder === 0x4949;
	if (!little && byteOrder !== 0x4d4d) return null;
	if (view.getUint16(tiffStart + 2, little) !== 42) return null;

	const ifd0Offset = tiffStart + view.getUint32(tiffStart + 4, little);
	const ifd0 = parseIfd(view, ifd0Offset, tiffStart, little);
	const result: PhotoExifMetadata = {};

	// DateTime in IFD0 (0x0132) as fallback
	const dt0 = ifd0.get(0x0132);
	if (dt0) {
		const parsed = normalizeExifDate(readAscii(view, dt0.valueOffset, dt0.count));
		if (parsed) result.date = parsed;
	}

	// Exif SubIFD (0x8769)
	const exifPtr = ifd0.get(0x8769);
	if (exifPtr && exifPtr.valueOffset + 4 <= view.byteLength) {
		const exifIfd = parseIfd(
			view,
			tiffStart + view.getUint32(exifPtr.valueOffset, little),
			tiffStart,
			little
		);
		const dtOrig = exifIfd.get(0x9003);
		if (dtOrig) {
			const parsed = normalizeExifDate(readAscii(view, dtOrig.valueOffset, dtOrig.count));
			if (parsed) result.date = parsed;
		}
		const focal35 = exifIfd.get(0xa405);
		if (focal35 && focal35.valueOffset + 2 <= view.byteLength) {
			const val = view.getUint16(focal35.valueOffset, little);
			if (val > 0 && val < 2000) result.focalLength35mm = val;
		}
	}

	// GPS SubIFD (0x8825)
	const gpsPtr = ifd0.get(0x8825);
	if (gpsPtr && gpsPtr.valueOffset + 4 <= view.byteLength) {
		const gpsIfd = parseIfd(
			view,
			tiffStart + view.getUint32(gpsPtr.valueOffset, little),
			tiffStart,
			little
		);
		const latRefTag = gpsIfd.get(0x0001);
		const latTag = gpsIfd.get(0x0002);
		const lngRefTag = gpsIfd.get(0x0003);
		const lngTag = gpsIfd.get(0x0004);
		if (latTag && lngTag && latTag.count >= 3 && lngTag.count >= 3) {
			let lat = readDms(view, latTag.valueOffset, little);
			let lng = readDms(view, lngTag.valueOffset, little);
			const latRef = latRefTag ? readAscii(view, latRefTag.valueOffset, latRefTag.count) : 'N';
			const lngRef = lngRefTag ? readAscii(view, lngRefTag.valueOffset, lngRefTag.count) : 'E';
			if (latRef.toUpperCase() === 'S') lat = -lat;
			if (lngRef.toUpperCase() === 'W') lng = -lng;
			if (
				Number.isFinite(lat) &&
				Number.isFinite(lng) &&
				Math.abs(lat) <= 90 &&
				Math.abs(lng) <= 180 &&
				!(lat === 0 && lng === 0)
			) {
				const gps: NonNullable<PhotoExifMetadata['gps']> = {
					longitude: Number(lng.toFixed(6)),
					latitude: Number(lat.toFixed(6))
				};
				const altTag = gpsIfd.get(0x0006);
				const altRefTag = gpsIfd.get(0x0005);
				if (altTag) {
					let alt = readRational(view, altTag.valueOffset, little);
					if (altRefTag && view.getUint8(altRefTag.valueOffset) === 1) alt = -alt;
					if (Number.isFinite(alt)) gps.altitude = Math.round(alt);
				}
				result.gps = gps;
			}
		}

		// GPSImgDirection (0x0011)
		const dirTag = gpsIfd.get(0x0011);
		if (dirTag) {
			const heading = readRational(view, dirTag.valueOffset, little);
			if (Number.isFinite(heading) && heading >= 0 && heading <= 360) {
				const normalized = Math.round(heading) % 360;
				result.compassHeading = normalized;
				result.wallAzimuth = (normalized + 180) % 360;
			}
		}
	}

	return result.gps || result.compassHeading !== undefined || result.date || result.focalLength35mm
		? result
		: null;
}

/**
 * Losslessly remove EXIF (APP1), IPTC (APP13), and comment (COM) metadata segments from
 * a JPEG buffer without re-encoding pixels. Non-JPEG buffers are returned unchanged.
 */
export function stripJpegMetadata(buffer: ArrayBuffer): ArrayBuffer {
	const bytes = new Uint8Array(buffer);
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return buffer;

	const chunks: Uint8Array[] = [bytes.subarray(0, 2)];
	let offset = 2;
	while (offset + 4 <= bytes.length) {
		if (bytes[offset] !== 0xff) {
			chunks.push(bytes.subarray(offset));
			break;
		}
		const marker = bytes[offset + 1];
		if (marker === 0xda) {
			// Start of Scan: copy all remaining image entropy data verbatim.
			chunks.push(bytes.subarray(offset));
			break;
		}
		if (marker === 0xd9) {
			chunks.push(bytes.subarray(offset, offset + 2));
			break;
		}
		if (marker >= 0xd0 && marker <= 0xd7) {
			chunks.push(bytes.subarray(offset, offset + 2));
			offset += 2;
			continue;
		}
		const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
		if (segLen < 2 || offset + 2 + segLen > bytes.length) {
			chunks.push(bytes.subarray(offset));
			break;
		}
		// Strip APP1 (EXIF/XMP), APP13 (IPTC/Photoshop), and COM (comments).
		const strip = marker === 0xe1 || marker === 0xed || marker === 0xfe;
		if (!strip) {
			chunks.push(bytes.subarray(offset, offset + 2 + segLen));
		}
		offset += 2 + segLen;
	}

	const total = chunks.reduce((sum, c) => sum + c.length, 0);
	const out = new Uint8Array(total);
	let cursor = 0;
	for (const chunk of chunks) {
		out.set(chunk, cursor);
		cursor += chunk.length;
	}
	return out.buffer;
}

export async function stripImageExif(blob: Blob): Promise<Blob> {
	if (blob.type && blob.type !== 'image/jpeg' && blob.type !== 'image/jpg') {
		return blob;
	}
	const buffer = await blob.arrayBuffer();
	const stripped = stripJpegMetadata(buffer);
	if (stripped === buffer) return blob;
	return new Blob([stripped], { type: blob.type || 'image/jpeg' });
}
