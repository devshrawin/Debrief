# Third-party notices

Debrief Pro bundles these third-party components. The first two are for local voice recognition, the third for MP3 downloads, the fourth draws the background, the last two draw the interface.

## WeSpeaker speaker model (`extension/models/wespeaker_resnet34_lm.onnx`)
- ResNet34 speaker embedding model (VoxCeleb, large-margin fine-tuned) from the WeSpeaker project: <https://github.com/wenet-e2e/wespeaker>.
- Licensed under Creative Commons Attribution 4.0 International (CC-BY-4.0). The WeSpeaker project states that its pretrained models follow the licence of their training data: "The pretrained model on VoxCeleb follows Creative Commons Attribution 4.0 International License, since it is used as license of the VoxCeleb dataset." (<https://github.com/wenet-e2e/wespeaker/blob/master/docs/pretrained.md>). Licence text: <https://creativecommons.org/licenses/by/4.0/>. Some third-party mirrors list other licences (Apache-2.0, MIT); those apply to the toolkit code or are mistakes, and this notice follows the project's own page. The model file is used unmodified apart from export to ONNX by the project.
- If you redistribute the extension, keep this notice. The model was trained on public speech data (VoxCeleb); see the WeSpeaker project for the data terms.

## ONNX Runtime Web (`extension/vendor/ort/`)
- ONNX Runtime Web (WebAssembly build), copyright Microsoft Corporation, MIT licence: <https://github.com/microsoft/onnxruntime>.


## MP3 encoder (`extension/vendor/mp3/mp3.wasm`)
- wasm-media-encoders 0.7.0, copyright arseneyr, MIT licence: <https://github.com/arseneyr/wasm-media-encoders>.
- It is a WebAssembly build of LAME, licensed under the GNU Library General Public License (LGPL): <https://lame.sourceforge.io/>. It is used unmodified, as a separate file.

## Moving background (`src/fluid.js`)
- A trimmed port of WebGL Fluid Simulation, copyright 2017 Pavel Dobryakov, MIT licence: <https://github.com/PavelDoGreat/WebGL-Fluid-Simulation>. The full licence text is at the top of the file.

## Liquid glass (`src/glass/vendor/`)
- bilalgursen/liquid-glass, MIT licence: <https://github.com/bilalgursen/liquid-glass>.
- Copyright (c) 2026 Bilal Abdullah Gürşen. The full licence text is in `src/glass/vendor/LICENSE`.

## React and React DOM
- Copyright (c) Meta Platforms, Inc. and affiliates, MIT licence: <https://github.com/facebook/react>.
