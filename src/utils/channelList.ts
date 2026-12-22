import { onServerRestart } from '@/api/answerVersions';
import { API_PATHS, askChannels } from '@/api/endpoints/channels';
import { keepStored, onAnswersCleared, readStored } from '@/api/responseCache';
import { createChannelList } from '@/utils/channelListStore';
import type { MediaItem } from '@/types';

/** The whole channel list, one for Live TV, Search, Sports, My List and the player. */
export const channelList = createChannelList<MediaItem>({
  stored: () => readStored(API_PATHS.CHANNELS),
  ask: askChannels,
  keep: (json) => keepStored(API_PATHS.CHANNELS, json),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

onServerRestart(channelList.restarted);
onAnswersCleared(channelList.reset);

export const allChannels = (): Promise<MediaItem[]> => channelList.get();
