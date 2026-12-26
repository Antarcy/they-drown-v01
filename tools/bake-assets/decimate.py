# Headless Blender decimation script for tools/bake-assets/bake.mjs
# Usage: blender.exe --background --python decimate.py -- --in <file> --out <file.glb> --target <tris>
# Prints a single JSON line to stdout: {"trisBefore":N,"trisAfter":M,...}
import sys, json, time
import bpy

def get_arg(name, default=None):
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    else:
        argv = []
    if name in argv:
        i = argv.index(name)
        if i + 1 < len(argv):
            return argv[i + 1]
    return default

def count_tris():
    total = 0
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            total += len(obj.data.loop_triangles)
    return total

def main():
    t0 = time.time()
    src = get_arg("--in")
    dst = get_arg("--out")
    target = int(get_arg("--target", "0"))
    if not src or not dst:
        print(json.dumps({"error": "missing --in/--out"}))
        sys.exit(2)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    if src.lower().endswith(".glb"):
        bpy.ops.import_scene.gltf(filepath=src)
    else:
        bpy.ops.import_scene.gltf(filepath=src)  # .gltf (sidecar files must sit next to it)

    before = count_tris()
    after = before
    if target > 0 and before > target:
        ratio = max(0.001, min(1.0, target / before))
        for obj in bpy.data.objects:
            if obj.type != "MESH":
                continue
            if obj.data.shape_keys:
                continue  # cannot decimate shape-keyed meshes
            mod = obj.modifiers.new(name="BakeDecimate", type="DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = ratio
            bpy.context.view_layer.objects.active = obj
            obj.select_set(True)
            bpy.ops.object.modifier_apply(modifier=mod.name)
            obj.select_set(False)
        after = count_tris()

    bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB")
    print(json.dumps({
        "trisBefore": before,
        "trisAfter": after,
        "target": target,
        "decimateRatio": round(max(0.001, min(1.0, target / before)), 6) if (target > 0 and before > target) else 1.0,
        "decimated": after < before,
        "timeS": round(time.time() - t0, 2),
    }))

main()