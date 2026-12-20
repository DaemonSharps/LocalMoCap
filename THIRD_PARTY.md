# Сторонние компоненты

- [Three.js r175](https://github.com/mrdoob/three.js/tree/r175), включая GLTFExporter и OrbitControls. [Лицензия MIT](licenses/three.txt).
- [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.22-rc.20250304), JavaScript и WebAssembly от Google. [Apache License 2.0](licenses/Apache-2.0.txt).
- Модели Google MediaPipe [Pose Landmarker Full, float16, v1](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task), [Hand Landmarker, float16, v1](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) и [Face Landmarker, float16, v1](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task). Файлы моделей включаются в автономную сборку без изменений. Описание и сведения о моделях опубликованы на страницах [Pose](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker#models), [Hand](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker#models) и [Face](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker#models).

Для сборки используется esbuild. Его исполняемый файл в приложение не входит.
