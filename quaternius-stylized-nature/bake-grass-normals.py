"""Bake reproducible upward normals into the demo's two original grass GLBs."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import struct
import tempfile


MODELS = {
    "Grass_Small.glb": (
        "cf058b57dab2bca7edfc1aac9869120e2f521c5592335d708c1636fdef271e02",
        "5a345f3585c62d4d6b56b096983110e036834cdb29c2ff0d5fd5191f0fb22918",
    ),
    "Grass_Large_Extruded.glb": (
        "b67044df69b502059d5e9114be41887473963aa42bf68602d9f1cb382b2a333f",
        "497b156f81329b3730832b2d53b42a3c4e4f0b227bbb3cec682b7db9e276d2ca",
    ),
}


def bake(path, original_hash, baked_hash):
    data = bytearray(path.read_bytes())
    digest = hashlib.sha256(data).hexdigest()
    if digest == baked_hash:
        return None
    if digest != original_hash:
        raise ValueError(f"{path.name}: expected the original or baked grass GLB")

    magic, version, length, json_size, kind = struct.unpack_from("<4sIII4s", data)
    binary_size, binary_kind = struct.unpack_from("<I4s", data, 20 + json_size)
    binary_start = 28 + json_size
    if (magic, version, length, kind, binary_kind) != (b"glTF", 2, len(data), b"JSON", b"BIN\x00") or binary_start + binary_size != len(data):
        raise ValueError(f"{path.name}: unexpected GLB layout")
    document = json.loads(data[20:20 + json_size])
    mesh, = document["meshes"]
    primitive, = mesh["primitives"]
    normal = document["accessors"][primitive["attributes"]["NORMAL"]]
    view = document["bufferViews"][normal["bufferView"]]
    offset = normal.get("byteOffset", 0)
    stride = view.get("byteStride", 12)
    if normal["componentType"] != 5126 or normal["type"] != "VEC3" or "sparse" in normal or view["buffer"] != 0 or stride != 12 or offset + normal["count"] * stride > view["byteLength"]:
        raise ValueError(f"{path.name}: expected packed float VEC3 normals")
    start = binary_start + view.get("byteOffset", 0) + offset
    for vertex in range(normal["count"]):
        entry = start + vertex * stride
        x, y, z = struct.unpack_from("<3f", data, entry)
        upward = (0.25 * x, 0.75 + 0.25 * y, 0.25 * z)
        length = math.hypot(*upward)
        struct.pack_into("<3f", data, entry, *(axis / length for axis in upward))
    if hashlib.sha256(data).hexdigest() != baked_hash:
        raise ValueError(f"{path.name}: baked result differs from the approved normals")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models-dir", type=Path, default=Path(__file__).resolve().parent / "assets" / "Models")
    parser.add_argument("--check", action="store_true", help="Verify the baked models without writing assets")
    args = parser.parse_args()
    paths = [(args.models_dir / name, hashes) for name, hashes in MODELS.items()]
    try:
        updates = [(path, bake(path, *hashes)) for path, hashes in paths]
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    changed = [(path, data) for path, data in updates if data is not None]
    if args.check and changed:
        parser.exit(1, "Out of date: " + ", ".join(path.name for path, _ in changed) + "\n")
    for path, data in changed:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
            temporary = Path(file.name)
            try:
                file.write(data)
                file.close()
                temporary.replace(path)
            finally:
                temporary.unlink(missing_ok=True)
    print(f"Checked {len(paths)} grass models. Updated {len(changed)}.")


if __name__ == "__main__":
    main()
