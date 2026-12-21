import bpy
import bmesh
import math
import os
import shutil
from mathutils import Vector, Matrix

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


def make_textured_mat(name, img_path, metallic=0.05, roughness=0.72, emission_img_path=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness

    tex_node = nt.nodes.new("ShaderNodeTexImage")
    img = bpy.data.images.load(img_path, check_existing=True)
    img.pack()
    tex_node.image = img
    nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])

    if emission_img_path and emission_strength > 0.0 and "Emission Color" in bsdf.inputs:
        em_node = nt.nodes.new("ShaderNodeTexImage")
        em_img = bpy.data.images.load(emission_img_path, check_existing=True)
        em_img.pack()
        em_node.image = em_img
        nt.links.new(em_node.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_box_uv_and_vc(obj, top_tint=(1.05, 1.03, 1.0), bot_tint=(0.72, 0.70, 0.75)):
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

    # Smooth shading for curved parts via polygons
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


def add_extruded_profile(bm, points_yz, half_width_x, bevel_scale=0.82):
    """Creates a symmetric sculpted body along Y (length) and Z (height) extruded in X."""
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

    # Connect rings
    for r in range(len(ring_verts) - 1):
        r0 = ring_verts[r]
        r1 = ring_verts[r + 1]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    # Cap ends
    bm.faces.new(list(reversed(ring_verts[0])))
    bm.faces.new(ring_verts[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)


def make_wheel_obj(name, radius, width, tire_mat, rim_mat, location):
    """Creates a wheel centered at origin, rotating around X axis (Blender X = Three X)."""
    bm_tire = bmesh.new()
    segs = 20
    # Tire torus-like profile
    profile = [
        (-width * 0.5, radius * 0.65),
        (-width * 0.5, radius * 0.92),
        (-width * 0.32, radius),
        (width * 0.32, radius),
        (width * 0.5, radius * 0.92),
        (width * 0.5, radius * 0.65),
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

    # Rim disc + hub
    bm_rim = bmesh.new()
    bmesh.ops.create_cone(
        bm_rim,
        cap_ends=True,
        cap_tris=False,
        segments=14,
        radius1=radius * 0.66,
        radius2=radius * 0.66,
        depth=width * 0.68,
        matrix=Matrix.Rotation(math.pi * 0.5, 4, 'Y'),
    )
    rim_obj = create_mesh_obj(name + "_Rim", bm_rim, rim_mat, location=(0, 0, 0))
    rim_obj.parent = tire_obj
    return tire_obj


def export_glb(filepath):
    # Ensure all objects are deselected then select all
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format='GLB',
        export_lights=False,
        export_cameras=False,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
        export_image_format='WEBP',
        export_image_quality=85,
        export_yup=True,
    )
    print(f"Exported {filepath}")


# ==============================================================================
# 1. SPORTBIKE + RIDER (Forward = -Y in Blender -> +Z in glTF Y-up!)
# Wait: Blender Y-up export maps Blender (X, Y, Z) -> glTF (X, Z, -Y).
# So Blender -Y becomes glTF +Z (forward)! Let's orient all vehicles facing -Y in Blender
# so in Three.js their nose points along +Z!
# ==============================================================================
def build_sportbike():
    reset_scene()
    mat_paint = make_mat("BodyPaint", (0.95, 0.16, 0.42), metallic=0.75, roughness=0.22)
    mat_carbon = make_mat("Carbon", (0.09, 0.09, 0.11), metallic=0.3, roughness=0.45)
    mat_chrome = make_mat("Chrome", (0.85, 0.88, 0.92), metallic=0.95, roughness=0.12)
    mat_tire = make_mat("Tire", (0.07, 0.07, 0.08), metallic=0.05, roughness=0.82)
    mat_rim = make_mat("Rim", (0.92, 0.72, 0.25), metallic=0.88, roughness=0.22)
    mat_glass = make_mat("Windshield", (0.06, 0.12, 0.22), metallic=0.2, roughness=0.08)
    mat_headlight = make_mat("Headlight", (1.0, 0.96, 0.85), metallic=0.0, roughness=0.1, emission=(1.0, 0.95, 0.8), emission_strength=4.0)
    mat_taillight = make_mat("Taillight", (1.0, 0.08, 0.14), metallic=0.0, roughness=0.1, emission=(1.0, 0.08, 0.14), emission_strength=4.5)
    mat_jacket = make_mat("RiderJacket", (0.12, 0.13, 0.18), metallic=0.1, roughness=0.62)
    mat_accent = make_mat("RiderAccent", (0.0, 0.88, 0.95), metallic=0.2, roughness=0.35, emission=(0.0, 0.85, 0.95), emission_strength=1.2)
    mat_helmet = make_mat("Helmet", (0.96, 0.96, 0.98), metallic=0.5, roughness=0.18)
    mat_visor = make_mat("Visor", (0.95, 0.42, 0.12), metallic=0.9, roughness=0.08)

    root = bpy.data.objects.new("SportbikeRoot", None)
    bpy.context.collection.objects.link(root)

    # Wheels: rear at y=+0.78, front at y=-0.78, radius=0.34 => z=0.34 so min_z = 0.0!
    wf = make_wheel_obj("WheelFront", 0.34, 0.17, mat_tire, mat_rim, (0.0, -0.76, 0.34))
    wr = make_wheel_obj("WheelRear", 0.35, 0.23, mat_tire, mat_rim, (0.0, 0.76, 0.35))
    wf.parent = root
    wr.parent = root

    # Main sculpted fairing + fuel tank + tail (facing -Y)
    bm_fairing = bmesh.new()
    profile_yz = [
        (-1.05, 0.56),  # sharp nose
        (-0.82, 0.84),  # nose top
        (-0.46, 0.98),  # front cowl
        (-0.14, 1.02),  # tank peak
        (0.24, 0.82),   # seat dip
        (0.68, 0.94),   # tail cowl up
        (1.06, 1.02),   # razor tail tip
        (0.95, 0.86),   # under tail
        (0.45, 0.64),   # rear subframe
        (0.15, 0.34),   # belly pan rear
        (-0.56, 0.32),  # belly pan front
        (-0.88, 0.42),  # lower nose
    ]
    add_extruded_profile(bm_fairing, profile_yz, 0.27, bevel_scale=0.80)
    fairing = create_mesh_obj("Fairing", bm_fairing, mat_paint)
    fairing.parent = root

    # Chassis & engine block
    bm_eng = bmesh.new()
    bmesh.ops.create_cube(bm_eng, size=1.0, matrix=Matrix.Translation((0, 0.02, 0.50)) @ Matrix.Diagonal((0.36, 0.88, 0.42, 1.0)))
    eng = create_mesh_obj("EngineBlock", bm_eng, mat_carbon)
    eng.parent = root

    # Front forks (left & right)
    bm_forks = bmesh.new()
    for sx in (-0.13, 0.13):
        mat_f = Matrix.Translation((sx, -0.62, 0.60)) @ Matrix.Rotation(math.radians(-24), 4, 'X')
        bmesh.ops.create_cone(bm_forks, cap_ends=True, segments=10, radius1=0.032, radius2=0.036, depth=0.66, matrix=mat_f)
    # Handlebars
    bmesh.ops.create_cone(
        bm_forks, cap_ends=True, segments=10, radius1=0.022, radius2=0.022, depth=0.68,
        matrix=Matrix.Translation((0, -0.44, 0.96)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y')
    )
    forks = create_mesh_obj("ForksAndBars", bm_forks, mat_chrome)
    forks.parent = root

    # Dual exhaust pipes
    bm_ex = bmesh.new()
    for sx in (-0.20, 0.20):
        mat_e = Matrix.Translation((sx, 0.66, 0.52)) @ Matrix.Rotation(math.radians(74), 4, 'X')
        bmesh.ops.create_cone(bm_ex, cap_ends=True, segments=12, radius1=0.055, radius2=0.042, depth=0.62, matrix=mat_e)
    ex = create_mesh_obj("Exhausts", bm_ex, mat_chrome)
    ex.parent = root

    # Windshield
    bm_ws = bmesh.new()
    ws_prof = [(-0.80, 0.84), (-0.42, 1.15), (-0.34, 1.12), (-0.68, 0.82)]
    add_extruded_profile(bm_ws, ws_prof, 0.19, bevel_scale=0.85)
    ws = create_mesh_obj("Windshield", bm_ws, mat_glass)
    ws.parent = root

    # Headlight & Taillight
    bm_hl = bmesh.new()
    bmesh.ops.create_cube(bm_hl, size=1.0, matrix=Matrix.Translation((0, -1.03, 0.66)) @ Matrix.Diagonal((0.30, 0.08, 0.12, 1.0)))
    hl = create_mesh_obj("Headlight", bm_hl, mat_headlight)
    hl.parent = root

    bm_tl = bmesh.new()
    bmesh.ops.create_cube(bm_tl, size=1.0, matrix=Matrix.Translation((0, 1.04, 0.96)) @ Matrix.Diagonal((0.26, 0.08, 0.09, 1.0)))
    tl = create_mesh_obj("Taillight", bm_tl, mat_taillight)
    tl.parent = root

    # Rider tucked in racing posture
    bm_torso = bmesh.new()
    # Pelvis/seat
    bmesh.ops.create_icosphere(bm_torso, subdivisions=2, radius=0.18, matrix=Matrix.Translation((0, 0.34, 0.90)) @ Matrix.Diagonal((1.15, 1.1, 0.85, 1.0)))
    # Leaning torso
    bmesh.ops.create_cone(
        bm_torso, cap_ends=True, segments=12, radius1=0.16, radius2=0.22, depth=0.56,
        matrix=Matrix.Translation((0, 0.08, 1.16)) @ Matrix.Rotation(math.radians(-46), 4, 'X')
    )
    # Arms reaching to handlebars
    for sx in (-0.22, 0.22):
        bmesh.ops.create_cone(
            bm_torso, cap_ends=True, segments=8, radius1=0.055, radius2=0.068, depth=0.48,
            matrix=Matrix.Translation((sx * 1.15, -0.22, 1.12)) @ Matrix.Rotation(math.radians(65), 4, 'X')
        )
    # Thighs & calves
    for sx in (-0.21, 0.21):
        bmesh.ops.create_cone(
            bm_torso, cap_ends=True, segments=8, radius1=0.085, radius2=0.070, depth=0.42,
            matrix=Matrix.Translation((sx, 0.18, 0.72)) @ Matrix.Rotation(math.radians(-58), 4, 'X')
        )
        bmesh.ops.create_cone(
            bm_torso, cap_ends=True, segments=8, radius1=0.068, radius2=0.055, depth=0.40,
            matrix=Matrix.Translation((sx, 0.22, 0.46)) @ Matrix.Rotation(math.radians(28), 4, 'X')
        )
    rider = create_mesh_obj("RiderBody", bm_torso, mat_jacket)
    rider.parent = root

    # Neon racing stripe on rider back
    bm_st = bmesh.new()
    bmesh.ops.create_cube(
        bm_st, size=1.0,
        matrix=Matrix.Translation((0, 0.14, 1.28)) @ Matrix.Rotation(math.radians(-46), 4, 'X') @ Matrix.Diagonal((0.12, 0.04, 0.42, 1.0))
    )
    st = create_mesh_obj("RiderStripe", bm_st, mat_accent)
    st.parent = root

    # Helmet + metallic sunset visor
    bm_helm = bmesh.new()
    bmesh.ops.create_icosphere(bm_helm, subdivisions=3, radius=0.165, matrix=Matrix.Translation((0, -0.22, 1.40)) @ Matrix.Diagonal((0.95, 1.15, 1.0, 1.0)))
    helm = create_mesh_obj("RiderHelmet", bm_helm, mat_helmet)
    helm.parent = root

    bm_vis = bmesh.new()
    bmesh.ops.create_icosphere(bm_vis, subdivisions=2, radius=0.155, matrix=Matrix.Translation((0, -0.28, 1.38)) @ Matrix.Diagonal((0.94, 0.9, 0.58, 1.0)))
    vis = create_mesh_obj("RiderVisor", bm_vis, mat_visor)
    vis.parent = root

    export_glb(os.path.join(OUT_DIR, "sportbike.glb"))


# ==============================================================================
# 2. CIVILIAN COASTAL SPORTS COUPE (Forward = -Y in Blender -> +Z in glTF)
# ==============================================================================
def build_civilian_car():
    reset_scene()
    mat_body = make_mat("CarBody", (0.16, 0.72, 0.78), metallic=0.68, roughness=0.22)
    mat_glass = make_mat("CarGlass", (0.06, 0.09, 0.16), metallic=0.2, roughness=0.06)
    mat_dark = make_mat("CarTrim", (0.08, 0.08, 0.10), metallic=0.25, roughness=0.55)
    mat_tire = make_mat("Tire", (0.06, 0.06, 0.07), metallic=0.05, roughness=0.85)
    mat_rim = make_mat("Rim", (0.85, 0.87, 0.90), metallic=0.9, roughness=0.18)
    mat_hl = make_mat("Headlight", (1.0, 0.96, 0.85), metallic=0.0, roughness=0.1, emission=(1.0, 0.95, 0.8), emission_strength=3.5)
    mat_tl = make_mat("Taillight", (1.0, 0.08, 0.12), metallic=0.0, roughness=0.1, emission=(1.0, 0.08, 0.12), emission_strength=4.0)

    root = bpy.data.objects.new("CivilianCarRoot", None)
    bpy.context.collection.objects.link(root)

    # 4 wheels, radius 0.36 => z = 0.36
    wheel_pos = [
        ("WheelFL", (-0.88, -1.32, 0.36)),
        ("WheelFR", (0.88, -1.32, 0.36)),
        ("WheelRL", (-0.88, 1.32, 0.36)),
        ("WheelRR", (0.88, 1.32, 0.36)),
    ]
    for wn, wp in wheel_pos:
        w = make_wheel_obj(wn, 0.36, 0.24, mat_tire, mat_rim, wp)
        w.parent = root

    # Sculpted sports sedan body
    bm_body = bmesh.new()
    prof = [
        (-2.18, 0.30),
        (-2.12, 0.64),
        (-1.40, 0.84),
        (-0.78, 0.90),
        (-0.22, 1.32),
        (0.76, 1.30),
        (1.42, 0.92),
        (2.14, 0.86),
        (2.18, 0.34),
        (1.55, 0.24),
        (-1.55, 0.24),
    ]
    add_extruded_profile(bm_body, prof, 0.94, bevel_scale=0.90)
    body = create_mesh_obj("CarBodyMesh", bm_body, mat_body)
    body.parent = root

    # Cabin glass greenhouse
    bm_gl = bmesh.new()
    gl_prof = [
        (-0.82, 0.88),
        (-0.24, 1.29),
        (0.74, 1.27),
        (1.36, 0.90),
    ]
    add_extruded_profile(bm_gl, gl_prof, 0.82, bevel_scale=0.94)
    gl = create_mesh_obj("CarGreenhouse", bm_gl, mat_glass)
    gl.parent = root

    # Bumpers & grille
    bm_trim = bmesh.new()
    bmesh.ops.create_cube(bm_trim, size=1.0, matrix=Matrix.Translation((0, -2.16, 0.42)) @ Matrix.Diagonal((1.65, 0.14, 0.22, 1.0)))
    bmesh.ops.create_cube(bm_trim, size=1.0, matrix=Matrix.Translation((0, 2.16, 0.42)) @ Matrix.Diagonal((1.65, 0.14, 0.22, 1.0)))
    trim = create_mesh_obj("CarBumpers", bm_trim, mat_dark)
    trim.parent = root

    # Headlights & Taillights
    bm_hl = bmesh.new()
    for sx in (-0.64, 0.64):
        bmesh.ops.create_cube(bm_hl, size=1.0, matrix=Matrix.Translation((sx, -2.15, 0.62)) @ Matrix.Diagonal((0.36, 0.08, 0.13, 1.0)))
    hl = create_mesh_obj("Headlights", bm_hl, mat_hl)
    hl.parent = root

    bm_tl = bmesh.new()
    bmesh.ops.create_cube(bm_tl, size=1.0, matrix=Matrix.Translation((0, 2.16, 0.72)) @ Matrix.Diagonal((1.58, 0.08, 0.12, 1.0)))
    tl = create_mesh_obj("Taillights", bm_tl, mat_tl)
    tl.parent = root

    export_glb(os.path.join(OUT_DIR, "civilian_car.glb"))


# ==============================================================================
# 3. POLICE PURSUIT INTERCEPTOR (Forward = -Y in Blender -> +Z in glTF)
# ==============================================================================
def build_police_car():
    reset_scene()
    mat_black = make_mat("PoliceBlack", (0.04, 0.05, 0.08), metallic=0.72, roughness=0.18)
    mat_white = make_mat("PoliceWhite", (0.96, 0.97, 0.99), metallic=0.25, roughness=0.22)
    mat_gold_hi = make_mat("PoliceStripe", (1.0, 0.82, 0.12), metallic=0.35, roughness=0.25, emission=(1.0, 0.78, 0.08), emission_strength=0.65)
    mat_glass = make_mat("CarGlass", (0.04, 0.07, 0.13), metallic=0.2, roughness=0.06)
    mat_tire = make_mat("Tire", (0.06, 0.06, 0.07), metallic=0.05, roughness=0.85)
    mat_rim = make_mat("Rim", (0.28, 0.30, 0.34), metallic=0.85, roughness=0.25)
    mat_red = make_mat("LightBarRed", (1.0, 0.05, 0.08), metallic=0.0, roughness=0.08, emission=(1.0, 0.05, 0.08), emission_strength=9.0)
    mat_blue = make_mat("LightBarBlue", (0.05, 0.38, 1.0), metallic=0.0, roughness=0.08, emission=(0.05, 0.42, 1.0), emission_strength=9.0)
    mat_white_strobe = make_mat("LightBarWhite", (1.0, 1.0, 1.0), metallic=0.0, roughness=0.08, emission=(1.0, 1.0, 1.0), emission_strength=6.0)
    mat_hl = make_mat("Headlight", (1.0, 0.97, 0.88), metallic=0.0, roughness=0.1, emission=(1.0, 0.97, 0.88), emission_strength=4.5)
    mat_tl = make_mat("Taillight", (1.0, 0.08, 0.10), metallic=0.0, roughness=0.1, emission=(1.0, 0.08, 0.10), emission_strength=4.5)

    root = bpy.data.objects.new("PoliceCarRoot", None)
    bpy.context.collection.objects.link(root)

    for wn, wp in [
        ("WheelFL", (-0.94, -1.42, 0.38)),
        ("WheelFR", (0.94, -1.42, 0.38)),
        ("WheelRL", (-0.94, 1.42, 0.38)),
        ("WheelRR", (0.94, 1.42, 0.38)),
    ]:
        w = make_wheel_obj(wn, 0.38, 0.26, mat_tire, mat_rim, wp)
        w.parent = root

    # Muscular interceptor body (jet black)
    bm_body = bmesh.new()
    prof = [
        (-2.34, 0.32),
        (-2.28, 0.74),
        (-1.44, 0.92),
        (-0.80, 0.98),
        (-0.24, 1.44),
        (0.86, 1.42),
        (1.54, 1.00),
        (2.30, 0.94),
        (2.34, 0.36),
        (1.64, 0.26),
        (-1.64, 0.26),
    ]
    add_extruded_profile(bm_body, prof, 1.00, bevel_scale=0.91)
    body = create_mesh_obj("PoliceBody", bm_body, mat_black)
    body.parent = root

    mat_bumper = make_mat("PoliceBumper", (0.08, 0.09, 0.11), metallic=0.15, roughness=0.62)
    mat_chrome = make_mat("PoliceExhaust", (0.84, 0.86, 0.90), metallic=0.92, roughness=0.15)
    mat_plate = make_mat("PolicePlate", (0.76, 0.78, 0.82), metallic=0.1, roughness=0.42)
    mat_amber = make_mat("TaillightAmber", (1.0, 0.52, 0.04), metallic=0.0, roughness=0.1, emission=(1.0, 0.48, 0.04), emission_strength=3.2)

    # High-contrast bright white doors and roof (keep rear trunk & rear fascia jet-black so the rear is unmistakably a car back!)
    bm_w = bmesh.new()
    bmesh.ops.create_cube(bm_w, size=1.0, matrix=Matrix.Translation((0, 0.08, 0.68)) @ Matrix.Diagonal((2.04, 1.74, 0.60, 1.0)))
    bmesh.ops.create_cube(bm_w, size=1.0, matrix=Matrix.Translation((0, 0.28, 1.44)) @ Matrix.Diagonal((1.56, 1.12, 0.07, 1.0)))
    doors = create_mesh_obj("PoliceDoors", bm_w, mat_white)
    doors.parent = root

    # Side-only interceptor trim stripe (kept strictly on the sides, not wrapping across the rear fascia)
    bm_hi = bmesh.new()
    for sx in (-1.01, 1.01):
        bmesh.ops.create_cube(bm_hi, size=1.0, matrix=Matrix.Translation((sx, 0.08, 0.54)) @ Matrix.Diagonal((0.05, 3.30, 0.10, 1.0)))
    hi_stripe = create_mesh_obj("PoliceHiVisStripe", bm_hi, mat_gold_hi)
    hi_stripe.parent = root

    # Greenhouse (clearly sloped rear window leading into black trunk deck)
    bm_gl = bmesh.new()
    gl_prof = [(-0.84, 0.96), (-0.26, 1.40), (0.84, 1.38), (1.52, 0.98)]
    add_extruded_profile(bm_gl, gl_prof, 0.87, bevel_scale=0.94)
    gl = create_mesh_obj("PoliceGlass", bm_gl, mat_glass)
    gl.parent = root

    # Distinct dark matte rear bumper, lower diffuser, and trunk recess
    bm_rb = bmesh.new()
    bmesh.ops.create_cube(bm_rb, size=1.0, matrix=Matrix.Translation((0, 2.34, 0.42)) @ Matrix.Diagonal((1.92, 0.16, 0.24, 1.0)))
    bmesh.ops.create_cube(bm_rb, size=1.0, matrix=Matrix.Translation((0, 2.36, 0.28)) @ Matrix.Diagonal((1.48, 0.14, 0.11, 1.0)))
    # Recessed license plate housing
    bmesh.ops.create_cube(bm_rb, size=1.0, matrix=Matrix.Translation((0, 2.32, 0.62)) @ Matrix.Diagonal((0.52, 0.06, 0.24, 1.0)))
    rb = create_mesh_obj("PoliceRearBumper", bm_rb, mat_bumper)
    rb.parent = root

    # Small rear license plate centered in recess
    bm_pl = bmesh.new()
    bmesh.ops.create_cube(bm_pl, size=1.0, matrix=Matrix.Translation((0, 2.35, 0.62)) @ Matrix.Diagonal((0.40, 0.03, 0.16, 1.0)))
    pl = create_mesh_obj("PoliceLicensePlate", bm_pl, mat_plate)
    pl.parent = root

    # Twin chrome exhaust tips protruding from rear diffuser
    bm_ex = bmesh.new()
    for sx in (-0.56, 0.56):
        bmesh.ops.create_cone(
            bm_ex, cap_ends=True, segments=12, radius1=0.065, radius2=0.065, depth=0.22,
            matrix=Matrix.Translation((sx, 2.38, 0.30)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X')
        )
    ex = create_mesh_obj("PoliceExhausts", bm_ex, mat_chrome)
    ex.parent = root

    # Rear interceptor wing spoiler
    bm_sp = bmesh.new()
    bmesh.ops.create_cube(bm_sp, size=1.0, matrix=Matrix.Translation((0, 2.12, 1.18)) @ Matrix.Diagonal((1.86, 0.26, 0.06, 1.0)))
    for sx in (-0.68, 0.68):
        bmesh.ops.create_cube(bm_sp, size=1.0, matrix=Matrix.Translation((sx, 2.12, 1.05)) @ Matrix.Diagonal((0.08, 0.20, 0.22, 1.0)))
    sp = create_mesh_obj("PoliceSpoiler", bm_sp, mat_black)
    sp.parent = root

    # Heavy front bullbar / push bar
    bm_pb = bmesh.new()
    for sx in (-0.46, 0.46):
        bmesh.ops.create_cube(bm_pb, size=1.0, matrix=Matrix.Translation((sx, -2.42, 0.56)) @ Matrix.Diagonal((0.10, 0.18, 0.50, 1.0)))
    bmesh.ops.create_cube(bm_pb, size=1.0, matrix=Matrix.Translation((0, -2.46, 0.70)) @ Matrix.Diagonal((1.06, 0.09, 0.09, 1.0)))
    bmesh.ops.create_cube(bm_pb, size=1.0, matrix=Matrix.Translation((0, -2.46, 0.44)) @ Matrix.Diagonal((1.06, 0.09, 0.09, 1.0)))
    pb = create_mesh_obj("PushBar", bm_pb, mat_rim)
    pb.parent = root

    # Large, unmistakable roof lightbar (Left = Blue, Right = Red, Center = White strobe) + rear deck strobes
    bm_base = bmesh.new()
    bmesh.ops.create_cube(bm_base, size=1.0, matrix=Matrix.Translation((0, 0.14, 1.49)) @ Matrix.Diagonal((1.62, 0.34, 0.07, 1.0)))
    lb_base = create_mesh_obj("LightBarBase", bm_base, mat_black)
    lb_base.parent = root

    bm_lr = bmesh.new()
    bmesh.ops.create_cube(bm_lr, size=1.0, matrix=Matrix.Translation((-0.44, 0.14, 1.60)) @ Matrix.Diagonal((0.68, 0.30, 0.19, 1.0)))
    # Rear window red strobe
    bmesh.ops.create_cube(bm_lr, size=1.0, matrix=Matrix.Translation((-0.34, 1.46, 1.12)) @ Matrix.Diagonal((0.34, 0.10, 0.10, 1.0)))
    lr = create_mesh_obj("LightBarRedMesh", bm_lr, mat_red)
    lr.parent = root

    bm_lb = bmesh.new()
    bmesh.ops.create_cube(bm_lb, size=1.0, matrix=Matrix.Translation((0.44, 0.14, 1.60)) @ Matrix.Diagonal((0.68, 0.30, 0.19, 1.0)))
    # Rear window blue strobe
    bmesh.ops.create_cube(bm_lb, size=1.0, matrix=Matrix.Translation((0.34, 1.46, 1.12)) @ Matrix.Diagonal((0.34, 0.10, 0.10, 1.0)))
    lb = create_mesh_obj("LightBarBlueMesh", bm_lb, mat_blue)
    lb.parent = root

    bm_lw = bmesh.new()
    bmesh.ops.create_cube(bm_lw, size=1.0, matrix=Matrix.Translation((0, 0.14, 1.60)) @ Matrix.Diagonal((0.20, 0.28, 0.17, 1.0)))
    lw = create_mesh_obj("LightBarWhiteMesh", bm_lw, mat_white_strobe)
    lw.parent = root

    # Headlights (front -Y)
    bm_hl = bmesh.new()
    for sx in (-0.68, 0.68):
        bmesh.ops.create_cube(bm_hl, size=1.0, matrix=Matrix.Translation((sx, -2.30, 0.68)) @ Matrix.Diagonal((0.40, 0.08, 0.14, 1.0)))
    hl = create_mesh_obj("Headlights", bm_hl, mat_hl)
    hl.parent = root

    # Bold crimson wrap-around taillights + thin center LED brake bar + third high-mount brake light (rear +Y)
    bm_tl = bmesh.new()
    for sx in (-0.64, 0.64):
        bmesh.ops.create_cube(bm_tl, size=1.0, matrix=Matrix.Translation((sx, 2.33, 0.80)) @ Matrix.Diagonal((0.56, 0.08, 0.16, 1.0)))
    # Connecting crimson LED light strip across trunk
    bmesh.ops.create_cube(bm_tl, size=1.0, matrix=Matrix.Translation((0, 2.32, 0.82)) @ Matrix.Diagonal((1.42, 0.06, 0.06, 1.0)))
    # Center high-mount brake light below rear window
    bmesh.ops.create_cube(bm_tl, size=1.0, matrix=Matrix.Translation((0, 1.56, 1.01)) @ Matrix.Diagonal((0.44, 0.08, 0.06, 1.0)))
    tl = create_mesh_obj("Taillights", bm_tl, mat_tl)
    tl.parent = root

    # Outer amber turn-signal tips flanking taillights
    bm_amb = bmesh.new()
    for sx in (-0.92, 0.92):
        bmesh.ops.create_cube(bm_amb, size=1.0, matrix=Matrix.Translation((sx, 2.32, 0.78)) @ Matrix.Diagonal((0.12, 0.09, 0.14, 1.0)))
    amb = create_mesh_obj("RearTurnSignals", bm_amb, mat_amber)
    amb.parent = root

    export_glb(os.path.join(OUT_DIR, "police_car.glb"))


# ==============================================================================
# 4. PURSUIT HELICOPTER (Forward = -Y in Blender -> +Z in glTF)
# ==============================================================================
def build_helicopter():
    reset_scene()
    mat_body = make_mat("HeliBody", (0.10, 0.12, 0.16), metallic=0.65, roughness=0.28)
    mat_stripe = make_mat("HeliStripe", (0.94, 0.94, 0.96), metallic=0.35, roughness=0.3)
    mat_glass = make_mat("HeliGlass", (0.08, 0.16, 0.26), metallic=0.25, roughness=0.06)
    mat_rotor = make_mat("HeliRotor", (0.05, 0.05, 0.06), metallic=0.4, roughness=0.4)
    mat_light = make_mat("HeliLight", (1.0, 0.96, 0.85), metallic=0.0, roughness=0.1, emission=(1.0, 0.96, 0.85), emission_strength=6.0)

    root = bpy.data.objects.new("HeliRoot", None)
    bpy.context.collection.objects.link(root)

    # Fuselage
    bm_f = bmesh.new()
    prof = [
        (-2.5, 0.95),
        (-1.6, 1.90),
        (-0.2, 2.25),
        (1.4, 2.05),
        (2.4, 1.45),
        (1.6, 0.72),
        (-1.6, 0.68),
    ]
    add_extruded_profile(bm_f, prof, 0.92, bevel_scale=0.80)
    fus = create_mesh_obj("Fuselage", bm_f, mat_body)
    fus.parent = root

    # Tail boom + vertical fin
    bm_t = bmesh.new()
    bmesh.ops.create_cone(
        bm_t, cap_ends=True, segments=10, radius1=0.34, radius2=0.16, depth=4.4,
        matrix=Matrix.Translation((0, 4.1, 1.55)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X')
    )
    bmesh.ops.create_cube(
        bm_t, size=1.0,
        matrix=Matrix.Translation((0, 6.1, 1.95)) @ Matrix.Rotation(math.radians(-18), 4, 'X') @ Matrix.Diagonal((0.12, 0.75, 1.45, 1.0))
    )
    tail = create_mesh_obj("TailBoom", bm_t, mat_body)
    tail.parent = root

    # White police stripe
    bm_st = bmesh.new()
    bmesh.ops.create_cube(bm_st, size=1.0, matrix=Matrix.Translation((0, 0.4, 1.25)) @ Matrix.Diagonal((1.88, 2.6, 0.24, 1.0)))
    st = create_mesh_obj("HeliStripeMesh", bm_st, mat_stripe)
    st.parent = root

    # Cockpit glass
    bm_g = bmesh.new()
    bmesh.ops.create_icosphere(bm_g, subdivisions=2, radius=1.0, matrix=Matrix.Translation((0, -1.35, 1.40)) @ Matrix.Diagonal((0.86, 1.15, 0.58, 1.0)))
    gl = create_mesh_obj("CockpitGlass", bm_g, mat_glass)
    gl.parent = root

    # Landing skids (grounded at z = 0.0!)
    bm_sk = bmesh.new()
    for sx in (-0.95, 0.95):
        bmesh.ops.create_cone(
            bm_sk, cap_ends=True, segments=8, radius1=0.06, radius2=0.06, depth=3.4,
            matrix=Matrix.Translation((sx, -0.1, 0.06)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X')
        )
        for sy in (-0.9, 0.8):
            bmesh.ops.create_cone(
                bm_sk, cap_ends=True, segments=8, radius1=0.045, radius2=0.045, depth=0.72,
                matrix=Matrix.Translation((sx * 0.88, sy, 0.40)) @ Matrix.Rotation(math.radians(16 if sx > 0 else -16), 4, 'Y')
            )
    sk = create_mesh_obj("Skids", bm_sk, mat_rotor)
    sk.parent = root

    # Searchlight emitter pod under nose
    bm_sl = bmesh.new()
    bmesh.ops.create_icosphere(bm_sl, subdivisions=2, radius=0.22, matrix=Matrix.Translation((0, -1.9, 0.62)))
    sl = create_mesh_obj("SearchlightPod", bm_sl, mat_light)
    sl.parent = root

    # Main Rotor pivot (centered at hub (0, 0.1, 2.55))
    bm_mr = bmesh.new()
    bmesh.ops.create_cone(bm_mr, cap_ends=True, segments=10, radius1=0.14, radius2=0.14, depth=0.45, matrix=Matrix.Translation((0, 0, -0.15)))
    for ang in (0, 90):
        bmesh.ops.create_cube(
            bm_mr, size=1.0,
            matrix=Matrix.Rotation(math.radians(ang), 4, 'Z') @ Matrix.Diagonal((8.6, 0.24, 0.04, 1.0))
        )
    mr = create_mesh_obj("MainRotor", bm_mr, mat_rotor, location=(0, 0.1, 2.55))
    mr.parent = root

    # Tail Rotor pivot (centered at (0.18, 6.15, 2.10))
    bm_tr = bmesh.new()
    for ang in (0, 90):
        bmesh.ops.create_cube(
            bm_tr, size=1.0,
            matrix=Matrix.Rotation(math.radians(ang), 4, 'X') @ Matrix.Diagonal((0.04, 1.25, 0.12, 1.0))
        )
    tr = create_mesh_obj("TailRotor", bm_tr, mat_rotor, location=(0.18, 6.15, 2.10))
    tr.parent = root

    export_glb(os.path.join(OUT_DIR, "helicopter.glb"))


# ==============================================================================
# 5. TROPICAL PALM TREE (min_z = 0.0)
# ==============================================================================
def build_palm_tree():
    reset_scene()
    mat_trunk = make_mat("PalmTrunk", (0.42, 0.30, 0.22), metallic=0.0, roughness=0.88)
    mat_frond = make_mat("PalmFrond", (0.14, 0.44, 0.22), metallic=0.0, roughness=0.58)

    root = bpy.data.objects.new("PalmRoot", None)
    bpy.context.collection.objects.link(root)

    # Curved segmented trunk
    bm_t = bmesh.new()
    segs = 10
    ring_sides = 8
    total_h = 11.5
    rings = []
    for i in range(segs + 1):
        t = i / segs
        z = t * total_h
        x = math.sin(t * 1.45) * 1.35
        r = 0.42 * (1.0 - 0.55 * t)
        ring = []
        for s in range(ring_sides):
            ang = 2.0 * math.pi * s / ring_sides
            ring.append(bm_t.verts.new((x + r * math.cos(ang), r * math.sin(ang), z)))
        rings.append(ring)

    for i in range(segs):
        for s in range(ring_sides):
            sn = (s + 1) % ring_sides
            bm_t.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
    bm_t.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm_t, faces=bm_t.faces)
    trunk = create_mesh_obj("PalmTrunkMesh", bm_t, mat_trunk)
    trunk.parent = root

    # Crown fronds radiating from top of trunk
    top_x = math.sin(1.45) * 1.35
    top_z = total_h - 0.1
    bm_f = bmesh.new()
    num_fronds = 11
    for k in range(num_fronds):
        yaw = (2.0 * math.pi * k / num_fronds) + (0.2 if k % 2 else 0.0)
        droop = 0.25 if k % 2 == 0 else 0.55
        length = 4.2 if k % 2 == 0 else 3.6
        cy, sy = math.cos(yaw), math.sin(yaw)

        f_segs = 6
        prev_l = prev_m = prev_r = None
        for j in range(f_segs + 1):
            u = j / f_segs
            dist = u * length
            arch_z = math.sin(u * math.pi * 0.72) * 1.15 - (u * u) * (1.6 + droop)
            w = math.sin(u * math.pi) * 0.62 + 0.05
            cx = top_x + cy * dist
            cy_pos = sy * dist
            cz = top_z + arch_z
            px, py = -sy * w, cy * w

            vl = bm_f.verts.new((cx + px, cy_pos + py, cz - 0.14 * u))
            vm = bm_f.verts.new((cx, cy_pos, cz))
            vr = bm_f.verts.new((cx - px, cy_pos - py, cz - 0.14 * u))
            if prev_l is not None:
                bm_f.faces.new((prev_l, prev_m, vm, vl))
                bm_f.faces.new((prev_m, prev_r, vr, vm))
            prev_l, prev_m, prev_r = vl, vm, vr

    bmesh.ops.recalc_face_normals(bm_f, faces=bm_f.faces)
    fronds = create_mesh_obj("PalmFrondsMesh", bm_f, mat_frond)
    fronds.parent = root

    export_glb(os.path.join(OUT_DIR, "palm_tree.glb"))


# ==============================================================================
# 6. TURBO NITRO PICKUP CANISTER (min_z = 0.0)
# ==============================================================================
def build_turbo_pickup():
    reset_scene()
    mat_core = make_mat("TurboGlow", (0.0, 0.92, 1.0), metallic=0.1, roughness=0.1, emission=(0.0, 0.92, 1.0), emission_strength=4.5)
    mat_cap = make_mat("TurboCap", (0.98, 0.55, 0.08), metallic=0.85, roughness=0.2, emission=(0.98, 0.45, 0.05), emission_strength=1.2)

    root = bpy.data.objects.new("TurboPickupRoot", None)
    bpy.context.collection.objects.link(root)

    # Glowing octagonal canister tilted slightly, centered above z=0
    bm_c = bmesh.new()
    bmesh.ops.create_cone(bm_c, cap_ends=True, segments=12, radius1=0.34, radius2=0.34, depth=0.95, matrix=Matrix.Translation((0, 0, 0.62)))
    core = create_mesh_obj("TurboCore", bm_c, mat_core)
    core.parent = root

    # Top & bottom metallic rings + floating halo ring
    bm_cap = bmesh.new()
    bmesh.ops.create_cone(bm_cap, cap_ends=True, segments=12, radius1=0.40, radius2=0.36, depth=0.18, matrix=Matrix.Translation((0, 0, 0.09)))
    bmesh.ops.create_cone(bm_cap, cap_ends=True, segments=12, radius1=0.36, radius2=0.40, depth=0.18, matrix=Matrix.Translation((0, 0, 1.15)))
    caps = create_mesh_obj("TurboCaps", bm_cap, mat_cap)
    caps.parent = root

    export_glb(os.path.join(OUT_DIR, "turbo_pickup.glb"))


# ==============================================================================
# 7. PLAYER RETRO SCOOTER + HAWAIIAN SHIRT RIDER (Forward = -Y -> +Z in glTF)
# ==============================================================================
def build_player_scooter():
    reset_scene()
    shirt_src = "/tmp/hawaiian_shirt.jpg"
    if not os.path.exists(shirt_src) and os.path.exists("/workspace/assets/textures/hawaiian_shirt.jpg"):
        shutil.copy("/workspace/assets/textures/hawaiian_shirt.jpg", shirt_src)

    mat_scooter = make_mat("ScooterWhite", (0.91, 0.92, 0.95), metallic=0.38, roughness=0.24)
    mat_silver = make_mat("ScooterSilver", (0.72, 0.74, 0.78), metallic=0.65, roughness=0.28)
    mat_chrome = make_mat("Chrome", (0.86, 0.88, 0.92), metallic=0.92, roughness=0.14)
    mat_dark = make_mat("ScooterTrim", (0.12, 0.12, 0.15), metallic=0.18, roughness=0.58)
    mat_seat = make_mat("ScooterSeat", (0.20, 0.15, 0.14), metallic=0.05, roughness=0.72)
    mat_tire = make_mat("Tire", (0.07, 0.07, 0.08), metallic=0.05, roughness=0.84)
    mat_plate = make_mat("LicensePlate", (0.86, 0.88, 0.90), metallic=0.15, roughness=0.38)
    mat_hl = make_mat("Headlight", (1.0, 0.96, 0.86), metallic=0.0, roughness=0.1, emission=(1.0, 0.95, 0.82), emission_strength=4.0)
    mat_tl_red = make_mat("Taillight", (1.0, 0.10, 0.10), metallic=0.0, roughness=0.1, emission=(1.0, 0.12, 0.10), emission_strength=4.8)
    mat_tl_amber = make_mat("TaillightAmber", (1.0, 0.58, 0.10), metallic=0.0, roughness=0.1, emission=(1.0, 0.56, 0.10), emission_strength=3.2)

    # Rider materials
    mat_shirt = make_textured_mat("HawaiianShirt", shirt_src, metallic=0.02, roughness=0.78)
    mat_jeans = make_mat("RiderJeans", (0.14, 0.24, 0.42), metallic=0.02, roughness=0.82)
    mat_jeans_dark = make_mat("RiderJeansPocket", (0.10, 0.18, 0.34), metallic=0.02, roughness=0.85)
    mat_skin = make_mat("RiderSkin", (0.84, 0.58, 0.42), metallic=0.0, roughness=0.68)
    mat_shoe = make_mat("RiderShoe", (0.34, 0.26, 0.22), metallic=0.02, roughness=0.78)
    mat_sole = make_mat("RiderShoeSole", (0.90, 0.90, 0.92), metallic=0.0, roughness=0.75)
    mat_helmet = make_mat("RiderHelmet", (0.86, 0.88, 0.92), metallic=0.32, roughness=0.22)
    mat_hair = make_mat("RiderHair", (0.18, 0.12, 0.10), metallic=0.0, roughness=0.85)

    root = bpy.data.objects.new("ScooterRoot", None)
    bpy.context.collection.objects.link(root)

    # Chunky retro scooter wheels (radius 0.25 -> min_z = 0.0)
    wf = make_wheel_obj("WheelFront", 0.25, 0.15, mat_tire, mat_silver, (0.0, -0.66, 0.25))
    wr = make_wheel_obj("WheelRear", 0.26, 0.18, mat_tire, mat_silver, (0.0, 0.64, 0.26))
    wf.parent = root
    wr.parent = root

    # Main central scooter chassis & legshield (step-through retro Vespa silhouette)
    bm_body = bmesh.new()
    chassis_prof = [
        (-0.82, 0.42),  # front fender nose
        (-0.62, 0.96),  # top of legshield
        (-0.46, 0.96),  # inner legshield top
        (-0.34, 0.38),  # floorboard front
        (0.10, 0.36),   # floorboard rear
        (0.24, 0.74),   # under seat front
        (0.84, 0.74),   # rear body top
        (0.92, 0.56),   # rear tail face
        (0.86, 0.32),   # lower rear apron
        (0.42, 0.24),   # under engine
        (-0.52, 0.24),  # under floorboard
    ]
    add_extruded_profile(bm_body, chassis_prof, 0.24, bevel_scale=0.88)

    # Rounded front fender over front wheel
    bmesh.ops.create_icosphere(
        bm_body, subdivisions=2, radius=0.22,
        matrix=Matrix.Translation((0.0, -0.68, 0.42)) @ Matrix.Diagonal((0.95, 1.45, 0.75, 1.0))
    )
    # Iconic bulbous retro Vespa rear side cowls (left & right rounded pods!)
    for sx in (-0.27, 0.27):
        bmesh.ops.create_icosphere(
            bm_body, subdivisions=3, radius=0.22,
            matrix=Matrix.Translation((sx, 0.56, 0.52)) @ Matrix.Diagonal((0.72, 1.72, 1.05, 1.0))
        )
    # Wide retro front legshield flare
    bmesh.ops.create_cube(
        bm_body, size=1.0,
        matrix=Matrix.Translation((0.0, -0.54, 0.65)) @ Matrix.Rotation(math.radians(-14), 4, 'X') @ Matrix.Diagonal((0.68, 0.08, 0.64, 1.0))
    )
    # Handlebar headlight cowl
    bmesh.ops.create_icosphere(
        bm_body, subdivisions=2, radius=0.14,
        matrix=Matrix.Translation((0.0, -0.52, 1.06)) @ Matrix.Diagonal((1.65, 1.05, 0.85, 1.0))
    )
    body = create_mesh_obj("ScooterBody", bm_body, mat_scooter)
    body.parent = root

    # Floorboard rubber mat + side louver vents on rear cowls
    bm_trim = bmesh.new()
    bmesh.ops.create_cube(bm_trim, size=1.0, matrix=Matrix.Translation((0.0, -0.14, 0.35)) @ Matrix.Diagonal((0.56, 0.54, 0.05, 1.0)))
    # Side vent louvers on rear fenders
    for sx in (-0.40, 0.40):
        for vz in (0.40, 0.45, 0.50):
            bmesh.ops.create_cube(bm_trim, size=1.0, matrix=Matrix.Translation((sx, 0.66, vz)) @ Matrix.Diagonal((0.05, 0.24, 0.02, 1.0)))
    # Taillight bezel & license plate frame
    bmesh.ops.create_cube(bm_trim, size=1.0, matrix=Matrix.Translation((0.0, 0.91, 0.64)) @ Matrix.Diagonal((0.20, 0.07, 0.16, 1.0)))
    bmesh.ops.create_cube(bm_trim, size=1.0, matrix=Matrix.Translation((0.0, 0.92, 0.44)) @ Matrix.Diagonal((0.24, 0.04, 0.16, 1.0)))
    # Handlebar grips
    for sx in (-0.34, 0.34):
        bmesh.ops.create_cone(
            bm_trim, cap_ends=True, segments=10, radius1=0.028, radius2=0.028, depth=0.16,
            matrix=Matrix.Translation((sx, -0.46, 1.06)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y')
        )
    trim = create_mesh_obj("ScooterTrimMesh", bm_trim, mat_dark)
    trim.parent = root

    # Chrome handlebars, fork column, mirrors, and rear-right exhaust pipe (-X in Blender = Right in Three.js)
    bm_ch = bmesh.new()
    bmesh.ops.create_cone(
        bm_ch, cap_ends=True, segments=10, radius1=0.020, radius2=0.020, depth=0.72,
        matrix=Matrix.Translation((0.0, -0.46, 1.06)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y')
    )
    # Rear-right exhaust muffler (-X in Blender -> player's right side)
    bmesh.ops.create_cone(
        bm_ch, cap_ends=True, segments=12, radius1=0.062, radius2=0.052, depth=0.46,
        matrix=Matrix.Translation((-0.23, 0.66, 0.24)) @ Matrix.Rotation(math.radians(82), 4, 'X')
    )
    bmesh.ops.create_cone(
        bm_ch, cap_ends=True, segments=10, radius1=0.036, radius2=0.036, depth=0.14,
        matrix=Matrix.Translation((-0.23, 0.90, 0.26)) @ Matrix.Rotation(math.radians(82), 4, 'X')
    )
    ch = create_mesh_obj("ScooterChrome", bm_ch, mat_chrome)
    ch.parent = root

    # Cushioned retro dark-brown seat
    bm_seat = bmesh.new()
    seat_prof = [
        (-0.02, 0.72),
        (0.06, 0.85),
        (0.60, 0.87),
        (0.72, 0.82),
        (0.70, 0.72),
    ]
    add_extruded_profile(bm_seat, seat_prof, 0.22, bevel_scale=0.86)
    seat = create_mesh_obj("ScooterSeatMesh", bm_seat, mat_seat)
    seat.parent = root

    # Rear Taillight (bright red lower + amber upper) & White License Plate
    bm_tl = bmesh.new()
    bmesh.ops.create_cube(bm_tl, size=1.0, matrix=Matrix.Translation((0.0, 0.945, 0.62)) @ Matrix.Diagonal((0.16, 0.04, 0.08, 1.0)))
    tl = create_mesh_obj("Taillight", bm_tl, mat_tl_red)
    tl.parent = root

    bm_tla = bmesh.new()
    bmesh.ops.create_cube(bm_tla, size=1.0, matrix=Matrix.Translation((0.0, 0.945, 0.68)) @ Matrix.Diagonal((0.16, 0.04, 0.04, 1.0)))
    tla = create_mesh_obj("TaillightAmberMesh", bm_tla, mat_tl_amber)
    tla.parent = root

    bm_pl = bmesh.new()
    bmesh.ops.create_cube(bm_pl, size=1.0, matrix=Matrix.Translation((0.0, 0.938, 0.44)) @ Matrix.Diagonal((0.20, 0.03, 0.13, 1.0)))
    pl = create_mesh_obj("LicensePlateMesh", bm_pl, mat_plate)
    pl.parent = root

    # Round front headlight
    bm_hl = bmesh.new()
    bmesh.ops.create_cone(
        bm_hl, cap_ends=True, segments=14, radius1=0.09, radius2=0.09, depth=0.06,
        matrix=Matrix.Translation((0.0, -0.66, 1.06)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X')
    )
    hl = create_mesh_obj("Headlight", bm_hl, mat_hl)
    hl.parent = root

    # ================== RIDER (Upright retro scooter posture) ==================
    # Blue Jeans (pelvis + thighs angling outward + calves down to floorboard)
    bm_jeans = bmesh.new()
    bmesh.ops.create_icosphere(
        bm_jeans, subdivisions=2, radius=0.20,
        matrix=Matrix.Translation((0.0, 0.24, 0.90)) @ Matrix.Diagonal((1.22, 1.02, 0.80, 1.0))
    )
    for sx in (-1.0, 1.0):
        # Thighs angled outward & forward
        bmesh.ops.create_cone(
            bm_jeans, cap_ends=True, segments=10, radius1=0.105, radius2=0.088, depth=0.44,
            matrix=Matrix.Translation((sx * 0.22, 0.02, 0.80))
            @ Matrix.Rotation(math.radians(-68), 4, 'X')
            @ Matrix.Rotation(math.radians(sx * 24), 4, 'Z')
        )
        # Knees
        bmesh.ops.create_icosphere(
            bm_jeans, subdivisions=2, radius=0.088,
            matrix=Matrix.Translation((sx * 0.30, -0.14, 0.72))
        )
        # Calves going down to floorboard
        bmesh.ops.create_cone(
            bm_jeans, cap_ends=True, segments=10, radius1=0.082, radius2=0.066, depth=0.38,
            matrix=Matrix.Translation((sx * 0.26, -0.12, 0.52))
            @ Matrix.Rotation(math.radians(10), 4, 'X')
            @ Matrix.Rotation(math.radians(-sx * 12), 4, 'Y')
        )
    jeans = create_mesh_obj("RiderJeansMesh", bm_jeans, mat_jeans)
    jeans.parent = root

    # Jeans back pocket details
    bm_pk = bmesh.new()
    for sx in (-0.10, 0.10):
        bmesh.ops.create_cube(
            bm_pk, size=1.0,
            matrix=Matrix.Translation((sx, 0.42, 0.90)) @ Matrix.Diagonal((0.10, 0.03, 0.10, 1.0))
        )
    pk = create_mesh_obj("RiderJeansPockets", bm_pk, mat_jeans_dark)
    pk.parent = root

    # Sneakers on floorboard
    bm_shoe = bmesh.new()
    bm_sole = bmesh.new()
    for sx in (-0.24, 0.24):
        bmesh.ops.create_cube(bm_shoe, size=1.0, matrix=Matrix.Translation((sx, -0.16, 0.40)) @ Matrix.Diagonal((0.11, 0.24, 0.08, 1.0)))
        bmesh.ops.create_cube(bm_sole, size=1.0, matrix=Matrix.Translation((sx, -0.16, 0.36)) @ Matrix.Diagonal((0.12, 0.25, 0.03, 1.0)))
    shoe = create_mesh_obj("RiderShoesMesh", bm_shoe, mat_shoe)
    shoe.parent = root
    sole = create_mesh_obj("RiderShoeSoles", bm_sole, mat_sole)
    sole.parent = root

    # Vibrant Blue Hawaiian Floral Shirt (Torso + Short Sleeves + Collar)
    bm_shirt = bmesh.new()
    # Broad relaxed torso leaning slightly forward (-14 deg)
    bmesh.ops.create_cone(
        bm_shirt, cap_ends=True, segments=16, radius1=0.22, radius2=0.27, depth=0.56,
        matrix=Matrix.Translation((0.0, 0.16, 1.22))
        @ Matrix.Rotation(math.radians(-14), 4, 'X')
        @ Matrix.Diagonal((1.12, 0.78, 1.0, 1.0))
    )
    # Rounded shoulders
    for sx in (-0.25, 0.25):
        bmesh.ops.create_icosphere(
            bm_shirt, subdivisions=2, radius=0.115,
            matrix=Matrix.Translation((sx, 0.09, 1.42))
        )
        # Relaxed short sleeves angling down & forward
        bmesh.ops.create_cone(
            bm_shirt, cap_ends=True, segments=12, radius1=0.098, radius2=0.088, depth=0.24,
            matrix=Matrix.Translation((sx * 1.28, 0.02, 1.32))
            @ Matrix.Rotation(math.radians(38), 4, 'X')
            @ Matrix.Rotation(math.radians(-sx * 36), 4, 'Y')
        )
    # Shirt collar
    bmesh.ops.create_cone(
        bm_shirt, cap_ends=True, segments=12, radius1=0.12, radius2=0.10, depth=0.08,
        matrix=Matrix.Translation((0.0, 0.08, 1.50))
    )
    shirt_mesh = bpy.data.meshes.new("RiderShirtMesh")
    bm_shirt.to_mesh(shirt_mesh)
    bm_shirt.free()
    shirt_obj = bpy.data.objects.new("RiderShirtMesh", shirt_mesh)
    bpy.context.collection.objects.link(shirt_obj)
    shirt_obj.data.materials.append(mat_shirt)
    # Clean scaled UV projection so floral print is crisp & bold on back/sleeves!
    bm_uv = bmesh.new()
    bm_uv.from_mesh(shirt_mesh)
    uv_layer = bm_uv.loops.layers.uv.verify()
    color_layer = bm_uv.loops.layers.color.verify()
    for f in bm_uv.faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co
            if abs(n.y) >= abs(n.x):
                u = (co.x + 0.45) * 1.35
                v = (co.z - 0.90) * 1.35
            else:
                u = (co.y + 0.35) * 1.35
                v = (co.z - 0.90) * 1.35
            loop[uv_layer].uv = (u, v)
            loop[color_layer] = (1.0, 1.0, 1.0, 1.0)
    bm_uv.to_mesh(shirt_mesh)
    bm_uv.free()
    for poly in shirt_mesh.polygons:
        poly.use_smooth = True
    shirt_obj.parent = root

    # Tan forearms + hands gripping handlebars
    bm_arms = bmesh.new()
    for sx in (-1.0, 1.0):
        bmesh.ops.create_cone(
            bm_arms, cap_ends=True, segments=10, radius1=0.056, radius2=0.048, depth=0.40,
            matrix=Matrix.Translation((sx * 0.34, -0.22, 1.15))
            @ Matrix.Rotation(math.radians(74), 4, 'X')
            @ Matrix.Rotation(math.radians(-sx * 8), 4, 'Z')
        )
        bmesh.ops.create_icosphere(
            bm_arms, subdivisions=2, radius=0.055,
            matrix=Matrix.Translation((sx * 0.34, -0.44, 1.07))
        )
    # Neck
    bmesh.ops.create_cone(
        bm_arms, cap_ends=True, segments=10, radius1=0.072, radius2=0.068, depth=0.14,
        matrix=Matrix.Translation((0.0, 0.06, 1.56))
    )
    arms = create_mesh_obj("RiderArmsMesh", bm_arms, mat_skin)
    arms.parent = root

    # Back of head hair / dark neck base under open-face helmet
    bm_hair = bmesh.new()
    bmesh.ops.create_icosphere(
        bm_hair, subdivisions=2, radius=0.125,
        matrix=Matrix.Translation((0.0, 0.08, 1.63)) @ Matrix.Diagonal((0.95, 1.02, 0.85, 1.0))
    )
    hair = create_mesh_obj("RiderHairMesh", bm_hair, mat_hair)
    hair.parent = root

    # White / Light-grey Open-Face Retro Helmet
    bm_helm = bmesh.new()
    bmesh.ops.create_icosphere(
        bm_helm, subdivisions=3, radius=0.168,
        matrix=Matrix.Translation((0.0, 0.04, 1.71)) @ Matrix.Diagonal((0.96, 1.08, 1.04, 1.0))
    )
    helm = create_mesh_obj("RiderHelmet", bm_helm, mat_helmet)
    helm.parent = root

    # Dark helmet rim & rear goggle-strap clip (matches reference rear view!)
    bm_hclip = bmesh.new()
    bmesh.ops.create_cube(
        bm_hclip, size=1.0,
        matrix=Matrix.Translation((0.0, 0.21, 1.68)) @ Matrix.Diagonal((0.045, 0.03, 0.07, 1.0))
    )
    bmesh.ops.create_cone(
        bm_hclip, cap_ends=False, segments=18, radius1=0.155, radius2=0.162, depth=0.04,
        matrix=Matrix.Translation((0.0, 0.05, 1.60))
    )
    hclip = create_mesh_obj("RiderHelmetTrim", bm_hclip, mat_dark)
    hclip.parent = root

    export_glb(os.path.join(OUT_DIR, "player_scooter.glb"))


# ==============================================================================
# 8. SEMI-TRUCK / CAR-CARRIER RAMP TRUCK (Forward = -Y -> +Z in glTF)
# Rear tail flap at y = +9.2 (z = 0.02), ramp rises to y = -3.8 (z = 3.10),
# flat top deck y = -3.8..-5.2, semi cab y = -4.2..-8.6.
# ==============================================================================
def make_uv_box_panel(name, corners_4, thickness, mat, root):
    """Creates a thin 3D slab from 4 top-face corners (BL, BR, TR, TL) with exact 0..1 UVs on top."""
    bm = bmesh.new()
    p0, p1, p2, p3 = [Vector(c) for c in corners_4]
    # Compute face normal
    n = (p1 - p0).cross(p3 - p0).normalized()
    if n.z < 0:
        n = -n
    b0 = p0 - n * thickness
    b1 = p1 - n * thickness
    b2 = p2 - n * thickness
    b3 = p3 - n * thickness

    vt = [bm.verts.new(p) for p in (p0, p1, p2, p3)]
    vb = [bm.verts.new(p) for p in (b0, b1, b2, b3)]

    f_top = bm.faces.new((vt[0], vt[1], vt[2], vt[3]))
    bm.faces.new((vb[3], vb[2], vb[1], vb[0]))
    bm.faces.new((vb[0], vb[1], vt[1], vt[0]))
    bm.faces.new((vb[1], vb[2], vt[2], vt[1]))
    bm.faces.new((vb[2], vb[3], vt[3], vt[2]))
    bm.faces.new((vb[3], vb[0], vt[0], vt[3]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv_layer = bm.loops.layers.uv.verify()
    color_layer = bm.loops.layers.color.verify()

    uv_map = {vt[0]: (0.0, 0.0), vt[1]: (1.0, 0.0), vt[2]: (1.0, 1.0), vt[3]: (0.0, 1.0)}
    for f in bm.faces:
        for loop in f.loops:
            loop[uv_layer].uv = uv_map.get(loop.vert, (0.0, 0.0))
            loop[color_layer] = (1.0, 1.0, 1.0, 1.0)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.parent = root
    return obj


def build_ramp_truck():
    reset_scene()
    mat_steel = make_mat("RampSteel", (0.28, 0.30, 0.36), metallic=0.68, roughness=0.42)
    mat_steel_dark = make_mat("RampSteelDark", (0.14, 0.15, 0.19), metallic=0.58, roughness=0.50)
    mat_cab = make_mat("TruckCab", (0.84, 0.32, 0.24), metallic=0.52, roughness=0.28)
    mat_chrome = make_mat("Chrome", (0.88, 0.90, 0.94), metallic=0.92, roughness=0.14)
    mat_glass = make_mat("TruckGlass", (0.06, 0.10, 0.18), metallic=0.2, roughness=0.08)
    mat_tire = make_mat("Tire", (0.06, 0.06, 0.07), metallic=0.05, roughness=0.86)
    mat_rim = make_mat("Rim", (0.62, 0.65, 0.70), metallic=0.82, roughness=0.25)
    mat_tl_red = make_mat("TruckTailRed", (1.0, 0.08, 0.10), metallic=0.0, roughness=0.1, emission=(1.0, 0.08, 0.10), emission_strength=4.5)
    mat_tl_amber = make_mat("TruckTailAmber", (1.0, 0.62, 0.10), metallic=0.0, roughness=0.1, emission=(1.0, 0.60, 0.10), emission_strength=3.8)
    mat_hl = make_mat("Headlight", (1.0, 0.96, 0.85), metallic=0.0, roughness=0.1, emission=(1.0, 0.95, 0.82), emission_strength=4.0)

    mat_hazard = make_textured_mat("RampHazardFlap", "/tmp/ramp_hazard.png", metallic=0.25, roughness=0.45)
    mat_deck = make_textured_mat(
        "RampBoostDeck",
        "/tmp/ramp_deck_albedo.png",
        metallic=0.48,
        roughness=0.38,
        emission_img_path="/tmp/ramp_deck_emissive.png",
        emission_strength=4.8,
    )

    root = bpy.data.objects.new("RampTruckRoot", None)
    bpy.context.collection.objects.link(root)

    # Dual tandem rear wheels + front drive tandem + front steer wheels (radius 0.52 -> min_z = 0.0)
    wheel_r = 0.52
    # Rear trailer tandem dual wheels
    for wy in (5.6, 4.1):
        for sx in (-1.58, -1.24, 1.24, 1.58):
            w = make_wheel_obj(f"WheelR_{wy}_{sx}", wheel_r, 0.28, mat_tire, mat_rim, (sx, wy, wheel_r))
            w.parent = root
    # Tractor drive tandem wheels
    for wy in (-2.6, -4.0):
        for sx in (-1.48, -1.16, 1.16, 1.48):
            w = make_wheel_obj(f"WheelM_{wy}_{sx}", wheel_r, 0.28, mat_tire, mat_rim, (sx, wy, wheel_r))
            w.parent = root
    # Tractor front steer wheels
    for sx in (-1.38, 1.38):
        w = make_wheel_obj(f"WheelF_{sx}", wheel_r, 0.30, mat_tire, mat_rim, (sx, -7.2, wheel_r))
        w.parent = root

    # 1. Yellow-and-black diagonal chevron hazard tail flap (y = +9.2 at ground -> y = +7.0 at z = 0.68)
    make_uv_box_panel(
        "HazardTailFlap",
        [(-1.55, 9.20, 0.04), (1.55, 9.20, 0.04), (1.55, 7.00, 0.68), (-1.55, 7.00, 0.68)],
        0.09,
        mat_hazard,
        root,
    )

    # 2. Main sloped car-carrier ramp deck with glowing cyan/mint-green chevrons
    # Rises from (y = +7.0, z = 0.68) to (y = -3.8, z = 3.05)
    make_uv_box_panel(
        "RampBoostDeckMesh",
        [(-1.68, 7.00, 0.68), (1.68, 7.00, 0.68), (1.68, -3.80, 3.05), (-1.68, -3.80, 3.05)],
        0.18,
        mat_deck,
        root,
    )
    # Short flat launch lip at top of ramp (y = -3.8 -> -5.0, z = 3.05)
    make_uv_box_panel(
        "RampLaunchLip",
        [(-1.68, -3.80, 3.05), (1.68, -3.80, 3.05), (1.68, -5.00, 3.05), (-1.68, -5.00, 3.05)],
        0.18,
        mat_steel,
        root,
    )

    # 3. Structural steel chassis, side railings, vertical posts, cross-bracing trusses & hydraulics
    bm_truss = bmesh.new()

    def add_beam(p_a, p_b, thickness=0.10):
        va, vb = Vector(p_a), Vector(p_b)
        diff = vb - va
        length = diff.length
        if length < 1e-4:
            return
        mid = (va + vb) * 0.5
        q = Vector((0, 0, 1)).rotation_difference(diff.normalized())
        mat = Matrix.Translation(mid) @ q.to_matrix().to_4x4() @ Matrix.Diagonal((thickness, thickness, length, 1.0))
        bmesh.ops.create_cube(bm_truss, size=1.0, matrix=mat)

    def deck_z(y):
        if y >= 7.0:
            return 0.68
        if y <= -3.8:
            return 3.05
        t = (7.0 - y) / (7.0 - (-3.8))
        return 0.68 + t * (3.05 - 0.68)

    # Lower trailer chassis rails
    for sx in (-1.52, 1.52):
        add_beam((sx, 7.0, 0.68), (sx, -4.6, 0.95), 0.20)
        # Side safety guard rails underneath
        add_beam((sx * 1.06, 3.2, 0.60), (sx * 1.06, -2.0, 0.60), 0.12)
        add_beam((sx * 1.06, 3.2, 0.92), (sx * 1.06, -2.0, 0.92), 0.10)

        # Upper safety side-railings along the sloped deck (matching reference!)
        rail_h = 0.78
        add_beam((sx * 1.12, 7.0, deck_z(7.0) + rail_h), (sx * 1.12, -3.8, deck_z(-3.8) + rail_h), 0.11)
        add_beam((sx * 1.12, -3.8, deck_z(-3.8) + rail_h), (sx * 1.12, -5.0, deck_z(-5.0) + rail_h), 0.11)
        # Mid rail
        add_beam((sx * 1.12, 7.0, deck_z(7.0) + rail_h * 0.5), (sx * 1.12, -3.8, deck_z(-3.8) + rail_h * 0.5), 0.07)

        # Vertical posts + truss diagonals under deck
        post_ys = [6.9, 5.2, 3.4, 1.6, -0.2, -2.0, -3.8, -4.9]
        for idx, py in enumerate(post_ys):
            dz = deck_z(py)
            # Railing post
            add_beam((sx * 1.12, py, dz), (sx * 1.12, py, dz + rail_h), 0.10)
            # Support pillar down to chassis
            base_z = 0.72 + max(0.0, (7.0 - py) / 11.6) * 0.22
            if dz > base_z + 0.15:
                add_beam((sx * 1.04, py, base_z), (sx * 1.04, py, dz), 0.12)
            # Diagonal truss cross-bracing between adjacent posts
            if idx < len(post_ys) - 1:
                ny = post_ys[idx + 1]
                ndz = deck_z(ny)
                nbase_z = 0.72 + max(0.0, (7.0 - ny) / 11.6) * 0.22
                if ndz > base_z + 0.35:
                    add_beam((sx * 1.04, py, base_z), (sx * 1.04, ny, ndz - 0.10), 0.08)
                    add_beam((sx * 1.04, ny, nbase_z), (sx * 1.04, py, dz - 0.10), 0.08)

        # Rear heavy hinge tower + hydraulic piston
        add_beam((sx * 1.12, 3.4, deck_z(3.4) + 1.05), (sx * 1.12, 3.4, deck_z(3.4)), 0.22)
        add_beam((sx * 1.12, 3.55, deck_z(3.4) + 0.90), (sx * 1.12, 4.45, deck_z(4.45) + 0.10), 0.10)

    # Rear bumper crossbeam
    bmesh.ops.create_cube(bm_truss, size=1.0, matrix=Matrix.Translation((0.0, 7.12, 0.56)) @ Matrix.Diagonal((3.52, 0.34, 0.34, 1.0)))
    # Tractor frame rails
    for sx in (-0.65, 0.65):
        add_beam((sx, -2.0, 0.72), (sx, -8.3, 0.72), 0.24)

    truss = create_mesh_obj("RampTrussFrame", bm_truss, mat_steel)
    truss.parent = root

    # Rear trailer fenders over dual wheels
    bm_fend = bmesh.new()
    for sx in (-1.45, 1.45):
        bmesh.ops.create_cube(bm_fend, size=1.0, matrix=Matrix.Translation((sx, 4.85, 1.10)) @ Matrix.Diagonal((0.76, 2.75, 0.14, 1.0)))
    fend = create_mesh_obj("RearFenders", bm_fend, mat_steel_dark)
    fend.parent = root

    # Rear taillight clusters (Red + Amber on left & right of bumper)
    bm_tlr = bmesh.new()
    bm_tla = bmesh.new()
    for sx in (-1.52, 1.52):
        bmesh.ops.create_cube(bm_tlr, size=1.0, matrix=Matrix.Translation((sx, 7.30, 0.56)) @ Matrix.Diagonal((0.28, 0.06, 0.16, 1.0)))
        bmesh.ops.create_cube(bm_tla, size=1.0, matrix=Matrix.Translation((sx * 0.84, 7.30, 0.56)) @ Matrix.Diagonal((0.18, 0.06, 0.16, 1.0)))
    tlr = create_mesh_obj("TruckTaillightsRed", bm_tlr, mat_tl_red)
    tlr.parent = root
    tla = create_mesh_obj("TruckTaillightsAmber", bm_tla, mat_tl_amber)
    tla.parent = root

    # 4. HEAVY SEMI-TRUCK CAB AT THE FRONT (y = -4.6..-8.4, coral-red sunset paint!)
    bm_cab = bmesh.new()
    # Main cab body (flush with ramp top at z = 3.15 so player launches smoothly over!)
    bmesh.ops.create_cube(bm_cab, size=1.0, matrix=Matrix.Translation((0.0, -5.65, 2.02)) @ Matrix.Diagonal((2.58, 2.15, 2.24, 1.0)))
    # Forward semi-truck engine hood (long nose)
    bmesh.ops.create_cube(bm_cab, size=1.0, matrix=Matrix.Translation((0.0, -7.45, 1.48)) @ Matrix.Diagonal((1.88, 1.75, 1.18, 1.0)))
    # Front wheel fenders
    for sx in (-1.22, 1.22):
        bmesh.ops.create_cube(bm_cab, size=1.0, matrix=Matrix.Translation((sx, -7.25, 1.08)) @ Matrix.Diagonal((0.58, 1.45, 0.55, 1.0)))
    cab = create_mesh_obj("SemiTruckCab", bm_cab, mat_cab)
    cab.parent = root

    # Cab windshield & side windows
    bm_cgl = bmesh.new()
    bmesh.ops.create_cube(bm_cgl, size=1.0, matrix=Matrix.Translation((0.0, -6.73, 2.52)) @ Matrix.Diagonal((2.24, 0.08, 0.72, 1.0)))
    bmesh.ops.create_cube(bm_cgl, size=1.0, matrix=Matrix.Translation((0.0, -5.85, 2.52)) @ Matrix.Diagonal((2.62, 1.15, 0.68, 1.0)))
    cgl = create_mesh_obj("SemiTruckGlass", bm_cgl, mat_glass)
    cgl.parent = root

    # Chrome grille, front bumper, dual vertical exhaust stacks, and side fuel tanks
    bm_tch = bmesh.new()
    # Front chrome grille & bumper
    bmesh.ops.create_cube(bm_tch, size=1.0, matrix=Matrix.Translation((0.0, -8.35, 1.48)) @ Matrix.Diagonal((1.62, 0.12, 1.08, 1.0)))
    bmesh.ops.create_cube(bm_tch, size=1.0, matrix=Matrix.Translation((0.0, -8.46, 0.68)) @ Matrix.Diagonal((2.64, 0.24, 0.36, 1.0)))
    # Dual tall vertical chrome exhaust stacks behind cab!
    for sx in (-1.38, 1.38):
        bmesh.ops.create_cone(
            bm_tch, cap_ends=True, segments=12, radius1=0.09, radius2=0.085, depth=3.15,
            matrix=Matrix.Translation((sx, -4.65, 2.25))
        )
        # Side cylindrical fuel tanks
        bmesh.ops.create_cone(
            bm_tch, cap_ends=True, segments=14, radius1=0.30, radius2=0.30, depth=1.55,
            matrix=Matrix.Translation((sx * 0.92, -5.55, 0.72)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X')
        )
    tch = create_mesh_obj("SemiTruckChrome", bm_tch, mat_chrome)
    tch.parent = root

    # Roof amber marker lights + front headlights
    bm_rm = bmesh.new()
    for sx in (-0.8, -0.4, 0.0, 0.4, 0.8):
        bmesh.ops.create_cube(bm_rm, size=1.0, matrix=Matrix.Translation((sx, -6.58, 3.18)) @ Matrix.Diagonal((0.14, 0.14, 0.10, 1.0)))
    rm = create_mesh_obj("CabRoofMarkers", bm_rm, mat_tl_amber)
    rm.parent = root

    bm_hl = bmesh.new()
    for sx in (-1.12, 1.12):
        bmesh.ops.create_cube(bm_hl, size=1.0, matrix=Matrix.Translation((sx, -8.02, 1.06)) @ Matrix.Diagonal((0.36, 0.10, 0.18, 1.0)))
    hl = create_mesh_obj("CabHeadlights", bm_hl, mat_hl)
    hl.parent = root

    export_glb(os.path.join(OUT_DIR, "ramp_truck.glb"))


if __name__ == "__main__":
    build_sportbike()
    build_civilian_car()
    build_police_car()
    build_helicopter()
    build_palm_tree()
    build_turbo_pickup()
    build_player_scooter()
    build_ramp_truck()
    print("All 8 GLB models built successfully!")
