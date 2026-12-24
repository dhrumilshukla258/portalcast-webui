import { loadPlayer } from '@/player';
import { fetchAhead } from '@/utils/staleBuild';

// Start downloading the player code on Play, while the server resolves the movie link.
// Dynamic imports share the module download with React.lazy. No video is requested here.
// Both have ended before a failure is told: a file still on its way would no longer count as fetched ahead.
export const loadVideoPlayer = async () => {
  const player = loadPlayer().then(() => null, (error: unknown) => ({ error }));
  try {
    return await import('@/components/organisms/video/VideoPlayer');
  } finally {
    const failed = await player;
    // eslint-disable-next-line no-unsafe-finally -- either failure is the same one: a file is not there
    if (failed) throw failed.error;
  }
};
export const warmVideoPlayer = () => { void fetchAhead(loadVideoPlayer); };
