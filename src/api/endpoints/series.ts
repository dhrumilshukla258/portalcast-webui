/* eslint-disable @typescript-eslint/no-explicit-any */
import { cachedGet } from '@/api/responseCache';
import { api } from '@/api/client';
import { API_PATHS } from '@/api/endpoints/channels';
import type { MediaItem, ChannelGroup, PaginatedResponse } from '@/api/types/channels';

export const getSeries = async (
  params: Record<string, any>,
  signal?: AbortSignal
): Promise<PaginatedResponse<MediaItem>> => {
  // Series lists, seasons and episode lists are cached; an episodeId lookup is never.
  const response = params?.episodeId
    ? (await api.get<PaginatedResponse<MediaItem>>(API_PATHS.SERIES, { params, signal })).data
    : await cachedGet<PaginatedResponse<MediaItem>>(API_PATHS.SERIES, { params, signal });
  if (!response) {
    throw new Error('No response data received from series API.');
  }

  return response;
};

// A season's pages loaded at most (useSeasonEpisodes' MAX_EPISODE_PAGES), one after the other.
const MAX_SEASON_PAGES = 15;

/** All of a season's episodes, as the provider lists them (the pages useSeasonEpisodes caches). */
export const getSeasonEpisodes = async (movieId: string, seasonId: string, category: string): Promise<MediaItem[]> => {
  let all: MediaItem[] = [];
  for (let page = 1; page <= MAX_SEASON_PAGES; page += 1) {
    const res = await getSeries({ movieId, seasonId, page, pageAtaTime: 1, category });
    const data = res.data || [];
    all = all.concat(data);
    const total = Number(res.total_items);
    if (data.length === 0 || !(total > all.length)) break;
  }
  return all;
};

export const getSeriesCategories = async (
  signal?: AbortSignal
): Promise<PaginatedResponse<ChannelGroup>> => {
  const response = (
    await cachedGet<any>(API_PATHS.SERIES_GROUPS, {
      signal,
    })
  );
  if (!response) {
    throw new Error('No response data received from series groups API.');
  }
  const rawData = response.data || response;
  const groupsList = Array.isArray(rawData) ? rawData : [];
  return {
    data: groupsList.map((g: any) => ({
      id: String(g.id),
      title: String(g.title || g.name || ''),
    })),
    page: 1,
    total_items: groupsList.length,
  };
};
