// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import {
	buildTopoGuidebookHtml,
	getRouteLabelPosition,
	renderTopoSvg,
	topoSymbols
} from '@vorstieg/topo-renderer';

describe('renderTopoSvg', () => {
	it('renders annotations above symbols with multiline layout and styling defaults', () => {
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
		svg.append(group);
		renderTopoSvg({
			gElement: group,
			topo: {
				fixPoints: [],
				outlines: [],
				textLabels: [{ id: 'label', text: 'One\nTwo', position2D: [0.1, 0.2] }]
			},
			routes: [],
			baseWidth: 1000,
			baseHeight: 600
		});

		const layers = [...group.children].map((node) => node.getAttribute('class'));
		expect(layers.indexOf('text-layer')).toBeGreaterThan(layers.indexOf('symbols-layer'));
		const text = group.querySelector('.text-label');
		expect([...text.querySelectorAll('tspan')].map((line) => line.textContent)).toEqual([
			'One',
			'Two'
		]);
		expect(text).toHaveAttribute('font-size', '24');
		expect(text).toHaveAttribute('fill', '#111827');
		expect(text).toHaveAttribute('paint-order', 'stroke fill');
	});

	it('maps custom alignment and styling', () => {
		const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
		renderTopoSvg({
			gElement: group,
			topo: {
				fixPoints: [],
				outlines: [],
				textLabels: [
					{
						id: 'custom',
						text: 'Custom',
						position2D: [0.2, 0.3],
						fontSize2D: 36,
						color: '#dc2626',
						fontWeight: 700,
						textAlign2D: 'right'
					}
				]
			},
			routes: [],
			baseWidth: 1000,
			baseHeight: 600
		});
		const text = group.querySelector('.text-label');
		expect(text).toHaveAttribute('font-size', '36');
		expect(text).toHaveAttribute('font-weight', '700');
		expect(text).toHaveAttribute('fill', '#dc2626');
		expect(text).toHaveAttribute('text-anchor', 'end');
	});

	it('stacks closed outlines over earlier strokes and keeps custom fills', () => {
		const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
		const back = {
			id: 'back',
			points2D: [
				[0.1, 0.1],
				[0.8, 0.1],
				[0.8, 0.8],
				[0.1, 0.1]
			]
		};
		const front = {
			id: 'front',
			points2D: [
				[0.2, 0.2],
				[0.9, 0.2],
				[0.9, 0.9],
				[0.2, 0.2]
			],
			fillColor: '#ff0000',
			fillOpacity: 0.3
		};
		const open = {
			id: 'open',
			points2D: [
				[0.1, 0.9],
				[0.9, 0.9]
			]
		};
		const draw = (outlines) =>
			renderTopoSvg({
				gElement: group,
				topo: { outlines },
				baseWidth: 1000,
				baseHeight: 600
			});

		draw([back, front, open]);
		const outlinesLayer = group.querySelector('.outlines-layer');
		const groups = [...outlinesLayer.children];
		expect(groups.map((node) => node.__data__.id)).toEqual(['back', 'front', 'open']);
		expect([...groups[0].children].map((node) => node.getAttribute('class'))).toEqual([
			'outline-background',
			'rock-outline'
		]);
		expect([...groups[1].children].map((node) => node.getAttribute('class'))).toEqual([
			'outline-background',
			'outline-fill',
			'rock-outline'
		]);
		expect(groups[1].querySelector('.outline-background')).toHaveAttribute('fill', '#fff');
		expect(groups[1].querySelector('.outline-fill')).toHaveAttribute('fill-opacity', '0.3');
		expect([...groups[2].children].map((node) => node.getAttribute('class'))).toEqual([
			'rock-outline'
		]);

		draw([front, back]);
		expect([...outlinesLayer.children].map((node) => node.__data__.id)).toEqual(['front', 'back']);
		expect(outlinesLayer.querySelectorAll('.outline-background')).toHaveLength(2);
	});

	it('renders route and label contrast halos, raises active routes, and applies text rotation', () => {
		const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
		renderTopoSvg({
			gElement: group,
			topo: {
				textLabels: [
					{ id: 'rot', text: 'Tilted', position2D: [0.5, 0.2], rotation2D: 15 },
					{ id: 'flat', text: 'Flat', position2D: [0.2, 0.2] }
				]
			},
			routes: [
				{
					id: 'r1',
					points2D: [
						[0.2, 0.8],
						[0.3, 0.2]
					],
					labelOffset2D: [0.05, 0.02]
				},
				{
					id: 'r2',
					points2D: [
						[0.2, 0.8],
						[0.6, 0.2]
					]
				}
			],
			selectedRouteId: 'r1',
			baseWidth: 1000,
			baseHeight: 500
		});

		const routeGroups = [...group.querySelectorAll('.routes-layer .route-group')];
		expect(routeGroups).toHaveLength(2);
		// Selected route r1 is raised to the top and unselected r2 is dimmed.
		expect(routeGroups[0].__data__.id).toBe('r2');
		expect(routeGroups[0]).toHaveAttribute('opacity', '0.42');
		expect(routeGroups[1].__data__.id).toBe('r1');
		expect(routeGroups[1]).toHaveAttribute('opacity', '1');
		const activeGroup = routeGroups[1];
		const halo = activeGroup.querySelector('path.route-halo');
		const visible = activeGroup.querySelector('path.visible-line');
		expect(halo).not.toBeNull();
		expect(halo).toHaveAttribute('stroke', 'rgba(255, 255, 255, 0.72)');
		expect(Number(halo.getAttribute('stroke-width'))).toBeGreaterThan(
			Number(visible.getAttribute('stroke-width'))
		);
		// Numeric route labels render a crisp pill badge and respect labelOffset2D.
		const badge = activeGroup.querySelector('rect.route-label-badge');
		expect(badge).not.toBeNull();
		expect(badge).toHaveAttribute('fill', '#ffffff');
		expect(badge).toHaveAttribute('stroke', '#3b82f6');
		const routeLabel = activeGroup.querySelector('text.route-label');
		expect(Number(routeLabel.getAttribute('x'))).toBeCloseTo(250);
		expect(Number(routeLabel.getAttribute('y'))).toBeCloseTo(410);
		expect(routeLabel).toHaveAttribute('paint-order', 'stroke fill');
		expect(routeLabel).toHaveAttribute('stroke', 'rgba(255, 255, 255, 0.92)');

		const textGroups = [...group.querySelectorAll('.text-layer .text-label-group')];
		expect(textGroups[0]).toHaveAttribute('transform', 'translate(500, 100) rotate(15)');
		expect(textGroups[1]).toHaveAttribute('transform', 'translate(200, 100)');
	});

	it('places default multi-pitch labels beside pitch midpoint while honoring labelOffset2D', () => {
		const midpoint = getRouteLabelPosition(
			{
				kind: 'pitch',
				points2D: [
					[0.5, 0.8],
					[0.5, 0.4]
				]
			},
			{ baseWidth: 1000, baseHeight: 500 }
		);
		expect(midpoint.x).toBeCloseTo(514);
		expect(midpoint.y).toBeCloseTo(300);
		expect(midpoint.textAnchor).toBe('start');

		const custom = getRouteLabelPosition(
			{
				kind: 'pitch',
				points2D: [
					[0.5, 0.8],
					[0.5, 0.4]
				],
				labelOffset2D: [-0.04, 0.02]
			},
			{ baseWidth: 1000, baseHeight: 500 }
		);
		expect(custom.x).toBeCloseTo(460);
		expect(custom.y).toBeCloseTo(410);
		expect(custom.textAnchor).toBe('middle');
	});

	it('builds an escaped A4 printable guidebook HTML document with routes and custom icons', () => {
		const html = buildTopoGuidebookHtml({
			title: 'Alpine <North> Wall',
			author: 'Alex',
			svgMarkup: '<svg viewBox="0 0 1000 667"></svg>',
			routes: [
				{
					id: 'r1',
					name: 'Direkte & Kante',
					length: 26,
					boltAmount: 9,
					grade: { value: '6b+' }
				},
				{
					id: 'r2',
					name: 'Alpengrat',
					type: 'multi-pitch',
					pitches: [
						{ id: 'p1', pitchNumber: 1, length: 30, grade: { value: '6a' } },
						{ id: 'p2', pitchNumber: 2, length: 35, grade: { value: '6c' } }
					]
				}
			],
			usedSymbolTypes: ['belay', 'custom-bird'],
			symbols: topoSymbols,
			customIcons: [
				{
					id: 'custom-bird',
					name: 'Nesting Closure',
					icon: 'https://lager.test/api/fs/wall/wall-icon-custom-bird.svg'
				}
			]
		});
		expect(html).toContain('@page { size: A4 portrait;');
		expect(html).toContain('Alpine &lt;North&gt; Wall');
		expect(html).toContain('Direkte &amp; Kante');
		expect(html).toContain('1.SL (6a, 30m) · 2.SL (6c, 35m)');
		expect(html).toContain('Nesting Closure');
		expect(html).toContain('https://lager.test/api/fs/wall/wall-icon-custom-bird.svg');
	});

	it('renders custom icons and behind/above overlay images with proper z-order and transforms', () => {
		const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
		renderTopoSvg({
			gElement: group,
			topo: {
				image2D: 'https://lager.test/api/fs/wall/wall-background.png',
				customIcons: [
					{
						id: 'custom-star',
						name: 'Star',
						icon: 'https://lager.test/api/fs/wall/wall-icon-custom-star.svg',
						width: 30,
						height: 20
					}
				],
				fixPoints: [
					{
						id: 'fp-1',
						type: 'custom-star',
						position2D: [0.4, 0.5],
						rotation2D: 45,
						scale2D: 1.5
					}
				],
				overlayImages: [
					{
						id: 'bg-sketch',
						name: 'Sketch',
						src: 'https://lager.test/api/fs/wall/wall-overlay-bg-sketch.png',
						position2D: [0.3, 0.4],
						width: 200,
						height: 100,
						rotation2D: 15,
						scale2D: 1.2,
						scaleX2D: -1,
						opacity: 0.7,
						placement: 'behind',
						visible: true
					},
					{
						id: 'callout',
						name: 'Callout',
						src: 'https://lager.test/api/fs/wall/wall-overlay-callout.png',
						position2D: [0.8, 0.2],
						width: 120,
						height: 80,
						placement: 'above',
						visible: true
					},
					{
						id: 'hidden',
						name: 'Hidden',
						src: 'https://lager.test/api/fs/wall/wall-overlay-hidden.png',
						position2D: [0.5, 0.5],
						width: 100,
						height: 100,
						placement: 'above',
						visible: false
					}
				]
			},
			routes: [],
			baseWidth: 1000,
			baseHeight: 500
		});

		const layers = [...group.children].map((node) => node.getAttribute('class'));
		expect(layers).toEqual([
			'background-layer',
			'images-behind-layer',
			'outlines-layer',
			'routes-layer',
			'symbols-layer',
			'images-above-layer',
			'text-layer'
		]);

		const symbolImage = group.querySelector('.symbols-layer .symbol-group image');
		expect(symbolImage).toHaveAttribute(
			'href',
			'https://lager.test/api/fs/wall/wall-icon-custom-star.svg'
		);
		expect(symbolImage).toHaveAttribute('width', '30');
		expect(symbolImage).toHaveAttribute('height', '20');
		expect(symbolImage).toHaveAttribute('x', '-15');
		expect(symbolImage).toHaveAttribute('y', '-10');

		const behindGroup = group.querySelector('.images-behind-layer .overlay-image-group');
		expect(behindGroup).toHaveAttribute('transform', 'translate(300, 200) rotate(15)');
		const behindImage = behindGroup.querySelector('image.overlay-image-asset');
		expect(behindImage).toHaveAttribute(
			'href',
			'https://lager.test/api/fs/wall/wall-overlay-bg-sketch.png'
		);
		expect(behindImage).toHaveAttribute('opacity', '0.7');
		expect(behindImage).toHaveAttribute('transform', 'scale(-1.2, 1.2)');

		const aboveImages = group.querySelectorAll('.images-above-layer image.overlay-image-asset');
		expect(aboveImages).toHaveLength(1);
		expect(aboveImages[0]).toHaveAttribute(
			'href',
			'https://lager.test/api/fs/wall/wall-overlay-callout.png'
		);
	});
});
