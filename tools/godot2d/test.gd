extends SceneTree
# godot --headless --path tools/godot2d --script res://test.gd

func _initialize() -> void:
	call_deferred("verify")


func verify() -> void:
	var scene = load("res://demo.tscn").instantiate()
	root.add_child(scene)
	var motion = scene.motion
	assert(motion.load_motion("res://wave.json"))
	motion.playing = false
	motion.seek(0.5)
	var arm: Bone2D = scene.skeleton.find_child("LeftArm", true, false)
	var hand: Bone2D = scene.skeleton.find_child("LeftHandIndex1", true, false)
	var spine: Bone2D = scene.skeleton.find_child("Spine2", true, false)
	assert(is_equal_approx(arm.rotation, 0.25))
	assert(is_equal_approx(hand.rotation, -0.25))
	assert(is_equal_approx(motion.left_eye.scale.y, 0.06))
	assert(is_equal_approx(motion.mouth.scale.y, 3.4))
	motion.weight = 0.5
	for i in 12:
		await process_frame
	assert(is_equal_approx(arm.rotation, 0.125))
	assert(is_equal_approx(motion.mouth.scale.y, 2.2))
	var current_angle := spine.rotation
	motion.restore_base()
	assert(absf(spine.rotation) > 0.001)
	assert(is_equal_approx(current_angle, spine.rotation * 0.5))
	assert(is_zero_approx(arm.rotation))
	assert(is_equal_approx(motion.left_eye.scale.y, 1))
	motion.only_mapped = true
	motion.bone_map = {"LeftArm": "Spine2"}
	motion.rebind()
	motion.weight = 1.0
	motion.seek(0.35)
	assert(is_equal_approx(spine.rotation, 0.25))
	assert(is_zero_approx(arm.rotation))
	motion.weight = 0.0
	motion.seek(0.5)
	assert(is_equal_approx(motion.left_eye.scale.y, 1.0))
	motion.weight = 1.0
	motion.seek(2.85)
	var brow: Line2D = scene.brows.Left
	var lips: Polygon2D = motion.mouth
	var eyes: Polygon2D = motion.left_eye
	assert(brow.points[0].y > brow.points[1].y)
	assert(eyes.polygon[0].y < 0)
	var pressed := lips.polygon[12].y
	motion.seek(4.35)
	assert(brow.points[0].y < brow.points[1].y)
	assert(eyes.polygon[0].y > 0)
	assert(lips.polygon[0].y > lips.polygon[12].y and lips.polygon[12].y > pressed)
	motion.weight = 0.0
	motion.seek(4.35)
	assert(is_equal_approx(brow.points[0].y, brow.points[1].y))
	assert(is_zero_approx(lips.polygon[0].y))
	print("Godot 2D rig, fingers, face, AnimationPlayer, weights and remapping OK")
	quit()
