// hls.js, from our own server at a fixed version (vendor/hls.js/README.md). `?url` makes the build
// emit the file as its own hashed static file; nothing is bundled or downloaded until vidstack adds
// a <script> for it, which it does only when an HLS source is played. Never a CDN address here.
import hlsLibraryUrl from '../../../vendor/hls.js/hls-1.7.5.min.js?url';

export { hlsLibraryUrl };
