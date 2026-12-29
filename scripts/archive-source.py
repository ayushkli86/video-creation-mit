"""Write the checked inventory from source-candidate.js without host metadata."""

import gzip
import hashlib
import io
import json
import sys
import tarfile
from pathlib import Path


def write_source(stream, tree, inventory):
    # Construct every header from scratch. Never traverse the local directory,
    # follow link targets or inherit a username, xattrs or a file timestamp.
    with gzip.GzipFile(filename="", fileobj=stream, mode="wb", mtime=0) as zipped:
        with tarfile.open(fileobj=zipped, mode="w|", format=tarfile.USTAR_FORMAT) as tar:
            for name, expected in inventory["hashes"]:
                path = tree / name
                if path.resolve() != path or not path.is_file():
                    raise ValueError(f"Expected a regular file: {name}")
                data = path.read_bytes()
                if hashlib.sha256(data).hexdigest() != expected:
                    raise ValueError(f"Changed while packaging: {name}")
                member = tarfile.TarInfo("video-creation/" + name)
                member.size = len(data)
                tar.addfile(member, io.BytesIO(data))
            for name, target in inventory["links"]:
                member = tarfile.TarInfo("video-creation/" + name)
                member.type = tarfile.SYMTYPE
                member.mode = 0o777
                member.linkname = target
                tar.addfile(member)


def main(tree, destination):
    inventory = json.load(sys.stdin)
    digest = hashlib.sha256()
    with destination.open("xb+") as stream:
        try:
            write_source(stream, tree, inventory)
            stream.seek(0)
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        except BaseException:
            destination.unlink()
            raise
    print(digest.hexdigest())


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
