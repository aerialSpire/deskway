# Vendored browser assets

## xterm.js

The terminal loads these published ES modules and stylesheet directly from Deskway's static
files. The packages use the MIT license.

| Package and registry archive | Archive path | Local file | Bytes | SHA-256 |
|---|---|---|---:|---|
| [@xterm/xterm 6.0.0](https://registry.npmjs.org/@xterm/xterm/-/xterm-6.0.0.tgz) | `package/lib/xterm.mjs` | `xterm.mjs` | 344970 | `b336ec65a086c056d4804b3d4c2347da5663d3f23c3f25be866467bd8857ad59` |
| [@xterm/xterm 6.0.0](https://registry.npmjs.org/@xterm/xterm/-/xterm-6.0.0.tgz) | `package/css/xterm.css` | `xterm.css` | 7112 | `854a7c0fb70e8b1a083c16797ab827299fb18744f5ad34f227b48337e33293c6` |
| [@xterm/xterm 6.0.0](https://registry.npmjs.org/@xterm/xterm/-/xterm-6.0.0.tgz) | `package/LICENSE` | `xterm.LICENSE` | 1261 | `b569f629d00f2626a8100df2a1798210535621e42164dfd426a6fe5aac7b0ccd` |
| [@xterm/addon-fit 0.11.0](https://registry.npmjs.org/@xterm/addon-fit/-/addon-fit-0.11.0.tgz) | `package/lib/addon-fit.mjs` | `addon-fit.mjs` | 1967 | `2d87e1bddc73be9111de8beee5370c3bb7aac9c94e18e6f245f02ca741ef1769` |
| [@xterm/addon-fit 0.11.0](https://registry.npmjs.org/@xterm/addon-fit/-/addon-fit-0.11.0.tgz) | `package/LICENSE` | `addon-fit.LICENSE` | 1103 | `e256f01188af527e4d06d21d06fbf785ae9c50d4b328bf03cbe0ba7f0aa4228f` |
| [@xterm/addon-search 0.16.0](https://registry.npmjs.org/@xterm/addon-search/-/addon-search-0.16.0.tgz) | `package/lib/addon-search.mjs` | `addon-search.mjs` | 39031 | `3ea90162233f867b938cd29b8ad98f589643436bbb5445bd11b825dc99ff0c04` |
| [@xterm/addon-search 0.16.0](https://registry.npmjs.org/@xterm/addon-search/-/addon-search-0.16.0.tgz) | `package/LICENSE` | `addon-search.LICENSE` | 1103 | `689ceb10716bd7a87a804c14951d7c2b818cbd60aab83d540902470ce3b13444` |
| [@xterm/addon-unicode11 0.9.0](https://registry.npmjs.org/@xterm/addon-unicode11/-/addon-unicode11-0.9.0.tgz) | `package/lib/addon-unicode11.mjs` | `addon-unicode11.mjs` | 31220 | `37bb2d573c615661c875398be2a3497e02bd21d7202a5d1159f6ab70a8cfc2f2` |
| [@xterm/addon-unicode11 0.9.0](https://registry.npmjs.org/@xterm/addon-unicode11/-/addon-unicode11-0.9.0.tgz) | `package/LICENSE` | `addon-unicode11.LICENSE` | 1103 | `e256f01188af527e4d06d21d06fbf785ae9c50d4b328bf03cbe0ba7f0aa4228f` |
| [@xterm/addon-webgl 0.19.0](https://registry.npmjs.org/@xterm/addon-webgl/-/addon-webgl-0.19.0.tgz) | `package/lib/addon-webgl.mjs` | `addon-webgl.mjs` | 126558 | `5ac2cbbb8a861ba99176eda0ee91f10c08de32d091e3488edf699ad111131ebb` |
| [@xterm/addon-webgl 0.19.0](https://registry.npmjs.org/@xterm/addon-webgl/-/addon-webgl-0.19.0.tgz) | `package/LICENSE` | `addon-webgl.LICENSE` | 1103 | `21b975c39532001d431dc3b2c29fbff691d83f370833a66b54698bda290fde0e` |

The WebGL addon and xterm 6.0.0 were published from the same xterm.js commit
(`f447274f430fd22513f6adbf9862d19524471c04`). The WebGL package metadata omits a peer dependency.

To update, fetch the version's metadata from
`https://registry.npmjs.org/@xterm%2f<package>/<version>`. Download `dist.tarball` and verify its
SHA-512 in base64 against `dist.integrity` (for example, with `openssl dgst -sha512 -binary`
and `openssl base64 -A`). Use `tar -xOf` to copy the archive members above as published.
Update the versions, sizes and SHA-256 values in this table. Import the modules directly and
run the browser terminal trial.

## qrcode-generator

The Scan to open dialog uses the published MIT-licensed ES module directly.

| Package and source | Source path | Local file | Bytes | SHA-256 |
|---|---|---|---:|---|
| [qrcode-generator 2.0.4](https://registry.npmjs.org/qrcode-generator/-/qrcode-generator-2.0.4.tgz) | `package/dist/qrcode.mjs` | `qrcode.mjs` | 51907 | `ea91d7118a5395289170da848b7c6758b996163bfbccf312591ab65a4911b7c0` |
| [qrcode-generator 2.0.4 upstream license](https://github.com/kazuhikoarase/qrcode-generator/blob/83b7e8fe3fddd3b0368dbafd6ce56995bd25e3c8/LICENSE) | `LICENSE` | `qrcode.LICENSE` | 1071 | `3a850fa5f08101db6f40676c2786e10bd2cd5fff7b12ffdf1e0c434d4e49d90c` |

## Maple Mono

`../fonts/` contains the four unmodified Maple Mono NL faces and their SIL Open Font License 1.1.
They came from `MapleMonoNL-Woff2.zip` in [Maple Mono v7.9](https://github.com/subframe7536/maple-font/releases/tag/v7.9)
(2025-12-05). The archive SHA-256 is `ee68eea2553fb2b5fffba69b57ecb5e5ba5dd6132785485c900e3e680ed7d221`.

| Archive path | Local file in `../fonts/` | Bytes | SHA-256 |
|---|---|---:|---|
| `MapleMonoNL-Regular.ttf.woff2` | `MapleMonoNL-Regular.ttf.woff2` | 66676 | `10c30e7541fcc653e58cc23b0df459848fedbc2419c1ccf41969e78908c90eed` |
| `MapleMonoNL-Bold.ttf.woff2` | `MapleMonoNL-Bold.ttf.woff2` | 69560 | `c945deca6342cbd6cda6666b62388fd56de5655a0d7c4de9cd7f745b20129994` |
| `MapleMonoNL-Italic.ttf.woff2` | `MapleMonoNL-Italic.ttf.woff2` | 75408 | `277b664fd2dfcdfbae8d436877cc10d5f582bf48e06a21f3d9d7545baf6f9972` |
| `MapleMonoNL-BoldItalic.ttf.woff2` | `MapleMonoNL-BoldItalic.ttf.woff2` | 77876 | `0f818832c259ead4e8121290d1c9068480d3305343afb4c6042c590692b1b016` |
| `LICENSE.txt` | `MapleMono-OFL.txt` | 4394 | `eb2d28d2e565a0757e3d64e34ebb452e75a0cad87c0ab3faf4e08ba7596de902` |
