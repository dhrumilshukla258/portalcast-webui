import { useContext, useEffect, useState } from 'react';
import { LiveSocketContext } from '@/context/useSocket';
import { toast } from 'react-toastify';
import type { MediaItem } from '@/types';
import type { PlaybackInfo } from '@/context/SocketContextTypes';

interface CastReceiverProps {
  playCastedMedia: (
    media: MediaItem,
    streamUrl?: string,
    rawStreamUrl?: string,
    contentType?: 'movie' | 'series' | 'tv'
  ) => void;
}

export function useCastReceiver({ playCastedMedia }: CastReceiverProps) {
  const { socket, isReceiver } = useContext(LiveSocketContext); // drawn by the whole app: not on every device's coming and going
  // Where a cast starts, with what was cast: what plays after it starts at its own place.
  const [cast, setCast] = useState<{ media: MediaItem; state?: PlaybackInfo } | null>(null);

  useEffect(() => {
    if (!socket || !isReceiver) return;

    const handleCastCommand = (data: {
      command: string;
      payload: {
        media: MediaItem;
        streamUrl?: string;
        rawStreamUrl?: string;
        playbackInfo?: PlaybackInfo;
        contentType?: 'movie' | 'series' | 'tv';
      };
      from: string;
    }) => {
      if (data.command === 'play') {
        const { media, streamUrl, rawStreamUrl, playbackInfo, contentType } =
          data.payload;
        toast.info(`Casting from ${data.from}...`);

        playCastedMedia(media, streamUrl, rawStreamUrl, contentType);
        setCast({ media, state: playbackInfo });
      }
    };

    socket.on('receive_cast_command', handleCastCommand);
    return () => {
      socket.off('receive_cast_command', handleCastCommand);
    };
  }, [socket, isReceiver, playCastedMedia]);

  /** The cast's position and volume, while `item` is what was cast. */
  const castStateOf = (item: MediaItem | null): PlaybackInfo | undefined =>
    item && cast?.media === item ? cast.state : undefined;

  return { castStateOf };
}
