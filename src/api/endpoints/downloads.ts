import { api } from '@/api/client';
import type { DownloadLinkParams, DownloadLinkResponse } from '@/api/types/downloads';

export const getDownloadLink = async (
  params: DownloadLinkParams
): Promise<DownloadLinkResponse> =>
  (await api.get<DownloadLinkResponse>('/v2/download-link', { params })).data;

