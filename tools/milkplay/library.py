"""Inspect local MilkDrop files without executing them. Copy by stable content ID."""
import argparse
import hashlib
import os
from pathlib import Path
import tempfile

LIMIT = 1024 * 1024


def read_preset(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("expected a regular file")
    with path.open("rb") as stream:
        data = stream.read(LIMIT + 1)
    if not 0 < len(data) <= LIMIT or b"\0" in data:
        raise ValueError("empty, oversized or binary file")
    return data


def scan(root, search=""):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("expected a local directory")
    catalog = {}
    duplicates = skipped = 0
    matches = set()
    query = search.casefold()

    def unreadable(_):
        nonlocal skipped
        skipped += 1

    for directory, dirs, files in os.walk(root, followlinks=False, onerror=unreadable):
        dirs.sort()
        for name in sorted(files):
            path = Path(directory) / name
            if path.suffix.lower() != ".milk":
                continue
            try:
                data = read_preset(path)
            except (ValueError, OSError):
                skipped += 1
                continue
            key = hashlib.sha256(data).hexdigest()
            if query in str(path.relative_to(root)).casefold():
                matches.add(key)
            if key in catalog:
                duplicates += 1
            else:
                catalog[key] = (path, len(data))
    return catalog, duplicates, skipped, matches


def install(catalog, prefix, folder, slot):
    if slot is not None and not 1 <= slot <= 99:
        raise ValueError("slot must be from 1 to 99")
    matches = [key for key in catalog if key.startswith(prefix.lower())]
    if len(prefix) < 12 or len(matches) != 1:
        raise ValueError("use an unambiguous ID of at least 12 characters")
    key = matches[0]
    data = read_preset(catalog[key][0])
    if hashlib.sha256(data).hexdigest() != key:
        raise ValueError("source changed during scan")
    if folder.is_symlink():
        raise ValueError("refusing a linked slot directory")
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=folder) as temp:
        temp.write(data)
        temp.flush()
        for n in range(1, 100) if slot is None else [slot]:
            try:
                os.link(temp.name, folder / f"{n}.milk")
                return n
            except FileExistsError:
                continue
    raise ValueError("requested slot or all slots occupied")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--search", default="", help="filter paths locally")
    parser.add_argument("--page", type=int, default=1)
    parser.add_argument("--install", metavar="TRUSTED_ID")
    parser.add_argument("--slot", type=int)
    parser.add_argument("--folder", type=Path, default=Path(__file__).resolve().parents[2]
                        / "Music_Visualizer_CK" / "preset-lab")
    args = parser.parse_args()
    if args.page < 1 or (args.slot is not None and (not args.install or not 1 <= args.slot <= 99)):
        parser.error("page must be positive and --slot requires --install and a number from 1 to 99")
    try:
        catalog, duplicates, skipped, matches = scan(args.root, args.search)
        if args.install:
            print(f"Installed slot {install(catalog, args.install, args.folder, args.slot)}")
            return
        results = [(key, size) for key, (_, size) in sorted(catalog.items()) if key in matches]
        print(f"{len(catalog)} unique, {duplicates} duplicates, {skipped} rejected, "
              f"{len(results)} matches, page {args.page}")
        for key, size in results[(args.page-1)*20:args.page*20]:
            print(f"{key[:16]}  {size:7d} bytes")
    except (OSError, ValueError) as error:
        parser.error(error.strerror if isinstance(error, OSError) else str(error))


if __name__ == "__main__":
    main()
