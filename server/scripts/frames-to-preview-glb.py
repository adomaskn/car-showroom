import math
import os
import sys

import bpy


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()


def load_image(path):
    image = bpy.data.images.load(path)
    image.pack()
    return image


def create_image_material(name, image):
    material = bpy.data.materials.new(name=name)
    material.use_nodes = True
    material.use_backface_culling = False
    material.diffuse_color = (1.0, 1.0, 1.0, 1.0)

    nodes = material.node_tree.nodes
    principled = nodes.get("Principled BSDF")
    if not principled:
        return material

    texture_node = nodes.new(type="ShaderNodeTexImage")
    texture_node.image = image
    texture_node.extension = "CLIP"

    base_color = principled.inputs.get("Base Color")
    alpha = principled.inputs.get("Alpha")
    if base_color:
        material.node_tree.links.new(texture_node.outputs["Color"], base_color)
    if alpha:
        material.node_tree.links.new(texture_node.outputs["Alpha"], alpha)

    return material


def create_photo_plane(name, image_path, index, count):
    image = load_image(image_path)
    image_width = max(1, image.size[0])
    image_height = max(1, image.size[1])
    aspect = image_width / image_height

    plane_height = 1.8
    plane_width = plane_height * aspect
    half_width = plane_width / 2
    half_height = plane_height / 2

    mesh = bpy.data.meshes.new(name=f"{name}Mesh")
    vertices = [
        (-half_width, 0.0, -half_height),
        (half_width, 0.0, -half_height),
        (half_width, 0.0, half_height),
        (-half_width, 0.0, half_height),
    ]
    mesh.from_pydata(vertices, [], [(0, 1, 2, 3)])
    mesh.update()

    uv_layer = mesh.uv_layers.new(name="UVMap")
    uv_values = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop_index, uv in zip(mesh.polygons[0].loop_indices, uv_values):
        uv_layer.data[loop_index].uv = uv

    obj = bpy.data.objects.new(name=name, object_data=mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(create_image_material(f"{name}Material", image))

    if count == 1:
        angle = 0.0
    else:
        arc = math.radians(150)
        angle = -arc / 2 + (index * arc) / (count - 1)

    radius = 1.8
    obj.location = (
        math.sin(angle) * radius,
        math.cos(angle) * radius,
        half_height,
    )
    obj.rotation_euler = (0.0, 0.0, -angle)
    return obj


def create_reference_base():
    mesh = bpy.data.meshes.new(name="ScanPreviewBaseMesh")
    radius = 1.25
    height = 0.04
    sides = 12
    bottom = []
    top = []
    for index in range(sides):
        angle = (index / sides) * math.tau
        bottom.append((math.cos(angle) * radius, math.sin(angle) * radius, 0.0))
        top.append((math.cos(angle) * radius, math.sin(angle) * radius, height))

    vertices = bottom + top
    faces = []
    faces.append(tuple(range(sides - 1, -1, -1)))
    faces.append(tuple(range(sides, sides * 2)))
    for index in range(sides):
        next_index = (index + 1) % sides
        faces.append((index, next_index, next_index + sides, index + sides))

    mesh.from_pydata(vertices, [], faces)
    mesh.update()

    obj = bpy.data.objects.new(name="ScanPreviewBase", object_data=mesh)
    bpy.context.collection.objects.link(obj)

    material = bpy.data.materials.new(name="ScanPreviewBaseMaterial")
    material.use_backface_culling = False
    material.diffuse_color = (0.12, 0.12, 0.12, 1.0)
    obj.data.materials.append(material)


def export_glb(path):
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
    )


def main():
    args = sys.argv[sys.argv.index("--") + 1 :]
    if len(args) < 4:
        raise SystemExit(
            "Usage: blender --background --python frames-to-preview-glb.py -- output.glb frame1.jpg frame2.jpg frame3.jpg [...]"
        )

    output_path = os.path.abspath(args[0])
    image_paths = [os.path.abspath(path) for path in args[1:] if os.path.exists(path)]
    if len(image_paths) < 3:
        raise SystemExit("At least 3 image frames are required for preview generation.")

    clear_scene()
    for index, image_path in enumerate(image_paths):
        create_photo_plane(f"ScanFrame{index + 1:02d}", image_path, index, len(image_paths))

    create_reference_base()
    export_glb(output_path)


if __name__ == "__main__":
    main()
