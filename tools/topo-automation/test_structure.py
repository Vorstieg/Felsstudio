import unittest
import numpy as np
from depth_shapes import guidance_map, shapes, vegetation_mask
from depth_symbols import extract_depth_symbols, extract_visual_symbols
from structure_report import compare


class StructureTest(unittest.TestCase):
    def setUp(self):
        self.depth = np.zeros((480, 640), np.uint8)
        self.depth[:, 320:] = 180
        self.view = np.repeat(self.depth[:, :, None], 3, axis=2)

    def test_one_supported_edge(self):
        for name, paths in compare(self.view, self.depth).items():
            paths = list(paths)
            self.assertEqual(len(paths), 1, name)
            self.assertTrue(np.all(np.abs(paths[0][:, 0] - 320) < 4))

    def test_depth_alone_cannot_create_combined_line(self):
        results = compare(np.zeros_like(self.view), self.depth)
        self.assertEqual(list(results["combined"]), [])
        self.assertEqual(list(results["edges"]), [])

    def test_no_support(self):
        results = compare(self.view, np.zeros_like(self.depth))
        self.assertEqual(list(results["combined"]), [])
        self.assertEqual(list(results["depth"]), [])

    def test_colored_foreground(self):
        self.view[:, :320] = [10, 220, 10]
        self.assertEqual(list(compare(self.view, self.depth)["combined"]), [])


class DepthShapesTest(unittest.TestCase):
    def setUp(self):
        self.h, self.w = 450, 600
        self.yy, self.xx = np.mgrid[0 : self.h, 0 : self.w].astype(np.float32)

    def test_smooth_tilted_plane_produces_no_lines(self):
        plane = 0.7 * (self.xx / self.w) + 0.3 * (self.yy / self.h)
        self.assertEqual(list(shapes(plane)), [])
        noisy = plane + np.random.default_rng(0).normal(
            0, 0.003, plane.shape
        ).astype(np.float32)
        self.assertEqual(list(shapes(noisy)), [])

    def test_smooth_curved_wall_produces_no_lines(self):
        bow = (self.xx / self.w) + 0.15 * ((self.xx / self.w - 0.5) ** 2)
        self.assertEqual(list(shapes(bow)), [])

    def test_broad_step_has_no_parallel_echoes(self):
        for width in (14.0, 35.0, 50.0):
            z = 0.2 * (self.xx / self.w) + 0.8 * (
                0.5 + 0.5 * np.tanh((self.xx - 300.0) / width)
            )
            found = list(shapes(z))
            self.assertEqual(len(found), 1, f"width={width}")
            self.assertTrue(np.all(np.abs(found[0][:, 0] - 300.0) < 6.0))

    def test_gradual_fold_on_tilted_wall(self):
        z = 0.6 * (self.xx / self.w) + 0.25 * np.abs(self.xx - 300.0) / self.w
        found = list(shapes(z))
        self.assertEqual(len(found), 1)
        self.assertTrue(np.all(np.abs(found[0][:, 0] - 300.0) < 6.0))

    def test_vegetation_mask_preserves_sky_and_hides_greenery_and_twigs(self):
        view = np.full((self.h, self.w, 3), 130, np.uint8)
        # Bright sky on top third (should NOT be masked)
        view[:120, :] = [245, 242, 238]
        # Green bush on bottom-left (SHOULD be masked)
        view[300:, :200] = [25, 160, 40]
        # Thin bright foreground twig in depth map (SHOULD be masked)
        depth = np.full((self.h, self.w), 0.4, np.float32)
        depth[:120, :] = 0.05
        depth[160:320, 420:426] = 0.95
        mask = vegetation_mask(view, depth=depth)
        self.assertFalse(mask[60, 300])
        self.assertTrue(mask[380, 100])
        self.assertTrue(mask[240, 423])
        # Sky-rock boundary still detected when masked
        found = list(shapes(depth, exclude=mask))
        self.assertTrue(any(np.abs(p[:, 1].mean() - 120.0) < 10.0 for p in found))

    def test_guidance_map_peaks_on_step(self):
        z = (self.xx >= 300).astype(np.float32)
        g = guidance_map(z, long_edge=120)
        mid = g.shape[1] // 2
        self.assertGreater(int(g[:, mid].mean()), int(g[:, 10].mean()) + 80)


class DepthSymbolsTest(unittest.TestCase):
    def setUp(self):
        self.h, self.w = 450, 600
        self.yy, self.xx = np.mgrid[0 : self.h, 0 : self.w].astype(np.float32)

    def test_concave_vertical_valley_is_corner_or_chimney(self):
        z = np.abs(self.xx - 300.0) / self.w
        syms = extract_depth_symbols(z)
        kinds = {s["kind"] for s in syms}
        self.assertTrue(kinds & {"corner", "chimney"}, syms)

    def test_horizontal_overhang_vs_ledge(self):
        # Upper closer (higher z) -> overhang or roof
        z_over = 1.0 / (1.0 + np.exp((self.yy - 225.0) / 10.0))
        kinds_over = {s["kind"] for s in extract_depth_symbols(z_over)}
        self.assertTrue(kinds_over & {"overhang", "roof"}, kinds_over)

        # Lower closer (higher z at bottom) -> ledge
        z_ledge = 1.0 / (1.0 + np.exp(-(self.yy - 225.0) / 10.0))
        kinds_ledge = {s["kind"] for s in extract_depth_symbols(z_ledge)}
        self.assertIn("ledge", kinds_ledge)

    def test_smooth_tilted_wall_detects_slab(self):
        z = 0.2 + 0.6 * (self.yy / self.h)
        kinds = {s["kind"] for s in extract_depth_symbols(z)}
        self.assertIn("slab", kinds)

    def test_visual_crack_and_tree(self):
        view = np.full((self.h, self.w, 3), 175, np.uint8)
        # Sharp dark vertical crack on rock
        view[120:320, 380:385] = 35
        # Green canopy patch at top-left
        view[30:170, 30:180] = [25, 155, 45]
        kinds = {s["kind"] for s in extract_visual_symbols(view)}
        self.assertIn("crack", kinds)
        self.assertIn("tree", kinds)
