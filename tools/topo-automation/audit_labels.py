"""Audit available labels and original files without retrieving remote images."""

import argparse
from collections import Counter
import json
from pathlib import Path
from urllib.parse import urlparse


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("labelstudio", type=Path)
    parser.add_argument("image_roots", type=Path, nargs="+")
    args = parser.parse_args()
    tasks = json.loads(args.labelstudio.read_text())
    names = {Path(urlparse(task["data"]["image"]).path).name for task in tasks}
    matches = set()
    for root in args.image_roots:
        matches.update(
            p.name for p in root.rglob("*") if p.name in names and p.is_file()
        )
    origins = Counter()
    small = Counter()
    verified = 0
    for task in tasks:
        for annotation in task["annotations"]:
            if annotation.get("was_cancelled"):
                continue
            verified += int(annotation.get("ground_truth") is True)
            for box in annotation["result"]:
                if box["type"] != "rectanglelabels":
                    continue
                rect = box["value"]
                label = rect["rectanglelabels"][0]
                origin = box.get("origin", "unknown")
                origins[f"{origin}/{label}"] += 1
                width = rect["width"] * box["original_width"] / 100
                height = rect["height"] * box["original_height"] / 100
                if width * height < 32**2:
                    small[f"{origin}/{label}"] += 1
    print(
        json.dumps(
            dict(
                tasks=len(tasks),
                filenames=len(names),
                matchingFilenames=len(matches),
                groundTruthAnnotations=verified,
                boxes=origins,
                small=small,
            ),
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
