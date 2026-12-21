import bpy
import bmesh
import math
import os
from mathutils import Matrix

OUT_DIR = "/workspace/assets/models"
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, metallic=0.1, roughness=0.4, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        elif "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = (*emission, 1.0)
    return mat


def add_box_uv_and_vc(obj, top_tint=(1.05, 1.03, 1.0), bot_tint=(0.74, 0.72, 0.76)):
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    uv_layer = bm.loops.layers.uv.verify()
    color_layer = bm.loops.layers.color.verify()

    zs = [v.co.z for v in bm.verts]
    zmin = min(zs) if zs else 0.0
    zmax = max(zs) if zs else 1.0
    zspan = max(zmax - zmin, 1e-4)

    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * 0.5, co.y * 0.5
            elif ax >= ay:
                u, v = co.y * 0.5, co.z * 0.5
            else:
                u, v = co.x * 0.5, co.z * 0.5
            loop[uv_layer].uv = (u, v)
            t = max(0.0, min(1.0, (co.z - zmin) / zspan))
            r = bot_tint[0] + (top_tint[0] - bot_tint[0]) * t
            g = bot_tint[1] + (top_tint[1] - bot_tint[1]) * t
            b = bot_tint[2] + (top_tint[2] - bot_tint[2]) * t
            loop[color_layer] = (min(1.0, r), min(1.0, g), min(1.0, b), 1.0)

    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True


def create_mesh_obj(name, bm, mat, location=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    if mat:
        obj.data.materials.append(mat)
    add_box_uv_and_vc(obj)
    return obj


def add_extruded_profile(bm, points_yz, half_width_x, bevel_scale=0.84):
    n = len(points_yz)
    rings = [
        (-half_width_x, bevel_scale),
        (-half_width_x * 0.55, 1.0),
        (half_width_x * 0.55, 1.0),
        (half_width_x, bevel_scale),
    ]
    cy = sum(p[0] for p in points_yz) / n
    cz = sum(p[1] for p in points_yz) / n
    ring_verts = []
    for x_off, sc in rings:
        rv = []
        for py, pz in points_yz:
            y = cy + (py - cy) * sc
            z = cz + (pz - cz) * sc
            rv.append(bm.verts.new((x_off, y, z)))
        ring_verts.append(rv)
    for r in range(len(ring_verts) - 1):
        r0 = ring_verts[r]
        r1 = ring_verts[r + 1]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
    bm.faces.new(list(reversed(ring_verts[0])))
    bm.faces.new(ring_verts[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)


def make_wheel_obj(name, radius, width, tire_mat, rim_mat, location):
    bm_tire = bmesh.new()
    segs = 20
    profile = [
        (-width * 0.5, radius * 0.62),
        (-width * 0.5, radius * 0.90),
        (-width * 0.34, radius),
        (width * 0.34, radius),
        (width * 0.5, radius * 0.90),
        (width * 0.5, radius * 0.62),
    ]
    p_len = len(profile)
    rings = []
    for s in range(segs):
        ang = 2.0 * math.pi * s / segs
        ca, sa = math.cos(ang), math.sin(ang)
        ring = []
        for px, pr in profile:
            ring.append(bm_tire.verts.new((px, pr * ca, pr * sa)))
        rings.append(ring)
    for s in range(segs):
        r0 = rings[s]
        r1 = rings[(s + 1) % segs]
        for p in range(p_len):
            q = (p + 1) % p_len
            bm_tire.faces.new((r0[p], r1[p], r1[q], r0[q]))
    bmesh.ops.recalc_face_normals(bm_tire, faces=bm_tire.faces)
    tire_obj = create_mesh_obj(name, bm_tire, tire_mat, location=location)

    bm_rim = bmesh.new()
    bmesh.ops.create_cone(
        bm_rim,
        cap_ends=True,
        cap_tris=False,
        segments=14,
        radius1=radius * 0.63,
        radius2=radius * 0.63,
        depth=width * 0.62,
        matrix=Matrix.Rotation(math.pi * 0.5, 4, 'Y'),
    )
    rim_obj = create_mesh_obj(name + "_Rim", bm_rim, rim_mat, location=(0, 0, 0))
    rim_obj.parent = tire_obj
    return tire_obj


def build_cross_bike():
    reset_scene()
    # Vibrant sunset orange & turquoise beach scrambler/cross bike
    mat_paint = make_mat("BodyPaint", (1.0, 0.45, 0.08), metallic=0.42, roughness=0.28)
    mat_frame = make_mat("Carbon", (0.14, 0.14, 0.17), metallic=0.5, roughness=0.42)
    mat_chrome = make_mat("Chrome", (0.86, 0.88, 0.92), metallic=0.92, roughness=0.14)
    mat_seat = make_mat("Seat", (0.16, 0.14, 0.16), metallic=0.05, roughness=0.78)
    mat_tire = make_mat("Tire", (0.06, 0.06, 0.07), metallic=0.05, roughness=0.88)
    mat_rim = make_mat("Rim", (0.95, 0.78, 0.22), metallic=0.85, roughness=0.22)
    mat_headlight = make_mat("Headlight", (1.0, 0.96, 0.85), metallic=0.0, roughness=0.1, emission=(1.0, 0.95, 0.8), emission_strength=4.2)
    mat_taillight = make_mat("Taillight", (1.0, 0.10, 0.12), metallic=0.0, roughness=0.1, emission=(1.0, 0.10, 0.12), emission_strength=4.5)

    # Rider materials (consistent names with sportbike for tinting)
    mat_jacket = make_mat("RiderJacket", (0.12, 0.22, 0.34), metallic=0.08, roughness=0.65)
    mat_accent = make_mat("RiderAccent", (1.0, 0.78, 0.15), metallic=0.15, roughness=0.35, emission=(1.0, 0.72, 0.12), emission_strength=1.0)
    mat_helmet = make_mat("Helmet", (0.95, 0.95, 0.97), metallic=0.4, roughness=0.2)
    mat_visor = make_mat("Visor", (0.08, 0.82, 0.95), metallic=0.85, roughness=0.1)

    root = bpy.data.objects.new("CrossBikeRoot", None)
    bpy.context.collection.objects.link(root)

    # Taller knobby off-road wheels (radius 0.37 -> min_z = 0.0)
    wf = make_wheel_obj("WheelFront", 0.37, 0.16, mat_tire, mat_rim, (0.0, -0.82, 0.37))
    wr = make_wheel_obj("WheelRear", 0.37, 0.21, mat_tire, mat_rim, (0.0, 0.78, 0.37))
    wf.parent = root
    wr.parent = root

    # High front mudguard + tank + sharp rear dirtbike fender
    bm_body = bmesh.new()
    # Tank & side shrouds
    tank_prof = [
        (-0.56, 0.94),
        (-0.24, 1.08),
        (0.10, 0.96),
        (0.10, 0.74),
        (-0.44, 0.72),
    ]
    add_extruded_profile(bm_body, tank_prof, 0.21, bevel_scale=0.85)
    # High front motocross beak fender
    fend_f = [(-1.12, 0.86), (-0.70, 0.94), (-0.64, 0.88), (-1.06, 0.81)]
    add_extruded_profile(bm_body, fend_f, 0.11, bevel_scale=0.9)
    # High rear motocross tail fender
    fend_r = [(0.55, 0.96), (1.14, 1.10), (1.10, 1.03), (0.52, 0.89)]
    add_extruded_profile(bm_body, fend_r, 0.12, bevel_scale=0.9)
    # Front number plate cowl
    bmesh.ops.create_cube(bm_body, size=1.0, matrix=Matrix.Translation((0, -0.66, 1.06)) @ Matrix.Rotation(math.radians(-22), 4, 'X') @ Matrix.Diagonal((0.26, 0.08, 0.30, 1.0)))
    body = create_mesh_obj("CrossBody", bm_body, mat_paint)
    body.parent = root

    # Long motocross bench seat
    bm_seat = bmesh.new()
    seat_prof = [(-0.18, 0.98), (0.64, 0.98), (0.68, 0.88), (-0.14, 0.86)]
    add_extruded_profile(bm_seat, seat_prof, 0.14, bevel_scale=0.88)
    seat = create_mesh_obj("CrossSeat", bm_seat, mat_seat)
    seat.parent = root

    # Exposed rugged tubular chassis & engine block
    bm_frame = bmesh.new()
    bmesh.ops.create_cube(bm_frame, size=1.0, matrix=Matrix.Translation((0, 0.04, 0.56)) @ Matrix.Diagonal((0.30, 0.66, 0.42, 1.0)))
    # Swingarm to rear wheel
    for sx in (-0.15, 0.15):
        bmesh.ops.create_cube(bm_frame, size=1.0, matrix=Matrix.Translation((sx, 0.46, 0.42)) @ Matrix.Rotation(math.radians(8), 4, 'X') @ Matrix.Diagonal((0.06, 0.72, 0.09, 1.0)))
    frame = create_mesh_obj("CrossFrame", bm_frame, mat_frame)
    frame.parent = root

    # Tall long-travel front forks + wide motocross handlebars + high side exhaust
    bm_ch = bmesh.new()
    for sx in (-0.13, 0.13):
        mat_f = Matrix.Translation((sx, -0.68, 0.72)) @ Matrix.Rotation(math.radians(-24), 4, 'X')
        bmesh.ops.create_cone(bm_ch, cap_ends=True, segments=10, radius1=0.032, radius2=0.036, depth=0.84, matrix=mat_f)
    # Wide motocross handlebars
    bmesh.ops.create_cone(
        bm_ch, cap_ends=True, segments=10, radius1=0.022, radius2=0.022, depth=0.82,
        matrix=Matrix.Translation((0, -0.50, 1.18)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y')
    )
    # High right-side scrambler exhaust muffler (-X is right side in glTF)
    bmesh.ops.create_cone(
        bm_ch, cap_ends=True, segments=12, radius1=0.058, radius2=0.048, depth=0.72,
        matrix=Matrix.Translation((-0.22, 0.62, 0.78)) @ Matrix.Rotation(math.radians(78), 4, 'X')
    )
    ch = create_mesh_obj("CrossChrome", bm_ch, mat_chrome)
    ch.parent = root

    # Headlight & Taillight
    bm_hl = bmesh.new()
    bmesh.ops.create_cube(bm_hl, size=1.0, matrix=Matrix.Translation((0, -0.72, 1.04)) @ Matrix.Diagonal((0.20, 0.08, 0.14, 1.0)))
    hl = create_mesh_obj("Headlight", bm_hl, mat_headlight)
    hl.parent = root

    bm_tl = bmesh.new()
    bmesh.ops.create_cube(bm_tl, size=1.0, matrix=Matrix.Translation((0, 1.08, 1.02)) @ Matrix.Diagonal((0.18, 0.08, 0.08, 1.0)))
    tl = create_mesh_obj("Taillight", bm_tl, mat_taillight)
    tl.parent = root

    # Upright energetic motocross rider
    bm_rider = bmesh.new()
    bmesh.ops.create_icosphere(bm_rider, subdivisions=2, radius=0.18, matrix=Matrix.Translation((0, 0.24, 1.04)) @ Matrix.Diagonal((1.1, 1.05, 0.85, 1.0)))
    bmesh.ops.create_cone(
        bm_rider, cap_ends=True, segments=12, radius1=0.16, radius2=0.22, depth=0.56,
        matrix=Matrix.Translation((0, 0.08, 1.36)) @ Matrix.Rotation(math.radians(-22), 4, 'X')
    )
    for sx in (-0.25, 0.25):
        bmesh.ops.create_cone(
            bm_rider, cap_ends=True, segments=8, radius1=0.055, radius2=0.068, depth=0.50,
            matrix=Matrix.Translation((sx * 1.25, -0.22, 1.32)) @ Matrix.Rotation(math.radians(70), 4, 'X')
        )
        bmesh.ops.create_cone(
            bm_rider, cap_ends=True, segments=8, radius1=0.085, radius2=0.070, depth=0.44,
            matrix=Matrix.Translation((sx * 0.9, 0.14, 0.84)) @ Matrix.Rotation(math.radians(-48), 4, 'X')
        )
        bmesh.ops.create_cone(
            bm_rider, cap_ends=True, segments=8, radius1=0.068, radius2=0.055, depth=0.42,
            matrix=Matrix.Translation((sx * 0.9, 0.18, 0.56)) @ Matrix.Rotation(math.radians(22), 4, 'X')
        )
    rider = create_mesh_obj("RiderBody", bm_rider, mat_jacket)
    rider.parent = root

    # Jersey back stripe
    bm_st = bmesh.new()
    bmesh.ops.create_cube(
        bm_st, size=1.0,
        matrix=Matrix.Translation((0, 0.21, 1.44)) @ Matrix.Rotation(math.radians(-22), 4, 'X') @ Matrix.Diagonal((0.16, 0.04, 0.42, 1.0))
    )
    st = create_mesh_obj("RiderStripe", bm_st, mat_accent)
    st.parent = root

    # Motocross helmet with peak visor + goggles
    bm_helm = bmesh.new()
    bmesh.ops.create_icosphere(bm_helm, subdivisions=3, radius=0.165, matrix=Matrix.Translation((0, -0.04, 1.72)) @ Matrix.Diagonal((0.95, 1.18, 1.0, 1.0)))
    # Helmet motocross peak
    bmesh.ops.create_cube(bm_helm, size=1.0, matrix=Matrix.Translation((0, -0.22, 1.82)) @ Matrix.Rotation(math.radians(14), 4, 'X') @ Matrix.Diagonal((0.20, 0.18, 0.03, 1.0)))
    helm = create_mesh_obj("RiderHelmet", bm_helm, mat_helmet)
    helm.parent = root

    bm_vis = bmesh.new()
    bmesh.ops.create_icosphere(bm_vis, subdivisions=2, radius=0.155, matrix=Matrix.Translation((0, -0.10, 1.70)) @ Matrix.Diagonal((0.96, 0.85, 0.48, 1.0)))
    vis = create_mesh_obj("RiderVisor", bm_vis, mat_visor)
    vis.parent = root

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT_DIR, "cross_bike.glb"),
        export_format='GLB',
        export_lights=False,
        export_cameras=False,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
        export_image_format='WEBP',
        export_image_quality=85,
        export_yup=True,
    )
    print("Exported cross_bike.glb")


if __name__ == "__main__":
    build_cross_bike()
