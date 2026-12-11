import bpy, json, sys, math
from mathutils import Quaternion

argv = sys.argv[sys.argv.index('--') + 1:]
fbx_path, out_path = argv[0], argv[1]

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)

bpy.ops.import_scene.fbx(filepath=fbx_path)
bpy.context.view_layer.update()

arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
print('ARMATURE:', arm.name if arm else None)
if arm is None:
    print('NO ARMATURE FOUND')
    sys.exit(1)

action = arm.animation_data.action if arm.animation_data else None
print('ACTION:', action.name if action else None)
if action:
    print('FRAME_RANGE:', tuple(action.frame_range))
print('FPS:', bpy.context.scene.render.fps, '/', bpy.context.scene.render.fps_base)

MIX = {
    'Hips': 'mixamorig:Hips', 'Spine2': 'mixamorig:Spine2',
    'Head': 'mixamorig:Head',
    'LeftArm': 'mixamorig:LeftArm', 'LeftForeArm': 'mixamorig:LeftForeArm',
    'RightArm': 'mixamorig:RightArm', 'RightForeArm': 'mixamorig:RightForeArm',
    'LeftUpLeg': 'mixamorig:LeftUpLeg', 'LeftLeg': 'mixamorig:LeftLeg', 'LeftFoot': 'mixamorig:LeftFoot',
    'RightUpLeg': 'mixamorig:RightUpLeg', 'RightLeg': 'mixamorig:RightLeg', 'RightFoot': 'mixamorig:RightFoot',
}
OUR_PARENT = {
    'Hips': None, 'Spine2': 'Hips', 'Head': 'Spine2',
    'LeftArm': 'Spine2', 'LeftForeArm': 'LeftArm',
    'RightArm': 'Spine2', 'RightForeArm': 'RightArm',
    'LeftUpLeg': 'Hips', 'LeftLeg': 'LeftUpLeg', 'LeftFoot': 'LeftLeg',
    'RightUpLeg': 'Hips', 'RightLeg': 'RightUpLeg', 'RightFoot': 'RightLeg',
}
ORDER = ['Hips', 'Spine2', 'Head', 'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm',
         'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot']

pose_bones = arm.pose.bones
missing = [k for k, v in MIX.items() if v not in pose_bones]
print('MISSING BONES:', missing)

rest_bones = arm.data.bones
bind_q = {}
for key, name in MIX.items():
    if name in rest_bones:
        bind_q[key] = rest_bones[name].matrix_local.to_quaternion().normalized()
hips_rest_z = rest_bones[MIX['Hips']].head_local.z if MIX['Hips'] in rest_bones else 0.0
print('HIPS REST Z:', hips_rest_z)

start = int(action.frame_range[0]) if action else 0
end = int(action.frame_range[1]) if action else 0
print('EXPORT FRAMES:', start, end)

QC = Quaternion((1, 0, 0), -math.pi / 2)
QC_INV = QC.inverted()

out_frames = {k: [] for k in ORDER}
hips_dy = []
for f in range(start, end + 1):
    bpy.context.scene.frame_set(f)
    bpy.context.view_layer.update()
    delta_world = {}
    for key in ORDER:
        name = MIX[key]
        if name not in pose_bones or key not in bind_q:
            delta_world[key] = Quaternion((1, 0, 0), 0)
            continue
        q_frame = pose_bones[name].matrix.to_quaternion().normalized()
        delta_world[key] = q_frame @ bind_q[key].inverted()
    for key in ORDER:
        parent = OUR_PARENT[key]
        if parent is None:
            local = delta_world[key]
        else:
            local = delta_world[parent].inverted() @ delta_world[key]
        q3 = QC @ local @ QC_INV
        q3.normalize()
        out_frames[key].append([round(q3.x, 5), round(q3.y, 5), round(q3.z, 5), round(q3.w, 5)])
    hips_dy.append(round(pose_bones[MIX['Hips']].head.z - hips_rest_z, 5))

data = {
    'fps': bpy.context.scene.render.fps / max(1e-6, bpy.context.scene.render.fps_base),
    'frameCount': end - start + 1,
    'hipsDy': hips_dy,
    'joints': out_frames,
}
with open(out_path, 'w') as fh:
    json.dump(data, fh)
print('WROTE', out_path, 'frames=', data['frameCount'], 'fps=', data['fps'])