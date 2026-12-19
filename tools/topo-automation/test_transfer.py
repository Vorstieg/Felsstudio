import unittest
import numpy as np
from transfer import align, local


class TransferTest(unittest.TestCase):
    def setUp(self):
        points = np.float32(
            [[x, y] for x in range(100, 901, 200) for y in range(100, 901, 200)]
        )
        self.pairs = np.stack([points, points * 0.7 + [65, 20]], axis=1).astype(
            "float32"
        )
        self.size = (1000, 1000)

    def test_manual(self):
        fit, _ = align(self.pairs, self.size, True)
        result = local(np.array([500, 500]), fit, self.size, True)
        np.testing.assert_allclose(result[0], [415, 370])
        self.assertIsNone(local(np.array([50, 50]), fit, self.size, True))

    def test_reject(self):
        self.assertIsNone(align(self.pairs[:7], self.size, True)[0])
        self.assertIsNone(align(self.pairs * 0.1, self.size, False)[0])
        fit, _ = align(self.pairs, self.size, True)
        H, a, b, _ = fit
        point = np.array([500, 500])
        self.assertIsNone(
            local(point, (H, a, b + 10, np.empty((0, 2))), self.size, True)
        )
        self.assertIsNone(local(point, (H, a, b, a), self.size, True))
