import assert from 'node:assert/strict';
import test from 'node:test';
import { dolbyTrack, libraryFile } from '../src/utils/browserAudio.ts';

const api = 'https://portal.example/api';

test('a resumed local file and the Jellyfin web transcode identify the same seekable original', () => {
  const url = `${api}/local/stream?t=example`;
  const direct = libraryFile('/api/local/stream?t=example', api);
  assert.deepEqual(direct, { url, token: 'example', jellyfin: false });
  assert.deepEqual(libraryFile(`${api}/local/jf/master.m3u8?t=example&m3u8=1`, api),
    { ...direct, jellyfin: true });
});

test('leaves external URLs, providers, live channels and preconverted folder HLS alone', () => {
  for (const path of [
    'https://other.example/api/local/stream?t=x', '/api/proxy?t=x', '/live.m3u8?t=x',
    '/api/local/hls/index.m3u8?t=x', '/api/local/stream?t=x&m3u8=1', '/api/local/stream',
  ]) assert.equal(libraryFile(path, api), null);
});

test('identifies Dolby on a file card or media probe without discarding alternate languages', () => {
  assert.equal(dolbyTrack([{ codec: 'AC3', channels: 6 }]), 'ac-3');
  assert.equal(dolbyTrack([{ codec_name: 'eac3' }]), 'ec-3');
  assert.equal(dolbyTrack([{ codec_name: 'aac' }]), null);
  assert.equal(dolbyTrack([{ codec: 'ac3' }, { codec: 'aac' }]), null);
  assert.equal(dolbyTrack(undefined), null);
});
