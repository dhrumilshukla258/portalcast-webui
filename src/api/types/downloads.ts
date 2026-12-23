/** The query of GET /api/v2/download-link (the server's route: `id` is required, the rest as the stream was started). */
export type DownloadLinkParams = {
  /** The movie or episode. */
  id: string | number;
  /** The series, for an episode. */
  series?: string | number;
  /** Sent for an episode ("1" or "true"; anything else is a movie). */
  isSeries?: boolean | string;
  /** The portal's own address of the file, as the title gave it (sealed by the server). */
  cmd?: string;
  /** Names the downloaded file; the server strips characters a file name cannot hold. */
  title?: string;
};

/** `url` is relative to the server and carries a short-lived token (`/api/v2/download?t=...`). */
export interface DownloadLinkResponse {
  url: string;
}
