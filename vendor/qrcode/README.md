# QR code encoder (ported)

- From qrcode 1.5.4 (MIT) and its dependency dijkstrajs 1.0.3 (MIT); see LICENSE
- Sources: https://registry.npmjs.org/qrcode/-/qrcode-1.5.4.tgz
  `sha512-1ca71Zgiu6ORjHqFBDpnSMTR2ReToX4l1Au1VFLyVeBTFavzQnv5JxMFr3ukHVKpSrSA2MCk0lNJSykjUfz7Zg==`
  and https://registry.npmjs.org/dijkstrajs/-/dijkstrajs-1.0.3.tgz
  `sha512-qiSlmBq9+BCdCA/L46dw8Uy93mloxsPSbwnm5yrKn2vMPiy8KyAskTF6zuV/j5BMsmOGZDPs7KjU+mjb670kfA==`
- Not a copy: `src/utils/qrCode.ts` is a TypeScript port of what the sign-in screen needs (error correction level M,
  numeric, alphanumeric and byte mode, a PNG). `tests/qrCode.test.mjs` compares it with the package's results.
