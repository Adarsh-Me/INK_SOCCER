import bpy, os, json, inspect

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
GLB = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
TMP = os.path.join(ROOT, "harness", "character", "out", "_roundtrip.glb")

def wipe():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def imp(path):
    bpy.ops.import_scene.gltf(filepath=path)

def stats(tag):
    arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
    mesh = next((o for o in bpy.data.objects if o.type == 'MESH'), None)
    print("[%s] objects=%d objs=%s" % (tag, len(bpy.data.objects),
                                       [(o.type, o.name) for o in bpy.data.objects]))
    print("[%s] bones=%d actions=%d verts=%d polys=%d mats=%s" % (
        tag, len(arm.data.bones) if arm else -1, len(bpy.data.actions),
        len(mesh.data.vertices) if mesh else -1,
        len(mesh.data.polygons) if mesh else -1,
        [m.name if m else None for m in mesh.data.materials] if mesh else None))
    if arm and arm.animation_data:
        print("[%s] arm.anim.action=%s nla=%d" % (
            tag, arm.animation_data.action.name if arm.animation_data.action else None,
            len(arm.animation_data.nla_tracks)))
    names = sorted(a.name for a in bpy.data.actions)
    print("[%s] actions: %s" % (tag, ", ".join(names[:8]) + (" ..." if len(names) > 8 else "")))
    return arm, mesh, names

wipe()
imp(GLB)
arm, mesh, names0 = stats("import1")

# check what props the exporter takes
props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
want = dict(
    filepath=TMP, export_format='GLB', use_selection=False,
    export_animations=True, export_skins=True, export_yup=True,
    export_animation_mode='ACTIONS', export_apply=False,
    export_vertex_color='NONE', export_attributes=False,
    export_morph=False, export_cameras=False, export_lights=False,
    export_bake_animation=False, export_optimize_animation_size=False,
    export_frame_range=False, export_force_sampling=True,
    export_nla_strips=False, export_anim_single_armature=True,
    export_reset_pose_bones=True, export_materials='EXPORT',
    export_texture_dir='', export_image_format='NONE',
    export_extras=False, export_anim_slide_to_zero=False,
)
kwargs = {k: v for k, v in want.items() if k in props or k == 'filepath'}
print("dropped props:", sorted(set(want) - set(kwargs)))
print("using:", sorted(kwargs))

# delete the factory junk that came with the factory scene (none when empty), keep armature+mesh
bpy.ops.export_scene.gltf(**kwargs)
print("exported", os.path.getsize(TMP))

wipe()
imp(TMP)
arm2, mesh2, names1 = stats("import2")
print("ACTION SET EQUAL:", set(names0) == set(names1))
print("MISSING:", sorted(set(names0) - set(names1)))
print("EXTRA:", sorted(set(names1) - set(names0)))
print("IMAGES:", len(bpy.data.images), [i.name for i in bpy.data.images])
bpy.ops.wm.quit_blender()
