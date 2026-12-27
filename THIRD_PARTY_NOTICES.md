# Third-party notices

Bredbord is MIT licensed (see `LICENSE`). It builds on the work below; each keeps its own license.

## Libraries bundled into the app

| Library                                                  | License | Copyright                               |
| -------------------------------------------------------- | ------- | --------------------------------------- |
| [three.js](https://github.com/mrdoob/three.js)           | MIT     | © 2010-2026 three.js authors            |
| [avr8js](https://github.com/wokwi/avr8js)                | MIT     | © 2019-2025 Uri Shaked                  |
| [rp2040-wasm](https://www.npmjs.com/package/rp2040-wasm) | MIT     | © 2026 the rp2040-wasm contributors     |
| [Tiptap](https://github.com/ueberdosis/tiptap)           | MIT     | © 2025 Tiptap GmbH                      |
| [ProseMirror](https://prosemirror.net)                   | MIT     | © 2015-2017 Marijn Haverbeke and others |
| [yaml](https://github.com/eemeli/yaml)                   | ISC     | © Eemeli Aro                            |

The full license texts ship with each package in `node_modules/<name>/LICENSE`.

## Gerber viewer

`public/gerber-viewer/` is an unmodified copy of `index.html` from
[VisualGerber](https://github.com/WeSpeakEnglish/VisualGerber) (commit `298316f`), MIT, © 2026 Aleksei Tertychnyi.
Its license and those of the libraries inside it (three.js, JSZip, pako) are in the same folder. To update it, copy
the new `index.html` and run `npm test`.

## Fonts

Atkinson Hyperlegible Next and Mono, Barlow Semi Condensed and Sometype Mono are bundled from the
[Fontsource](https://fontsource.org) packages and are under the SIL Open Font License 1.1; the license
texts ship in `node_modules/@fontsource*/<name>/LICENSE`.
