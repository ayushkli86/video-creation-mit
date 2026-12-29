"""Inspect a trusted local Docker save archive without extracting its filesystem.

Run against a build of the exact source tree that is on disk. Records package
versions, layer paths and available notices. No Docker daemon or network needed.
"""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import tarfile


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_layer_entry(layer, entry):
    if not entry.isfile() or entry.size > 32 * 1024 * 1024:
        raise ValueError(f"Expected a bounded ordinary file at {entry.name}")
    return layer.extractfile(entry).read()


def debian(status):
    for record in status.strip().split("\n\n"):
        fields = dict(line.split(": ", 1) for line in record.splitlines()
                      if not line.startswith(" ") and ": " in line)
        if fields.get("Status") != "install ok installed":
            continue
        name, version = fields["Package"], fields["Version"]
        source = fields.get("Source", name).split(" ")
        yield dict(package=name, version=version, architecture=fields["Architecture"],
                   source=source[0], sourceVersion=source[1].strip("()") if len(source) > 1 else version)


def audit(archive, root, output):
    expected = {line[1:] for line in (root / ".dockerignore").read_text().splitlines()
                if line.startswith("!")}
    if not expected or any(".." in PurePosixPath(p).parts or p.startswith("/") or "*" in p for p in expected):
        raise ValueError("Use the generated file-by-file Docker allowlist")
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    notices = output / "notices"
    notices.mkdir()
    packages, copyright_files, application, issues, layers = {}, {}, {}, [], []
    dpkg = ""
    package_pattern = re.compile(r"^(?:app|usr/local/lib|opt/yarn[^/]*)/node_modules/(?:[^/]+/)*package[.]json$")
    license_pattern = re.compile(r"/(?:licen[cs]e|copying|notice|copyright)(?:[-._][^/]*)?$", re.I)
    with tarfile.open(archive, "r:*") as outer:
        images = json.load(outer.extractfile("manifest.json"))
        if len(images) != 1:
            raise ValueError("Save a single local image at a time")
        image = images[0]
        config_bytes = outer.extractfile(image["Config"]).read()
        config = json.loads(config_bytes)
        for part in image["Layers"]:
            count = 0
            with tarfile.open(fileobj=outer.extractfile(part), mode="r|*") as layer:
                for entry in layer:
                    count += 1
                    name = entry.name.removeprefix("./")
                    if entry.isdir():
                        continue
                    if "vc-canary" in name:
                        issues.append(f"Canary in {part}: {name}")
                    if name.startswith("app/") and not name.startswith("app/node_modules/"):
                        path = name[4:]
                        if path not in expected:
                            issues.append(f"Unlisted application path in {part}: {name}")
                        else:
                            digest = sha(read_layer_entry(layer, entry))
                            application[path] = digest
                            if digest != sha((root / path).read_bytes()):
                                issues.append(f"Unexpected bytes in {part}: {name}")
                    elif name == "var/lib/dpkg/status":
                        dpkg = read_layer_entry(layer, entry).decode()
                    elif entry.isfile() and package_pattern.search(name):
                        pkg = json.loads(read_layer_entry(layer, entry))
                        if pkg.get("name") and pkg.get("version"):
                            packages[name] = {k: pkg.get(k) for k in ("name", "version", "license", "repository")}
                    elif entry.isfile() and license_pattern.search(name):
                        data = read_layer_entry(layer, entry)
                        digest = sha(data)
                        (notices / (digest + ".txt")).write_bytes(data)
                        copyright_files[name] = digest
            layers.append(dict(blob=part, entries=count))
    for missing in sorted(expected.difference(application)):
        issues.append("Missing application path: " + missing)
    deb = list(debian(dpkg))
    if not deb or not packages or not copyright_files:
        issues.append("Incomplete dependency inventory")
    report = dict(configSha256=sha(config_bytes), architecture=config["architecture"],
                  os=config["os"], layers=layers, application=application,
                  debian=deb, nodePackages=packages, noticeIndex=copyright_files, issues=issues)
    (output / "inventory.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(f"{len(layers)} layers, {len(application)} application files, {len(deb)} Debian packages, "
          f"{len(packages)} package records, {len(copyright_files)} notice paths")
    if issues:
        raise SystemExit("\n".join(issues[:20]))
    print("Application paths and bytes match. Review package notices and source availability before distribution.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path, help="New, private directory outside the source tree")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    audit(args.archive, args.root, args.output)
