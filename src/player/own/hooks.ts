// What a component reads of the player. It is drawn again only when that one value changes.
import { useCallback, useContext, useMemo, useSyncExternalStore, type RefObject } from 'react';
import type { PlayerKit } from '../types.ts';
import { PlayerContext } from './context.ts';
import type { Selectable, SelectList } from './lists.ts';
import type { OwnPlayer } from './player.ts';
import { Remote } from './remote.ts';
import type { PlayerState } from './state.ts';
import type { TextTrack } from './textTrack.ts';

export function useOwnPlayer(): OwnPlayer {
  const player = useContext(PlayerContext);
  if (!player) throw new Error('outside of the player');
  return player;
}

export const useMediaPlayer = (): OwnPlayer | null => useContext(PlayerContext);

export function useMediaState<K extends keyof PlayerState>(key: K): PlayerState[K] {
  const { state } = useOwnPlayer();
  const subscribe = useCallback((reader: () => void) => state.watch(key, reader), [state, key]);
  return useSyncExternalStore(subscribe, () => state[key]);
}

/** Also above the player, with its ref: it is asked for when a button is pressed. */
export function useMediaRemote(ref?: RefObject<unknown>): Remote {
  const player = useContext(PlayerContext);
  return useMemo(() => player?.remote ?? new Remote(() => (ref?.current as OwnPlayer | null) ?? null), [player, ref]);
}

const pick = <T extends Selectable>(list: SelectList<T>, item: T) => () => { if (list.items.includes(item)) list.pick(item); };

export const useVideoQualityOptions: PlayerKit['useVideoQualityOptions'] = () => {
  const { qualities: list } = useOwnPlayer();
  const items = useMediaState('qualities');
  const quality = useMediaState('quality');
  const isAuto = useMediaState('autoQuality');
  return useMemo(() => {
    const valueOf = (one: { height: number; bitrate: number }) => `${one.height}_${one.bitrate}`;
    const sorted = [...items].sort((a, b) => a.height - b.height || (a.bitrate ?? 0) - (b.bitrate ?? 0));
    const options = [
      { label: 'Auto', value: 'auto', select: () => list.pickAuto() },
      ...sorted.map((one) => ({ label: `${one.height}p`, value: valueOf(one), select: pick(list, one) })),
    ];
    return Object.assign(options, { selectedValue: !isAuto && quality ? valueOf(quality) : 'auto', selectedQuality: quality });
  }, [list, items, quality, isAuto]);
};

export const useAudioOptions: PlayerKit['useAudioOptions'] = () => {
  const { audioTracks: list } = useOwnPlayer();
  const items = useMediaState('audioTracks');
  const shown = useMediaState('audioTrack');
  return useMemo(() => Object.assign(
    items.map((track) => ({ label: track.label, value: track.label.toLowerCase(), track, select: pick(list, track) })),
    { selectedValue: shown?.label.toLowerCase() },
  ), [list, items, shown]);
};

export const useCaptionOptions: PlayerKit['useCaptionOptions'] = () => {
  const { textTracks: list } = useOwnPlayer();
  const items = useMediaState('textTracks');
  const shown = useMediaState('textTrack');
  return useMemo(() => {
    const valueOf = (track: TextTrack) => `${track.id}:${track.kind}-${track.label.toLowerCase()}`;
    const off = { label: 'Off', value: 'off', track: null, select: () => { if (list.selected) list.selected.mode = 'disabled'; } };
    const options = items.filter((track) => track.isCaptions).map((track) => ({
      label: track.label, value: valueOf(track), track, select: () => { if (list.items.includes(track)) track.mode = 'showing'; },
    }));
    return Object.assign([off, ...options], { selectedValue: shown ? valueOf(shown) : 'off' });
  }, [list, items, shown]);
};
