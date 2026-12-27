"""Bake outward sphere normals into the demo's tree foliage GLBs."""

import argparse
import json
import math
import struct
from pathlib import Path


def read_accessor(document, index, binary_offset, fmt):
    accessor = document["accessors"][index]
    view = document["bufferViews"][accessor["bufferView"]]
    size = struct.calcsize(fmt)
    relative_start = accessor.get("byteOffset", 0)
    length = accessor["count"] * size
    if view.get("byteStride", size) != size or view.get("buffer", 0) != 0 or relative_start + length > view["byteLength"]:
        raise ValueError("Expected a tightly packed accessor in the GLB binary chunk")
    start = binary_offset + view.get("byteOffset", 0) + relative_start
    return start, start + length


def pine_branches(vertex_count, triangles):
    # A pine's needles form separate fans. Give each fan a rounded volume.
    parents = list(range(vertex_count))

    def root(index):
        while index != parents[index]:
            index = parents[index]
        return index

    for a, b, c in triangles:
        first = root(a)
        parents[root(b)] = first
        parents[root(c)] = first

    branches = {}
    for index in range(vertex_count):
        branches.setdefault(root(index), []).append(index)
    return branches.values()


def bake(path):
    data = bytearray(path.read_bytes())
    magic, version, length, json_size, chunk_type = struct.unpack_from("<4sIII4s", data)
    if (magic, version, length, chunk_type) != (b"glTF", 2, len(data), b"JSON"):
        raise ValueError(f"Unsupported GLB format in {path.name}")
    binary_offset = 28 + json_size
    document = json.loads(data[20:20 + json_size])
    [mesh] = document["meshes"]
    [primitive] = mesh["primitives"]
    position_start, position_end = read_accessor(document, primitive["attributes"]["POSITION"], binary_offset, "<3f")
    normal_start, normal_end = read_accessor(document, primitive["attributes"]["NORMAL"], binary_offset, "<3f")
    if position_end - position_start != normal_end - normal_start:
        raise ValueError(f"Expected one normal per vertex in {path.name}")
    positions = list(struct.iter_unpack("<3f", data[position_start:position_end]))

    groups = [range(len(positions))]
    if path.name.startswith("PineTree_"):
        index_accessor = document["accessors"][primitive["indices"]]
        index_type = {5123: "H", 5125: "I"}[index_accessor["componentType"]]
        start, end = read_accessor(document, primitive["indices"], binary_offset, f"<{index_type}")
        groups = pine_branches(len(positions), struct.iter_unpack(f"<3{index_type}", data[start:end]))

    normals = bytearray(normal_end - normal_start)
    for group in groups:
        axes = list(zip(*(positions[index] for index in group)))
        # Place the center just below the middle to keep the crown lit on its flanks.
        center = [min(axis) + (max(axis) - min(axis)) * fraction for axis, fraction in zip(axes, (0.5, 0.42, 0.5))]
        for index in group:
            offset = [value - origin for value, origin in zip(positions[index], center)]
            length = math.hypot(*offset)
            normal = [value / length for value in offset] if length > 1e-8 else (0.0, 1.0, 0.0)
            struct.pack_into("<3f", normals, index * 12, *normal)

    if data[normal_start:normal_end] == normals:
        return None
    data[normal_start:normal_end] = normals
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check the generated normals without writing assets")
    args = parser.parse_args()
    models = Path(__file__).resolve().parent / "assets" / "Models"
    paths = [models / f"{species}Tree_{variant}_Leaves.glb" for species in ("Birch", "Maple", "Normal", "Pine") for variant in range(1, 5)]
    updates = [(path, bake(path)) for path in paths]
    changed = [(path, data) for path, data in updates if data is not None]
    if args.check and changed:
        parser.exit(1, "Out of date: " + ", ".join(path.name for path, _ in changed) + "\n")
    for path, data in changed:
        path.write_bytes(data)
    print(f"Checked {len(paths)} canopy models. Updated {len(changed)}.")


if __name__ == "__main__":
    main()
