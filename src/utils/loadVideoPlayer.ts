import { loadPlayer } from '@/player';
import { fetchAhead } from '@/utils/staleBuild';

// Start downloading the player code on Play, while the server resolves the movie link.
// Dynamic imports share the module download with React.lazy. No video is requested here.
export const loadVideoPlayer = () =>
  Promise.all([import('@/components/organisms/video/VideoPlayer'), loadPlayer()]).then(([page]) => page);
export const warmVideoPlayer = () => { void fetchAhead(loadVideoPlayer); };
