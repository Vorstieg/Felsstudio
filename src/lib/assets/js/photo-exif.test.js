import { describe, expect, it } from 'vitest';
import { readPhotoExif, stripJpegMetadata } from './photo-exif.ts';

function buildSyntheticJpegWithExif() {
	// Build a minimal valid little-endian TIFF/EXIF APP1 block containing:
	// - IFD0: DateTime (0x0132), ExifIFD ptr (0x8769), GPSInfo ptr (0x8825)
	// - ExifIFD: DateTimeOriginal (0x9003) = "2026:10:31 11:24:04", FocalLengthIn35mmFilm (0xa405) = 26
	// - GPSIFD: 48° 12' 36" N (48.21), 16° 15' 0" E (16.25), Alt 520 m, ImgDirection 10° (wall faces 190° S)
	const tiff = new ArrayBuffer(512);
	const v = new DataView(tiff);
	const u8 = new Uint8Array(tiff);
	const writeStr = (off, s) => {
		for (let i = 0; i < s.length; i++) u8[off + i] = s.charCodeAt(i);
		u8[off + s.length] = 0;
	};
	const writeRat = (off, num, den) => {
		v.setUint32(off, num, true);
		v.setUint32(off + 4, den, true);
	};
	const writeEntry = (off, tag, type, count, val) => {
		v.setUint16(off, tag, true);
		v.setUint16(off + 2, type, true);
		v.setUint32(off + 4, count, true);
		v.setUint32(off + 8, val, true);
	};

	// TIFF header (II, 42, IFD0 @ 8)
	v.setUint16(0, 0x4949, false);
	v.setUint16(2, 42, true);
	v.setUint32(4, 8, true);

	// IFD0 @ 8 (2 entries: ExifIFD @ 60, GPSIFD @ 120)
	v.setUint16(8, 2, true);
	writeEntry(10, 0x8769, 4, 1, 60);
	writeEntry(22, 0x8825, 4, 1, 120);
	v.setUint32(34, 0, true);

	// ExifIFD @ 60 (2 entries)
	v.setUint16(60, 2, true);
	writeEntry(62, 0x9003, 2, 20, 260);
	v.setUint16(74, 0xa405, true);
	v.setUint16(76, 3, true);
	v.setUint32(78, 1, true);
	v.setUint16(82, 26, true);
	writeStr(260, '2026:10:31 11:24:04');

	// GPSIFD @ 120 (7 entries)
	v.setUint16(120, 7, true);
	// LatRef 'N' inline
	v.setUint16(122, 0x0001, true);
	v.setUint16(124, 2, true);
	v.setUint32(126, 2, true);
	u8[130] = 'N'.charCodeAt(0);
	// Lat DMS @ 300
	writeEntry(134, 0x0002, 5, 3, 300);
	writeRat(300, 48, 1);
	writeRat(308, 12, 1);
	writeRat(316, 36, 1);
	// LngRef 'E' inline
	v.setUint16(146, 0x0003, true);
	v.setUint16(148, 2, true);
	v.setUint32(150, 2, true);
	u8[154] = 'E'.charCodeAt(0);
	// Lng DMS @ 330
	writeEntry(158, 0x0004, 5, 3, 330);
	writeRat(330, 16, 1);
	writeRat(338, 15, 1);
	writeRat(346, 0, 1);
	// AltRef 0 (above sea level)
	v.setUint16(170, 0x0005, true);
	v.setUint16(172, 1, true);
	v.setUint32(174, 1, true);
	u8[178] = 0;
	// Alt 520 m @ 360
	writeEntry(182, 0x0006, 5, 1, 360);
	writeRat(360, 520, 1);
	// GPSImgDirection 10° @ 370
	writeEntry(194, 0x0011, 5, 1, 370);
	writeRat(370, 10, 1);

	// Wrap in JPEG: SOI + APP1 ("Exif\0\0" + tiff) + SOS + dummy pixel bytes + EOI
	const app1PayloadLen = 2 + 6 + u8.length;
	const jpeg = new Uint8Array(2 + 2 + app1PayloadLen + 6);
	jpeg.set([0xff, 0xd8, 0xff, 0xe1], 0);
	jpeg[4] = (app1PayloadLen >> 8) & 0xff;
	jpeg[5] = app1PayloadLen & 0xff;
	jpeg.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6);
	jpeg.set(u8, 12);
	jpeg.set([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9], 12 + u8.length);
	return jpeg.buffer;
}

describe('photo-exif', () => {
	it('parses GPS, altitude, compass heading, wall azimuth, date, and focal length', () => {
		const jpeg = buildSyntheticJpegWithExif();
		const exif = readPhotoExif(jpeg);
		expect(exif).toEqual({
			gps: { latitude: 48.21, longitude: 16.25, altitude: 520 },
			compassHeading: 10,
			wallAzimuth: 190,
			date: '2026-10-31',
			focalLength35mm: 26
		});
	});

	it('losslessly strips EXIF APP1 metadata while preserving JPEG SOI and image scan data', () => {
		const jpeg = buildSyntheticJpegWithExif();
		const stripped = stripJpegMetadata(jpeg);
		expect(readPhotoExif(stripped)).toBeNull();
		const bytes = new Uint8Array(stripped);
		expect(bytes[0]).toBe(0xff);
		expect(bytes[1]).toBe(0xd8);
		expect(bytes[bytes.length - 2]).toBe(0xff);
		expect(bytes[bytes.length - 1]).toBe(0xd9);
		expect(bytes.length).toBeLessThan(new Uint8Array(jpeg).length);
	});
});
