import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

async function main() {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en' });
		page.setDefaultTimeout(5000);
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		const template = await readFile(new URL('./annotate.html', import.meta.url), 'utf8');
		const src = await page.evaluate(() => {
			const c = document.createElement('canvas');
			c.width = 960;
			c.height = 720;
			return c.toDataURL();
		});
		const photos = ['a', 'b'].map((id) => ({
			image: id + '.png',
			sha256: id.repeat(64),
			size: [960, 720],
			src,
			hints: [{ class: 'bolt', bbox: [160, 160, 240, 240] }]
		}));
		await page.setContent(template.replace('/* PHOTOS */ []', JSON.stringify(photos)));
		const click = (id) => page.click('#' + id);
		const loaded = () => page.waitForFunction(() => !document.getElementById('checked').disabled);
		await loaded();
		const rect = await page.locator('#wall').boundingBox();
		const move = (x, y) =>
			page.mouse.move(rect.x + (x * rect.width) / 960, rect.y + (y * rect.height) / 720);
		const drag = async (x, y, r, b) => {
			await move(x, y);
			await page.mouse.down();
			await move(r, b);
			await page.mouse.up();
		};
		const download = async (id) => {
			const [file] = await Promise.all([page.waitForEvent('download'), click(id)]);
			return JSON.parse(await readFile(await file.path(), 'utf8'));
		};
		assert(await page.isDisabled('#export'));
		await click('refs');
		await move(200, 200);
		await page.mouse.down();
		await page.mouse.up();
		assert.match(await page.textContent('#count'), /^0 bolts/);
		await click('use');
		await click('change');
		await click('undo');
		await click('anchor');
		await drag(400, 400, 480, 480);
		await drag(480, 480, 520, 520);
		await click('remove');
		await click('undo');
		await click('plus');
		assert(await page.isDisabled('#checked'));
		await click('fit');
		await click('checked');
		await click('confirm');
		const saved = await download('save');
		assert(!JSON.stringify(saved).includes('data:image'));
		const upload = (data) =>
			page.setInputFiles('#upload', {
				name: 'resume.json',
				mimeType: 'application/json',
				buffer: Buffer.from(JSON.stringify(data))
			});
		await upload({ ...saved, states: saved.states.slice().reverse() });
		await page.getByText('Invalid progress or different photos').waitFor();
		await click('confirm');
		await click('save');
		await upload(saved);
		await page.getByText('Progress loaded').waitFor();
		const result = await download('export');
		assert.equal(result.length, 1);
		assert.equal(result[0].sha256, photos[0].sha256);
		assert.deepEqual(result[0].labels, [
			{ class: 'bolt', bbox: [160, 160, 240, 240] },
			{ class: 'anchor', bbox: [400, 400, 520, 520] }
		]);
		await page.selectOption('#photo', '0');
		await loaded();
		await drag(200, 200, 210, 210);
		assert(await page.isDisabled('#export'));
		console.log(
			'Synthetic annotation, edit, undo, resume, digest mismatch, verified export and invalidation passed'
		);
		if (process.argv[2]) {
			const file = pathToFileURL(process.argv[2]);
			await page.goto(file.href, { timeout: 60000 });
			const n = await page.locator('#photo option').count();
			assert(n > 0);
			for (let i = 0; i < n; i++) {
				await page.selectOption('#photo', String(i));
				await loaded();
				assert(await page.isDisabled('#confirm'));
				assert(await page.isDisabled('#export'));
				console.log(await page.textContent('#mode'));
			}
			await click('refs');
			for (const lang of ['en', 'de']) {
				await page.selectOption('#lang', lang);
				await page.screenshot({
					path: process.argv[2].replace(/\.html$/, '-' + lang + '.png'),
					fullPage: true
				});
			}
		}
		assert.deepEqual(errors, []);
	} finally {
		await browser.close();
	}
}
main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
