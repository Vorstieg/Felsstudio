"""Build a self-contained, private photo annotation session for evaluate.py."""

import argparse
import base64
import json
from pathlib import Path

from evaluate import checked_images, valid


def build(root, names, reviews, target):
    from felslager_processing.detection.photo import load_photo

    if not names:
        names = list(dict.fromkeys(r["image"] for r in reviews))
    cases = [{"image": name} for name in names]
    photos = []
    for case, path, digest in checked_images(cases, root):
        with load_photo(path) as im:
            size = list(im.size)
        hints = []
        for r in reviews:
            if r["image"] != case["image"]:
                continue
            box = r["prediction"]["bbox"]
            if r["size"] != size or not valid(box, *size):
                raise ValueError(f"Check review coordinates for {path.name}")
            if r["review"] in ("Bolt", "Anchor", "Uncertain"):
                hints.append({"bbox": box, "class": r["review"].lower()})
        kind = {".jpg": "jpeg", ".jpeg": "jpeg", ".png": "png", ".webp": "webp"}[
            path.suffix.lower()
        ]
        payload = base64.b64encode(path.read_bytes()).decode("ascii")
        photos.append(
            dict(
                case,
                sha256=digest,
                size=size,
                hints=hints,
                src=f"data:image/{kind};base64,{payload}",
            )
        )
    template = Path(__file__).with_name("annotate.html").read_text()
    encoded = json.dumps(photos, separators=(",", ":")).replace("<", r"\u003c")
    target.write_text(template.replace("/* PHOTOS */ []", encoded))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("images", nargs="*", help="Filenames relative to root")
    parser.add_argument(
        "--reviews", type=Path, help="Optional prior review JSON for reference"
    )
    args = parser.parse_args()
    prior = json.loads(args.reviews.read_text())["reviews"] if args.reviews else []
    if args.output.suffix.lower() != ".html" or args.output.exists():
        parser.error("Choose a new private .html output file")
    build(args.root, args.images, prior, args.output)
