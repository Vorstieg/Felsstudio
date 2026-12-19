import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import unittest

from evaluate import checked_images, main, metrics, reviewed_labels, score


class TestMetrics(unittest.TestCase):
    def test_duplicates_class_confusion_and_size(self):
        bolt = {"class": "bolt", "bbox": [0, 0, 12, 12]}
        anchor = {"class": "anchor", "bbox": [40, 40, 80, 80]}
        predictions = [
            dict(bolt, confidence=0.2),
            dict(bolt, confidence=0.9),
            {"class": "bolt", "bbox": anchor["bbox"], "confidence": 0.7},
        ]
        result = score(predictions, [bolt, anchor])
        self.assertEqual(result["confusion"], {"anchor_as_bolt": 1})
        self.assertEqual(result["falseNegative"], [anchor])
        self.assertEqual(result["falsePositive"], [predictions[2], predictions[0]])
        self.assertEqual(result["counts"]["small"], {"tp": 1, "fp": 1})
        self.assertEqual(
            metrics(result["counts"]["all"]),
            dict(tp=1, fp=2, fn=1, precision=1 / 3, recall=0.5, f1=0.4),
        )

    def test_no_objects(self):
        empty = metrics(score([], [])["counts"]["all"])
        self.assertIsNone(empty["recall"])
        self.assertIsNone(empty["precision"])

    def test_matching_threshold_is_inclusive(self):
        truth = {"class": "anchor", "bbox": [0, 0, 10, 10]}
        pred = dict(truth, confidence=0.3, bbox=[0, 0, 10, 5])
        self.assertEqual(score([pred], [truth])["counts"]["anchor"], {"tp": 1})


class TestManifest(unittest.TestCase):
    def test_hash_and_duplicates(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ["a.jpg", "copy.jpg"]:
                (root / name).write_bytes(b"fixture")
            case = {"image": "a.jpg"}
            digest = hashlib.sha256(b"fixture").hexdigest()
            self.assertEqual(checked_images([case], root)[0][2], digest)
            for invalid in [None, "0" * 64, digest.upper()]:
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    checked_images([dict(case, sha256=invalid)], root)
            for duplicate in ["a.jpg", "./a.jpg", "copy.jpg"]:
                with self.assertRaisesRegex(ValueError, "Duplicate"):
                    checked_images([case, dict(image=duplicate)], root)
            for invalid in [[], {}, [None], [dict(image="../outside.jpg")]]:
                with self.assertRaises(ValueError):
                    checked_images(invalid, root)

    def test_invalid_labels(self):
        label = dict(bbox=[0, 0, 10, 20], **{"class": "bolt"})
        case = dict(image="sample.jpg", size=[10, 20], verifiedComplete=True)
        self.assertIsNone(reviewed_labels({"image": "sample.jpg"}, 10, 20))
        self.assertEqual(reviewed_labels(dict(case, labels=[]), 10, 20), [])
        for labels in [
            None,
            False,
            {},
            [None],
            [{}],
            [label, label],
            [{"class": "nut", "bbox": [1, 2, 3, 4]}],
        ]:
            with self.assertRaises(ValueError):
                reviewed_labels(dict(case, labels=labels), 10, 20)
        for rect in [
            None,
            "0123",
            [0, 0, 1],
            [0, 0, 11, 20],
            [0, -1, 1, 1],
            [2, 1, 2, 2],
            [True, 0, 2, 2],
            [0, 0, float("nan"), 1],
        ]:
            with self.assertRaises(ValueError):
                reviewed_labels(dict(case, labels=[dict(label, bbox=rect)]), 10, 20)
        for invalid in [
            case,
            dict(case, size=[20, 10], labels=[]),
            dict(case, verifiedComplete=False, labels=[label]),
        ]:
            with self.assertRaises(ValueError):
                reviewed_labels(invalid, 10, 20)

    def test_synthetic_annotation_export(self):
        from PIL import Image, ImageDraw
        from felslager_processing.detection.domain.detection import Detection
        import numpy as np

        # Keep the actual loader, tiler, coordinate mapping, NMS and scoring.
        # Substitute predictable detections for the neural network.
        def detections(model, tiles, boxes, conf_threshold, batch_size):
            self.assertEqual(conf_threshold, 0.1)
            scale = tiles[0].shape[0] / 100
            return [
                Detection(
                    bbox_xyxy=np.array([5, 10, 25, 30]) * scale,
                    confidence=0.12,
                    class_name="bolt",
                    class_id=0,
                )
            ]

        with TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "wall" / "fixture.jpg"
            path.parent.mkdir()
            image = Image.new("RGB", (120, 100))
            draw = ImageDraw.Draw(image)
            draw.rectangle((5, 10, 24, 29), fill="white")
            draw.rectangle((40, 10, 79, 49), fill="gray")
            image.save(path)
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            manifest = root / "manifest.json"
            manifest.write_text(
                json.dumps(
                    [
                        dict(
                            image="wall/fixture.jpg",
                            size=[120, 100],
                            sha256=digest,
                            verifiedComplete=True,
                            labels=[
                                {"class": "bolt", "bbox": [5, 10, 25, 30]},
                                {"class": "anchor", "bbox": [40, 10, 80, 50]},
                            ],
                        )
                    ]
                )
            )
            output = root / "result.json"
            (root / "synthetic.pt").write_bytes(b"synthetic model")
            with (
                patch(
                    "felslager_processing.detection.runner.MODEL", root / "synthetic.pt"
                ),
                patch(
                    "felslager_processing.detection.runner.get_detection_model",
                    return_value=unittest.mock.Mock(device="cpu"),
                ),
                patch(
                    "felslager_processing.detection.inference.tiled_inference.predict_tiles_batched",
                    side_effect=detections,
                ),
            ):
                main(
                    [
                        str(manifest),
                        str(root),
                        str(output),
                        "--overlap",
                        "0.2",
                        "--nms",
                        "0.5",
                    ]
                )
            result = json.loads(output.read_text())
            self.assertEqual(result["photos"][0]["sha256"], digest)
            for method in ["native", "full"]:
                groups = result["summary"][f"{method}/0.2/0.5/0.1"]["groups"]
                self.assertEqual(groups["all"]["precision"], 1)
                self.assertEqual(groups["all"]["recall"], 0.5)
                self.assertEqual(groups["small"]["tp"], 1)
                self.assertEqual(groups["anchor"]["fn"], 1)
                for threshold in [0.15, 0.3, 0.5]:
                    self.assertEqual(
                        result["summary"][f"{method}/0.2/0.5/{threshold}"]["groups"][
                            "all"
                        ]["fn"],
                        2,
                    )
