# Third-party notices

The USB protocol packets and preset-stream format used in `app/src/main/java/se/jonsolberg/hxstomp/usb/`
are based on the protocol documentation of **OpenHX** (https://github.com/allansomensi/openhx).

```
MIT License

Copyright (c) 2026 Allan Somensi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

Live editing (`app/src/main/java/se/jonsolberg/hxstomp/live/`) follows the protocol and preset format documented
by **fretwire** (https://github.com/john-baxter-dev/fretwire): frames, channels and handshake, the edit messages,
the preset stream and the status notifications. The test vectors and the preset captures in
`app/src/test/resources/fretwire/` come from fretwire's test suite. fretwire is dual-licensed MIT / Apache-2.0;
used here under the MIT licence:

```
MIT License

Copyright (c) 2026 The fretwire authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The rules for keeping the pedal responsive (reading and acknowledging its notifications all the time, never
resetting the USB device, closing the session cleanly) also draw on the protocol notes of **TonePush**
(https://github.com/crmne/tonepush, MIT, © 2026 Carmine Paolino) and **hxtra-editor**
(https://github.com/danisommer/hxtra-editor, GPL-3.0). No code was copied from either.

## Barlow and Barlow Condensed (fonts)

Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow). Licensed under the SIL Open Font License 1.1; the full text is in `web/fonts/OFL.txt`.

---

`web/js/nam.js` (NAM A2 Lite capture → IR conversion) is ported from **hxtra-editor**
(https://github.com/danisommer/hxtra-editor, `crates/hxs-core/src/nam.rs`), GPL-3.0-or-later, which follows
HXtra's `tools/nam2ir.py` (https://github.com/wisemandenny/hxtra).
