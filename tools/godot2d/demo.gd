extends Node2D
# A vector puppet built at startup. No external textures or addons.

const Motion = preload("res://motion_2d.gd")
const INK := Color("#182b43")
const WHITE := Color("#deecf5")
const MINT := Color("#45e6c6")
const SEA := Color("#44758c")
var skeleton := Skeleton2D.new()
var motion := Motion.new()
var info := Label.new()
var brows := {}


func _ready() -> void:
	skeleton.name = "Rig"
	skeleton.position = Vector2(480, 385)
	add_child(skeleton)
	var hips := bone(skeleton, "Hips", Vector2.ZERO)
	var spine := bone(hips, "Spine", Vector2(0, -28))
	var mid := bone(spine, "Spine1", Vector2(0, -38))
	var chest := bone(mid, "Spine2", Vector2(0, -43))
	var neck := bone(chest, "Neck", Vector2(0, -16))
	var head := bone(neck, "Head", Vector2(0, -40))
	for side in ["Left", "Right"]:
		var s := 1 if side == "Left" else -1
		var thigh := bone(hips, side + "UpLeg", Vector2(s * 25, 7))
		var shin := bone(thigh, side + "Leg", Vector2(0, 100))
		var foot := bone(shin, side + "Foot", Vector2(0, 100))
		segment(thigh, shin.position, 35, SEA)
		segment(shin, foot.position, 29, WHITE)
		segment(foot, Vector2(s * 35, 0), 24, MINT)
		var arm := bone(chest, side + "Arm", Vector2(s * 46, 0))
		var forearm := bone(arm, side + "ForeArm", Vector2(s * 77, 0))
		var hand := bone(forearm, side + "Hand", Vector2(s * 71, 0))
		arm.z_index = 1
		segment(arm, forearm.position, 29, SEA)
		segment(forearm, hand.position, 24, WHITE)
		segment(hand, Vector2(s * 13, 0), 24, MINT)
		var digits := ["Thumb", "Index", "Middle", "Ring", "Pinky"]
		for i in digits.size():
			var prefix: String = side + "Hand" + digits[i]
			var finger := bone(hand, prefix + "1", Vector2(s * (8 if i == 0 else 17), i * 6 - 13))
			for j in 3:
				var tip := Vector2(s * (7 if i == 2 else 6), 0)
				segment(finger, tip, 4, MINT)
				if j < 2:
					finger = bone(finger, prefix + str(j + 2), tip)
	segment(hips, spine.position, 77, SEA)
	segment(spine, mid.position, 59, INK)
	segment(mid, chest.position, 87, WHITE)
	segment(chest, neck.position, 52, MINT)
	segment(neck, head.position, 31, SEA)
	oval(mid, Vector2(0, -28), 16, 16, SEA)
	oval(mid, Vector2(0, -28), 9, 9, MINT)
	oval(head, Vector2.ZERO, 59, 52, WHITE)
	oval(head, Vector2(0, 2), 51, 41, INK)
	motion.left_eye = oval(head, Vector2(21, -6), 6, 12, MINT)
	motion.right_eye = oval(head, Vector2(-21, -6), 6, 12, MINT)
	motion.mouth = oval(head, Vector2(0, 19), 13, 3, MINT)
	for side in ["Left", "Right"]:
		var brow := Line2D.new()
		brow.default_color = WHITE
		brow.begin_cap_mode = Line2D.LINE_CAP_ROUND
		brow.end_cap_mode = Line2D.LINE_CAP_ROUND
		brow.antialiased = true
		head.add_child(brow)
		brows[side] = brow
	motion.face_sample.connect(express)
	express({})
	idle_animation(chest)
	motion.skeleton = skeleton
	motion.torso_pixels = 109.0
	if not FileAccess.file_exists(motion.motion_file):
		motion.motion_file = "res://wave.json"
	add_child(motion)

	info.position = Vector2(32, 22)
	info.add_theme_font_size_override("font_size", 20)
	add_child(info)
	var help := Label.new()
	help.position = Vector2(32, 662)
	help.text = "Пробел    Пауза       ← →    Кадр       ↑ ↓    Вес движения       R    Открыть motion.json заново"
	help.modulate = Color("#adc8e4")
	add_child(help)


# The adapter handles blink, jaw and smile scale. Shape the example polygons
# in local coordinates so users can still bind ordinary sprites unchanged.
func bend(value: float) -> float:
	var v := clampf(value * motion.weight, 0, 1)
	return v * (1.7 - 0.7 * v)


func express(face: Dictionary) -> void:
	var lift := bend(face.get("browInnerUp", 0.0))
	var corners := []
	var tension := 0.0
	for side in ["Right", "Left"]:
		var s := 1.0 if side == "Left" else -1.0
		var smile := bend(face.get("mouthSmile" + side, 0.0))
		var frown := bend(face.get("mouthFrown" + side, 0.0)) * (1 - 0.7 * smile)
		var press := bend(face.get("mouthPress" + side, 0.0))
		var outer := bend(face.get("browOuterUp" + side, 0.0))
		var pull := bend(face.get("browDown" + side, 0.0)) * (1 - 0.85 * lift)
		var arch := minf(1, lift * (1 - outer) + 0.38 * frown * (1 - pull))
		var slope := pull - arch
		var brow: Line2D = brows[side]
		brow.width = 3.5 + 1.3 * pull
		brow.points = PackedVector2Array([
			Vector2(s * (10 - 4 * pull), -23 + 9 * pull - 8 * lift - 2 * arch),
			Vector2(s * 32, -23 - 5 * outer - 4 * pull + 6 * arch)])
		var eye: Polygon2D = motion.left_eye if s > 0 else motion.right_eye
		var wide := bend(face.get("eyeWide" + side, 0.0))
		var squint := bend(face.get("eyeSquint" + side, 0.0))
		var h := 10 + 3 * wide - 5 * squint - 2 * absf(slope)
		var path := PackedVector2Array()
		for i in 32:
			var p := Vector2.from_angle(i * TAU / 32)
			path.append(Vector2(8 * p.x, h * p.y - s * p.x * 5 * slope))
		eye.polygon = path
		corners.append(10 * frown - 9 * smile + 2 * press * pull)
		tension += press * 0.5

	var lips: Polygon2D = motion.mouth
	var curve := PackedVector2Array()
	# Compensate for jaw scale so opening the mouth doesn't move its corners.
	for i in 48:
		var p := Vector2.from_angle(i * TAU / 48)
		var corner: float = corners[1 if p.x > 0 else 0]
		var y := corner * p.x * p.x / lips.scale.y + 2.8 * p.y * (1 - 0.46 * tension)
		curve.append(Vector2(16 * p.x, y))
	lips.polygon = curve


func bone(parent: Node2D, id: String, offset: Vector2) -> Bone2D:
	var b := Bone2D.new()
	b.name = id
	b.position = offset
	b.rest = b.transform
	b.set_autocalculate_length_and_angle(false)
	b.length = 5
	parent.add_child(b)
	return b


func oval(parent: Node2D, at: Vector2, rx: float, ry: float, color: Color) -> Polygon2D:
	var shape := Polygon2D.new()
	var path := PackedVector2Array()
	for i in 48:
		path.append(Vector2.from_angle(i * TAU / 48) * Vector2(rx, ry))
	shape.polygon = path
	shape.position = at
	shape.color = color
	shape.antialiased = true
	parent.add_child(shape)
	return shape


func segment(parent: Node2D, tip: Vector2, width: float, color: Color) -> void:
	var line := Line2D.new()
	line.points = PackedVector2Array([Vector2.ZERO, tip])
	line.width = width
	line.default_color = color
	line.begin_cap_mode = Line2D.LINE_CAP_ROUND
	line.end_cap_mode = Line2D.LINE_CAP_ROUND
	line.antialiased = true
	parent.add_child(line)
	parent.move_child(line, 0)


func idle_animation(chest: Bone2D) -> void:
	# Existing AnimationPlayer track. Change motion weight to reveal its sway.
	var player := AnimationPlayer.new()
	add_child(player)
	var anim := Animation.new()
	anim.length = 3.0
	anim.loop_mode = Animation.LOOP_LINEAR
	var track := anim.add_track(Animation.TYPE_VALUE)
	anim.track_set_path(track, NodePath(str(get_path_to(chest)) + ":rotation"))
	anim.track_insert_key(track, 0.0, -0.16)
	anim.track_insert_key(track, 1.5, 0.16)
	anim.track_insert_key(track, 3.0, -0.16)
	var library := AnimationLibrary.new()
	library.add_animation("Idle", anim)
	player.add_animation_library("", library)
	player.play("Idle")


func _unhandled_key_input(event: InputEvent) -> void:
	if not event.pressed:
		return
	match event.keycode:
		KEY_SPACE:
			motion.playing = not motion.playing
		KEY_LEFT, KEY_RIGHT:
			motion.playing = false
			motion.seek(motion.time + (1.0 if event.keycode == KEY_RIGHT else -1.0) / 30)
		KEY_DOWN, KEY_UP:
			var step := 0.1 if event.keycode == KEY_UP else -0.1
			motion.weight = clampf(motion.weight + step, 0, 1)
		KEY_R:
			if motion.load_motion("res://motion.json"):
				motion.motion_file = "res://motion.json"
				motion.playing = true


func _process(_delta: float) -> void:
	info.text = "LocalMoCap  /  %s      %.2f / %.2f с      Вес %d%%" % [
		motion.motion_file.get_file(), motion.time, motion.duration, roundi(motion.weight * 100)]
