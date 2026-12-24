# HX Stomp Control (web + Android)

Play and edit a **Line 6 HX Stomp** from your phone or browser over USB.

> ⚠️ **Experimental and under development.** Independent hobby project, not affiliated with Line 6 or
> Yamaha Guitar Group.

**[Open the web version](https://jonsolberg.github.io/hxstompcontrol/)** ·
**[Try the demo (no pedal needed)](https://jonsolberg.github.io/hxstompcontrol/?demo)** ·
**[Download the Android APK](https://github.com/jonsolberg/hxstompcontrol/releases/latest/download/HXStompControl.apk)** ·
[all releases](https://github.com/jonsolberg/hxstompcontrol/releases)

<p align="center">
  <img src="docs/web-direct.webp" width="760" alt="Direct mode: the pedal on screen">
</p>
<p align="center">
  <img src="docs/web-editor.webp" width="380" alt="Editor: signal chain, block settings and snapshots">
  <img src="docs/web-presets.webp" width="380" alt="Presets by bank">
  <img src="docs/web-system.webp" width="380" alt="Pedal and app settings">
  <img src="docs/phone-direct.webp" width="190" alt="Direct mode on a phone">
</p>

*Screenshots from the demo mode, with made-up preset names.*

## Features

- **Direct** – the pedal on screen: footswitches, knobs, presets, snapshots, tuner, looper, tempo and EXP pedals. Tap an edge of the pedal to see its jacks.
- **Presets** – all presets by bank with names and favourites. In the app: rename, copy, move, swap and delete, also by drag and drop.
- **Editor** – edit the preset on the pedal live (Android app): blocks, paths, controllers (EXP, footswitches, snapshots, MIDI, a block's on/off on a MIDI CC), footswitch labels and colours, tempo, favourites (add and save). Or edit `.hlx`/`.hls` files from HX Edit.
- **Pedal settings** (Android app) – Global Settings and Global EQ. The user IRs (upload WAV, rename, delete) are under a selected IR block in the editor.
- **System** – the pedal's Global Settings, the app's settings and a MIDI monitor. The connection button at the top shows the pedal setup the app needs.
- **HXtra** – with the [HXtra](https://github.com/wisemandenny/hxtra) firmware: snapshots 4–6, the extra footswitches FS6–FS10 and the NAM A2 Lite block, with .nam captures uploaded from it. Found on the pedal or set under System.
- **Demo** – add `?demo` to the address to try it without a pedal.

## Model names for live editing

The pedal sends models as numbers; the names come from your own HX Edit. The app ships none of Line 6's data.

1. On the Windows PC with HX Edit, download
   [Prepare-HX-model-names.cmd](https://github.com/jonsolberg/hxstompcontrol/releases/latest/download/Prepare-HX-model-names.cmd)
   and double-click it. It makes `HX Stomp model names.zip` on the desktop. (If Windows warns: *More info › Run anyway*.)
2. With the phone plugged into the PC by USB (unlocked, *File transfer*), the helper also puts the zip in the phone's Download folder. Otherwise copy it there yourself.
3. In the app: the Model names guide opens the first time the pedal connects (or Help › How to import them). Tap **Import the zip…**

On a Mac, zip `Helix.sym`, `HelixModelDefs.bin`, `HelixControls.json` and the `.models` files from
`/Applications/Line6/HX Edit.app/Contents/Resources`.

Close HX Edit while editing live. If the pedal stops responding, unplug its power for a moment.

## Browsers

Chrome, Edge, Firefox or Opera on a computer, or the Android app. Safari and iPhone/iPad have no Web MIDI (the file editor still works).

## Pedal setup

In Global Settings › MIDI/Tempo: **USB MIDI** On, **MIDI Base Channel** (the app reads it from the pedal), **MIDI PC Rx/Tx** USB or MIDI/USB,
**Snapshot CC Send** On. Optional: **Rx/Tx MIDI Clock** USB. Direct mode only uses the MIDI messages in the HX Stomp Owner's Manual.

## Building

Web: plain HTML/CSS/JS in [`web/`](web), no build step. Android: bundles `web/` and adds USB MIDI and live editing
([`app/`](app)). Pushing to GitHub runs the tests, builds the APK and publishes a release.

## Credits

USB protocol from [OpenHX](https://github.com/allansomensi/openhx) and [fretwire](https://github.com/john-baxter-dev/fretwire) (MIT);
safety notes from [TonePush](https://github.com/crmne/tonepush) and [hxtra-editor](https://github.com/danisommer/hxtra-editor) (GPL-3.0, also the NAM capture conversion);
fonts Barlow (OFL). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Line 6, HX Stomp, HX Edit and Helix are trademarks of Yamaha Guitar Group, Inc.

## Support

HX Stomp Control is free, open source and has no ads. If you find it useful, you can
[support me on Ko-fi](https://ko-fi.com/jonsolberg) ❤️

[![Support me on Ko-fi](https://img.shields.io/badge/Ko--fi-support%20me-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/jonsolberg)

## License

Copyright © 2026 Jon Solberg

This program is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
[GNU General Public License](LICENSE) for more details.
