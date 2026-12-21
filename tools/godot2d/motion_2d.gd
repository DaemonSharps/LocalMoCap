extends Node
## Plays LocalMoCap 2D JSON over a Skeleton2D and optional face sprites.

signal face_sample(values: Dictionary)
signal finished

@export var skeleton: Skeleton2D
@export_file("*.json") var motion_file := "res://motion.json"
@export var left_eye: Node2D
@export var right_eye: Node2D
@export var mouth: Node2D
## Source channel name -> Bone2D name. An empty value disables the channel.
@export var bone_map: Dictionary = {}
@export var only_mapped := false
@export_range(0, 1, 0.01) var weight := 1.0
@export_range(0, 500, 1) var torso_pixels := 0.0
@export var playing := true
@export var loop := true
@export_range(0.01, 4, 0.01) var speed := 1.0

var duration := 0.0
var time := 0.0
var _frames: Array = []
var _times := PackedFloat64Array()
var _targets := {}
var _channels := {}
var _saved := {}

# Restore each previous base pose before the normal idle AnimationPlayer
# update, then blend on top of its current output. No repeated angle drift.
class BeforeAnimation extends Node:
	func _process(_delta: float) -> void:
		get_parent().restore_base()


func _ready() -> void:
	process_priority = 100
	var before := BeforeAnimation.new()
	before.process_priority = -100
	add_child(before)
	if not motion_file.is_empty():
		load_motion(motion_file)


func load_motion(path: String) -> bool:
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		push_warning("Не удалось открыть файл движения %s" % path)
		return false
	var data = JSON.parse_string(file.get_as_text())
	if not _valid(data):
		push_warning("Неверный формат LocalMoCap 2D v1 в %s" % path)
		return false
	restore_base()
	_frames = data.frames
	_times.clear()
	for frame in _frames:
		_times.append(frame.time)
	time = 0.0
	duration = data.duration
	rebind()
	return true


func _number(value: Variant) -> bool:
	return (value is float or value is int) and is_finite(value)


func _valid(data: Variant) -> bool:
	if not data is Dictionary or data.get("version") != 1 or not _number(data.get("duration")):
		return false
	if data.duration < 0 or not data.get("frames") is Array or data.frames.is_empty():
		return false
	var last := -1.0
	for frame in data.frames:
		if not frame is Dictionary or not _number(frame.get("time")):
			return false
		if frame.time < 0 or frame.time <= last or frame.time > data.duration + 0.0001:
			return false
		last = frame.time
		if not frame.get("angles") is Dictionary or not frame.get("face", {}) is Dictionary:
			return false
		var root = frame.get("root", [0, 0])
		if not root is Array or root.size() != 2:
			return false
		for value in frame.angles.values() + frame.get("face", {}).values() + root:
			if not _number(value):
				return false
	return true


func rebind() -> void:
	restore_base()
	_targets.clear()
	_channels.clear()
	if not skeleton:
		return
	var lookup := {}
	for i in skeleton.get_bone_count():
		var bone := skeleton.get_bone(i)
		lookup[String(bone.name)] = bone
	for frame in _frames:
		for key in frame.angles:
			_channels[key] = true
	_channels["Hips"] = true
	for source in _channels:
		var name_in_scene = bone_map.get(source, "" if only_mapped else source)
		if lookup.has(name_in_scene):
			_targets[source] = lookup[name_in_scene]
	# If the target has fewer spine or neck segments, retain the total tilt.
	if not only_mapped:
		for chain in [["Spine", "Spine1", "Spine2"], ["Neck", "Head"]]:
			var fallback: Bone2D
			for source in chain:
				if _targets.has(source):
					fallback = _targets[source]
					break
			if fallback:
				for source in chain:
					if _channels.has(source) and not bone_map.has(source) and not _targets.has(source):
						_targets[source] = fallback
	if _targets.is_empty():
		push_warning("Нет совпадающих костей. Проверьте Skeleton2D и bone_map.")


func restore_base() -> void:
	for node in _saved:
		if is_instance_valid(node):
			node.transform = _saved[node]
	_saved.clear()


func _exit_tree() -> void:
	restore_base()


func _process(delta: float) -> void:
	if _frames.is_empty():
		return
	if playing and duration > 0:
		time += delta * speed
		if time >= duration:
			if loop:
				time = fposmod(time, duration)
			else:
				time = duration
				playing = false
				finished.emit()
	seek(time)


func seek(seconds: float) -> void:
	if _frames.is_empty():
		return
	restore_base()
	time = clampf(seconds, 0.0, duration)
	if weight <= 0:
		face_sample.emit({})
		return
	var i := mini(_times.bsearch(time), _frames.size() - 1)
	var a: Dictionary = _frames[maxi(0, i - 1)]
	var b: Dictionary = _frames[i]
	var mix := clampf((time - a.time) / maxf(b.time - a.time, 0.000001), 0.0, 1.0)
	var angles := {}
	for source in _targets:
		if not a.angles.has(source) and not b.angles.has(source):
			continue
		var bone: Bone2D = _targets[source]
		var angle := lerp_angle(a.angles.get(source, 0.0), b.angles.get(source, 0.0), mix)
		angles[bone] = angles.get(bone, 0.0) + angle
	for bone in angles:
		_saved[bone] = bone.transform
		bone.rotation = lerp_angle(bone.rotation, bone.rest.get_rotation() + angles[bone], weight)
	if torso_pixels > 0 and _targets.has("Hips") and a.has("root") and b.has("root"):
		var hip: Bone2D = _targets.Hips
		if not _saved.has(hip):
			_saved[hip] = hip.transform
		var offset := Vector2(a.root[0], a.root[1]).lerp(Vector2(b.root[0], b.root[1]), mix)
		hip.position += offset * torso_pixels * weight
	var fa: Dictionary = a.get("face", {})
	var fb: Dictionary = b.get("face", {})
	var face := {}
	for key in fa.keys() + fb.keys():
		face[key] = clampf(lerpf(fa.get(key, 0.0), fb.get(key, 0.0), mix), 0, 1)
	if not face.is_empty():
		_scale(left_eye, Vector2(1, 1 - 0.94 * face.get("eyeBlinkLeft", 0.0)))
		_scale(right_eye, Vector2(1, 1 - 0.94 * face.get("eyeBlinkRight", 0.0)))
		var smile: float = (face.get("mouthSmileLeft", 0.0) + face.get("mouthSmileRight", 0.0)) / 2.0
		_scale(mouth, Vector2(1 + 0.55 * smile, 1 + 4 * face.get("jawOpen", 0.0)))
	face_sample.emit(face)


func _scale(node: Node2D, factor: Vector2) -> void:
	if node:
		_saved[node] = node.transform
		node.scale *= Vector2.ONE.lerp(factor, weight)
