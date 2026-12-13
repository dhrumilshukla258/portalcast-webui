import {
  AppendOnlyStreamTarget, canEncodeAudio, Conversion, EncodedPacketSink,
  EncodedVideoPacketSource, Input, MATROSKA, MP4, Mp4OutputFormat, Output, Quality, UrlSource,
} from 'mediabunny';
import { registerAc3Decoder } from '@mediabunny/ac3';

registerAc3Decoder();

// MSE operations are asynchronous and only one may be outstanding. Aborting a
// conversion wakes a writer even when the user has paused with a full buffer.
function waitFor(target: EventTarget, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = (e: Event) => {
      target.removeEventListener(event, finish);
      target.removeEventListener('error', finish);
      signal.removeEventListener('abort', finish);
      if (e.type === 'error') reject(new Error('Media buffer failed'));
      else resolve();
    };
    target.addEventListener(event, finish);
    target.addEventListener('error', finish);
    signal.addEventListener('abort', finish);
  });
}

/** Attach to the player's existing <video>. Only the audio is decoded and encoded;
 * video packets go straight from the file into the same fragmented MP4 timeline. */
export async function playDolby(
  url: string, media: MediaSource, video: HTMLVideoElement, signal: AbortSignal,
  fail: () => void, resumeAt = 0,
) {
  const input = new Input({
    formats: [MATROSKA, MP4],
    source: new UrlSource(url, {
      getRetryDelay: attempt => attempt < 2 ? 0.5 : null,
      handleUnhandledError: fail,
    }),
  });
  signal.addEventListener('abort', () => input.dispose(), { once: true });
  const [picture, audio, duration] = await Promise.all([
    input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack(), input.getDurationFromMetadata(),
  ]);
  if (!picture || !audio || !duration || !Number.isFinite(duration)) throw new Error('Missing tracks or duration');
  const [codec, sound, numberOfChannels, sampleRate] = await Promise.all([
    picture.getCodecParameterString(), audio.getCodec(), audio.getNumberOfChannels(), audio.getSampleRate(),
  ]);
  const mime = `video/mp4; codecs="${codec},mp4a.40.2"`;
  if (!codec || !MediaSource.isTypeSupported(mime) || (sound !== 'ac3' && sound !== 'eac3')) {
    throw new Error('Unsupported media');
  }
  const settings = {
    numberOfChannels, sampleRate, quality: new Quality({ bitrate: numberOfChannels > 2 ? 384000 : 192000 }),
  };
  if (!await canEncodeAudio('aac', settings)) {
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
    registerAacEncoder();
  }
  if (signal.aborted) return;
  const buffer = media.addSourceBuffer(mime);
  media.duration = duration;
  const packets = new EncodedPacketSink(picture);
  let active: AbortController | undefined;
  let pendingSeek: number | undefined;

  async function run(time: number, pass: AbortSignal) {
    // A seek beyond the buffered range starts a new, independently decodable
    // fragment at the preceding keyframe. Keep the original seek bar and cues.
    const key = time > 0 ? await packets.getKeyPacket(time, { verifyKeyPackets: true }) : null;
    const start = Math.max(0, key?.timestamp ?? 0);
    if (pass.aborted) return;
    if (buffer.updating) await waitFor(buffer, 'updateend', pass);
    if (pass.aborted) return;
    if (media.readyState === 'open') buffer.abort();
    if (buffer.buffered.length) {
      buffer.remove(0, Infinity);
      await waitFor(buffer, 'updateend', pass);
    }
    if (pass.aborted) return;
    buffer.timestampOffset = start;
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'fragmented' }),
      target: new AppendOnlyStreamTarget(new WritableStream<Uint8Array>({
        async write(bytes) {
          // Pace the producer, including while paused. Do not download the whole
          // movie, or keep hours of 4K data behind the playhead.
          while (!pass.aborted && buffer.buffered.length &&
            buffer.buffered.end(buffer.buffered.length - 1) > video.currentTime + 12) {
            await waitFor(video, 'timeupdate', pass);
          }
          if (pass.aborted) return;
          if (buffer.buffered.length && buffer.buffered.start(0) < video.currentTime - 18) {
            buffer.remove(0, video.currentTime - 10);
            await waitFor(buffer, 'updateend', pass);
          }
          if (pass.aborted) return;
          buffer.appendBuffer(bytes as Uint8Array<ArrayBuffer>);
          await waitFor(buffer, 'updateend', pass);
          if (!pass.aborted && buffer.buffered.length) pendingSeek = undefined;
        },
      })),
    });
    const conversion = await Conversion.init({
      input, output, tracks: 'primary', trim: { start }, tags: {},
      audio: { codec: 'aac', ...settings }, showWarnings: false,
    });
    if (pass.aborted || !conversion.isValid || conversion.discardedTracks.length ||
      !output.tracks.some(track => track.source instanceof EncodedVideoPacketSource) ||
      !output.tracks.some(track => track.type === 'audio')) {
      await conversion.cancel();
      if (!pass.aborted) throw new Error('Cannot preserve the video');
      return;
    }
    pass.addEventListener('abort', () => { void conversion.cancel().catch(() => {}); }, { once: true });
    await conversion.execute();
    if (!pass.aborted && media.readyState === 'open') media.endOfStream();
  }

  function restart() {
    const time = video.currentTime;
    if (time === pendingSeek) return;
    // While a keyframe lookup is pending, the old ranges are about to be
    // replaced. A second seek back into them must supersede that lookup.
    if (pendingSeek === undefined) {
      const ranges = video.buffered;
      for (let i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= time && time < ranges.end(i)) return;
      }
    }
    pendingSeek = time;
    active?.abort();
    active = new AbortController();
    const pass = active.signal;
    void run(time, pass).catch(() => { if (!pass.aborted) fail(); });
  }
  signal.addEventListener('abort', () => active?.abort(), { once: true });
  video.addEventListener('seeking', restart, { signal });
  // Set the default start position before loadedmetadata. Otherwise a resume
  // fetches and converts the opening GOP before Vidstack seeks to the saved time.
  if (resumeAt > 2 && resumeAt < duration) video.currentTime = resumeAt;
  restart();
}
