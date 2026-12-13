import bpy, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
fbx_path, glb_path = argv[0], argv[1]

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.ops.import_scene.fbx(filepath=fbx_path)
bpy.context.view_layer.update()

print('=== OBJECTS ===')
for o in bpy.data.objects:
    extra = ''
    if o.type == 'MESH':
        mats = [m.name if m else 'None' for m in o.data.materials]
        extra = f'verts={len(o.data.vertices)} polys={len(o.data.polygons)} mats={mats}'
    print(o.type, '|', o.name, '|', extra)

arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
if arm:
    action = arm.animation_data.action if arm.animation_data else None
    print('ACTION:', action.name if action else None, tuple(action.frame_range) if action else '')
    print('FPS:', bpy.context.scene.render.fps, '/', bpy.context.scene.render.fps_base)
    bones = arm.data.bones
    print('BONE COUNT:', len(bones))
    print('BONES:', ','.join(b.name for b in bones)[:600])
    # rest-pose extremes (head_local z is up in Blender)
    zs = [b.head_local.z for b in bones]
    tails = [b.tail_local.z for b in bones]
    heads_top = bones.get('mixamorig:HeadTop_End') or bones.get('HeadTop_End')
    print('REST Z span: min=%.3f max=%.3f' % (min(min(zs), min(tails)), max(max(zs), max(tails))))
    if heads_top:
        print('HEADTOP rest z=%.3f' % heads_top.head_local.z)
    hips = bones.get('mixamorig:Hips') or bones.get('Hips')
    if hips:
        print('HIPS rest head_local=', tuple(round(v,3) for v in hips.head_local))

print('=== EXPORT GLB ===')
try:
    bpy.ops.export_scene.gltf(filepath=glb_path, export_format='GLB', export_materials='NONE',
                              export_animations=True, export_skins=True, export_frame_range=True,
                              export_apply=False, use_selection=False)
    print('EXPORT OK')
except Exception as e:
    print('EXPORT FAIL:', repr(e))