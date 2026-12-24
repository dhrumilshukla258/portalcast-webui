# lucide icons (copied shapes)

- Version: lucide-react 0.555.0, ISC, parts from Feather MIT (see LICENSE)
- Source: https://registry.npmjs.org/lucide-react/-/lucide-react-0.555.0.tgz
- Package integrity (npm `dist.integrity`):
  `sha512-D8FvHUGbxWBRQM90NZeIyhAvkFfsh3u9ekrMvJ30Z6gnpBHS6HC6ldLg7tL45hwiIz/u66eKDtdA23gwwGsAHA==`

## How it is used

Only the icons the app shows, one file each in `src/components/ui/icons/`, with the shapes unchanged;
`createIcon.ts` there draws the same `<svg>` as the package did. `tests/icons.test.mjs` holds a hash of each
icon as the package drew it.

## Adding an icon

Copy the shapes from the same release (`dist/esm/icons/<name>.js`, without the `key`s) into
`src/components/ui/icons/<name>.ts`, export it in `index.ts` and add its hash to the test.
