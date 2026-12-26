# One-off: synthesize a high-poly stress source (~1.3M tris) from rock_face_01
# to prove the decimator handles aggressive reduction (spec: 1.77M tri cliffs).
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=r"tools\bake-assets\sources\rock_face_01\rock_face_01_2k.gltf")
for o in bpy.data.objects:
    if o.type == "MESH":
        m = o.modifiers.new("sub", "SUBSURF")
        m.subdivision_type = "SIMPLE"
        m.levels = 3
        m.render_levels = 3
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        bpy.ops.object.modifier_apply(modifier=m.name)
        o.data.calc_loop_triangles()
        print("STRESS TRIS:", len(o.data.loop_triangles))
bpy.ops.export_scene.gltf(filepath=r"tools\bake-assets\sources\stress_1m3.glb", export_format="GLB")
print("EXPORTED")