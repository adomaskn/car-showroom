import math
import os
import sys

import bpy


MAX_TEXTURE_DIMENSION = 768


def clamp(value, low=0.0, high=1.0):
    return max(low, min(high, value))


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()


def load_image(path, pack=False):
    image = bpy.data.images.load(path)
    largest_dimension = max(image.size[0], image.size[1])
    if largest_dimension > MAX_TEXTURE_DIMENSION:
        scale = MAX_TEXTURE_DIMENSION / largest_dimension
        image.scale(
            max(1, round(image.size[0] * scale)),
            max(1, round(image.size[1] * scale)),
        )
    if pack:
        image.pack()
    return image


def sample_color(image, u, v, pixels=None):
    width = max(1, image.size[0])
    height = max(1, image.size[1])
    x = int(clamp(u) * (width - 1))
    y = int(clamp(v) * (height - 1))
    offset = (y * width + x) * 4
    pixels = pixels if pixels is not None else image.pixels
    return (pixels[offset], pixels[offset + 1], pixels[offset + 2])


def luma(color):
    return color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722


def color_distance(a, b):
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


def average_color(colors):
    count = max(1, len(colors))
    return (
        sum(color[0] for color in colors) / count,
        sum(color[1] for color in colors) / count,
        sum(color[2] for color in colors) / count,
    )


def background_color(image, pixels=None):
    points = [
        (0.03, 0.03),
        (0.97, 0.03),
        (0.03, 0.97),
        (0.97, 0.97),
        (0.50, 0.03),
        (0.50, 0.97),
    ]
    return average_color([sample_color(image, u, v, pixels) for u, v in points])


def center_weight(u, v):
    nx = abs((u - 0.5) * 2.0)
    ny = abs((v - 0.5) * 2.0)
    superellipse = (nx / 0.96) ** 4 + (ny / 0.90) ** 4
    return clamp((1.25 - superellipse) / 0.75)


def foreground_weight(image, bg_color, u, v, pixels=None):
    color = sample_color(image, u, v, pixels)
    base = clamp((color_distance(color, bg_color) - 0.12) / 0.34)
    edge = abs(luma(color) - luma(sample_color(image, u + 0.012, v, pixels)))
    edge += abs(luma(color) - luma(sample_color(image, u - 0.012, v, pixels)))
    edge += abs(luma(color) - luma(sample_color(image, u, v + 0.012, pixels)))
    edge += abs(luma(color) - luma(sample_color(image, u, v - 0.012, pixels)))
    return clamp(max(base, edge * 2.6) * (0.35 + center_weight(u, v) * 0.65))


def score_image(path):
    image = load_image(path)
    bg_color = background_color(image)
    samples = 18
    score = 0.0
    coverage = 0.0
    for row in range(samples):
        v = (row + 0.5) / samples
        for col in range(samples):
            u = (col + 0.5) / samples
            weight = foreground_weight(image, bg_color, u, v)
            score += weight * (0.25 + center_weight(u, v))
            coverage += weight

    bpy.data.images.remove(image)
    normalized_coverage = coverage / (samples * samples)
    coverage_penalty = 1.0 - clamp(abs(normalized_coverage - 0.38) / 0.55)
    return score * (0.55 + coverage_penalty * 0.45)


def choose_representative_image(image_paths):
    return image_paths[0]


def create_textured_material(name, image):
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
    roughness = principled.inputs.get("Roughness")
    if base_color:
        material.node_tree.links.new(texture_node.outputs["Color"], base_color)
    if roughness:
        roughness.default_value = 0.82

    return material


def create_solid_material():
    material = bpy.data.materials.new(name="ReliefSideMaterial")
    material.diffuse_color = (0.16, 0.16, 0.16, 1.0)
    material.use_backface_culling = False
    return material


def build_relief_mesh(image, grid_size, relief_depth):
    image_width = max(1, image.size[0])
    image_height = max(1, image.size[1])
    pixels = list(image.pixels[:])
    aspect = image_width / image_height
    if aspect >= 1.0:
        cols = grid_size
        rows = max(12, round(grid_size / aspect))
    else:
        rows = grid_size
        cols = max(12, round(grid_size * aspect))

    height = 2.0
    width = height * aspect
    half_width = width / 2.0
    half_height = height / 2.0
    back_depth = -max(0.04, relief_depth * 0.16)
    bg_color = background_color(image, pixels)

    depth_values = []
    weight_values = []
    for row in range(rows + 1):
        v = row / rows
        depth_row = []
        weight_row = []
        for col in range(cols + 1):
            u = col / cols
            color = sample_color(image, u, v, pixels)
            brightness = luma(color)
            weight = foreground_weight(image, bg_color, u, v, pixels)
            edge = abs(brightness - luma(sample_color(image, u + 0.01, v, pixels)))
            edge += abs(brightness - luma(sample_color(image, u, v + 0.01, pixels)))
            raised = (1.0 - brightness) * 0.62 + edge * 2.0 + 0.10
            depth_row.append(clamp(raised) * relief_depth * weight)
            weight_row.append(weight)
        depth_values.append(depth_row)
        weight_values.append(weight_row)

    included = []
    included_count = 0
    for row in range(rows):
        included_row = []
        for col in range(cols):
            average_weight = (
                weight_values[row][col]
                + weight_values[row + 1][col]
                + weight_values[row][col + 1]
                + weight_values[row + 1][col + 1]
            ) / 4.0
            u = (col + 0.5) / cols
            v = (row + 0.5) / rows
            keep = average_weight > 0.18 or center_weight(u, v) > 0.72
            included_row.append(keep)
            if keep:
                included_count += 1
        included.append(included_row)

    if included_count < max(12, rows * cols * 0.10):
        for row in range(rows):
            for col in range(cols):
                u = (col + 0.5) / cols
                v = (row + 0.5) / rows
                included[row][col] = center_weight(u, v) > 0.42

    vertices = []
    front_index = []
    back_index = []
    for row in range(rows + 1):
        v = row / rows
        z = (v - 0.5) * height
        front_row = []
        back_row = []
        for col in range(cols + 1):
            u = col / cols
            x = (u - 0.5) * width
            front_row.append(len(vertices))
            vertices.append((x, depth_values[row][col], z))
            back_row.append(len(vertices))
            vertices.append((x, back_depth, z))
        front_index.append(front_row)
        back_index.append(back_row)

    faces = []
    material_indices = []

    def add_face(indices, material_index):
        faces.append(tuple(indices))
        material_indices.append(material_index)

    for row in range(rows):
        for col in range(cols):
            if not included[row][col]:
                continue

            f00 = front_index[row][col]
            f10 = front_index[row][col + 1]
            f11 = front_index[row + 1][col + 1]
            f01 = front_index[row + 1][col]
            b00 = back_index[row][col]
            b10 = back_index[row][col + 1]
            b11 = back_index[row + 1][col + 1]
            b01 = back_index[row + 1][col]

            add_face((f00, f10, f11, f01), 0)
            add_face((b01, b11, b10, b00), 1)

            if row == 0 or not included[row - 1][col]:
                add_face((f10, f00, b00, b10), 1)
            if row == rows - 1 or not included[row + 1][col]:
                add_face((f01, f11, b11, b01), 1)
            if col == 0 or not included[row][col - 1]:
                add_face((f00, f01, b01, b00), 1)
            if col == cols - 1 or not included[row][col + 1]:
                add_face((f11, f10, b10, b11), 1)

    mesh = bpy.data.meshes.new(name="PhotoReliefMesh")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()

    uv_layer = mesh.uv_layers.new(name="UVMap")
    for polygon in mesh.polygons:
        polygon.material_index = material_indices[polygon.index]
        for loop_index in polygon.loop_indices:
            vertex = mesh.vertices[mesh.loops[loop_index].vertex_index].co
            uv_layer.data[loop_index].uv = (
                clamp((vertex.x + half_width) / width),
                clamp((vertex.z + half_height) / height),
            )

    obj = bpy.data.objects.new(name="PhotoRelief", object_data=mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(create_textured_material("PhotoReliefTexture", image))
    obj.data.materials.append(create_solid_material())
    return obj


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
            "Usage: blender --background --python frames-to-relief-glb.py -- output.glb grid depth frame1.jpg [frame2.jpg ...]"
        )

    output_path = os.path.abspath(args[0])
    grid_size = int(float(args[1]))
    relief_depth = float(args[2])
    image_paths = [os.path.abspath(path) for path in args[3:] if os.path.exists(path)]
    if not image_paths:
        raise SystemExit("At least one image frame is required for relief generation.")

    source_image_path = choose_representative_image(image_paths)
    print(f"Using photo relief source: {source_image_path}")

    clear_scene()
    image = load_image(source_image_path, pack=True)
    build_relief_mesh(image, grid_size, relief_depth)
    export_glb(output_path)


if __name__ == "__main__":
    main()
