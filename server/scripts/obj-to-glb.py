import sys

import bpy


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()


def import_obj(path):
    if hasattr(bpy.ops.wm, "obj_import"):
        bpy.ops.wm.obj_import(filepath=path)
    else:
        bpy.ops.import_scene.obj(filepath=path)


def decimate_meshes(ratio):
    if ratio >= 0.99:
        return

    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue

        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        modifier = obj.modifiers.new(name="LowDetail", type="DECIMATE")
        modifier.ratio = ratio
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        obj.select_set(False)


def export_glb(path):
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
    )


def main():
    args = sys.argv[sys.argv.index("--") + 1 :]
    if len(args) < 2:
        raise SystemExit("Usage: blender --background --python obj-to-glb.py -- input.obj output.glb [ratio]")

    input_path = args[0]
    output_path = args[1]
    decimate_ratio = float(args[2]) if len(args) > 2 else 0.35

    clear_scene()
    import_obj(input_path)
    decimate_meshes(decimate_ratio)
    export_glb(output_path)


if __name__ == "__main__":
    main()
