"""Convert one LocalMoCap GLB to a baked FBX in Blender's background mode."""

import argparse
from math import ceil
from pathlib import Path
import sys

import bpy


def convert(source, dest, fps):
    if not bpy.app.background:
        raise RuntimeError("Run this converter in a separate Blender --background process.")
    if source.suffix.lower() != ".glb" or not source.is_file():
        raise ValueError(f"Expected a local GLB file: {source}")
    if dest.suffix.lower() != ".fbx" or dest.exists():
        raise ValueError(f"Choose a new .fbx file: {dest}")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    # Convert metres to centimetres on import. Avoid a 100x armature object scale.
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 0.01
    scene.render.fps = fps
    scene.render.fps_base = 1.0
    bpy.ops.import_scene.gltf(
        filepath=str(source), bone_heuristic="BLENDER", disable_bone_shape=True,
    )
    rigs = [obj for obj in scene.objects if obj.type == "ARMATURE"]
    if len(rigs) != 1 or "Hips" not in rigs[0].pose.bones:
        raise ValueError("Expected one LocalMoCap armature with Hips.")
    rig = rigs[0]
    action = rig.animation_data and rig.animation_data.action
    if not action or action.frame_range[1] <= 0:
        raise ValueError("Expected a non-empty animation on the armature.")
    meshes = [child for child in rig.children if child.type == "MESH"]
    if not meshes:
        raise ValueError("The armature has no child mesh.")
    bpy.ops.object.select_all(action="DESELECT")
    for obj in [rig, *meshes]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = rig

    scene.frame_start = 0
    # Include the last sample even if it is between two FBX frames.
    scene.frame_end = max(1, ceil(action.frame_range[1] - 0.0001))
    scene.frame_set(0)
    result = bpy.ops.export_scene.fbx(
        filepath=str(dest), use_selection=True, object_types={"ARMATURE", "MESH"},
        apply_unit_scale=True, axis_forward="-Y", axis_up="Z",
        mesh_smooth_type="FACE", add_leaf_bones=False, bake_anim=True,
        bake_anim_use_nla_strips=False, bake_anim_use_all_actions=False,
        bake_anim_step=1.0, bake_anim_simplify_factor=0.0,
    )
    if "FINISHED" not in result:
        raise RuntimeError(f"FBX export failed: {result}")
    print(f"{dest}: {len(rig.pose.bones)} bones, {scene.frame_end + 1} samples, {fps} fps")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("dest", type=Path, nargs="?")
    parser.add_argument("--fps", type=int, default=30, choices=range(1, 121), metavar="N")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    convert(args.source.resolve(), (args.dest or args.source.with_suffix(".fbx")).resolve(), args.fps)
