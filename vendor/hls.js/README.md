# hls.js (vendored)

- Version: 1.7.5 (newest 1.x stable on 2026-12-22; npm `latest`), Apache-2.0 (see LICENSE)
- File: `hls-1.7.5.min.js`, copied unchanged from `dist/hls.min.js` of the npm package. This is the FULL build
  (alternate audio, subtitles, HEVC / AC-3 in transport streams); do not switch to the `light` build.
- Source: https://registry.npmjs.org/hls.js/-/hls.js-1.7.5.tgz
- Package integrity (npm `dist.integrity`):
  `sha512-QeE7+eC4fQ5LoeUbfg86tf6M5Nr9LMPMtRCRN42SsKM7AAKGjNULFFlWfKlNZDtBbFBmwQ8VM/pKIcx7TvNE5g==`
- sha512 of `hls-1.7.5.min.js` itself: see `SHA512SUMS` in this folder.

## How it is used

`src/context/video/hlsLibrary.ts` imports the file with `?url`, so the build emits it as its own hashed static file
(`assets/hls-1.7.5.min-<hash>.js`, not bundled, not transformed, ES5 so it also runs on Chrome 68 and iOS 12).
`useHlsRecovery.ts` hands that URL to vidstack as the HLS provider's `library`; vidstack adds a `<script>` for it only
when an HLS source is played. The service worker does not precache it (`globIgnores` in `vite.config.ts`);
it is cached the first time it is used (CacheFirst rule).

## How to update

1. `npm view hls.js@1 version dist.integrity dist.tarball`, take the newest stable 1.x.
2. Download the tarball, check its sha512 against `dist.integrity`, extract (run nothing from it).
3. Copy `dist/hls.min.js` as `hls-<version>.min.js` and `LICENSE`; update this file, `SHA512SUMS` and the import in
   `src/context/video/hlsLibrary.ts`; delete the old file.
4. Check the version's advisories (GitHub security page of video-dev/hls.js, `npm view`).
