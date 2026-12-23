import React, { useState } from 'react';
import { URL_PATHS } from '@/api/config';
import type { MediaItem } from '@/types';
import { channelDisplay, type RowGuide } from '@/utils/channelRow';

interface TvChannelListCardProps {
  item: MediaItem;
  /** Grids (MediaGrid): called with the channel. */
  onClick?: (item: MediaItem) => void;
  /** Lists (TvChannelList): one stable handler for every row, called with the row's index. */
  onSelect?: (item: MediaItem, index: number) => void;
  index?: number;
  isFocused: boolean;
  /** What is on now (and next) from the guide already loaded; plain values, see rowGuides. */
  guide?: RowGuide;
}

/**
 * A Live TV row: number, logo (else a monogram tile in the channel's own colour), the name
 * without its quality tags (shown as small badges), and, from the guide, what is on now with
 * how far through it is, and what is next on wide screens. Nothing here asks the server.
 *
 * Cheap to draw again: the name work is cached per channel (channelDisplay), the guide comes
 * in as plain values, and the progress bar fills itself on the GPU between the programme's
 * start and stop, so a row is only drawn again when its focus or programme changes.
 */
const TvChannelListCard: React.FC<TvChannelListCardProps> = React.memo(({ item, onClick, onSelect, index = 0, isFocused, guide }) => {
  const { raw, name, tags, mono, hue } = channelDisplay(item);
  const [logoFailed, setLogoFailed] = useState(false);
  const baseUrl = URL_PATHS.HOST === '/' ? '' : URL_PATHS.HOST;
  const logo = item.screenshot_uri
    ? item.screenshot_uri.startsWith('http')
      ? item.screenshot_uri
      : `${baseUrl}/api/images${item.screenshot_uri}`
    : null;
  const showLogo = !!logo && !logoFailed;

  return (
    <div
      className={`group my-0.5 flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 sm:gap-3 sm:px-3 sm:py-2 ${
        isFocused
          ? 'ui-selected z-10 scale-[1.01] border'
          : 'border border-transparent bg-transparent hover:scale-[1.01] hover:bg-interaction'
      }`}
      onClick={() => (onSelect ? onSelect(item, index) : onClick?.(item))}
      title={raw}
      data-focusable="true"
      tabIndex={-1}
    >
      <span className="w-8 shrink-0 text-left text-xs tabular-nums text-fg-subtle sm:w-10 sm:text-sm">{item.number || ''}</span>
      <div
        className={`flex h-8 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md sm:h-10 sm:w-14 ${showLogo ? 'bg-white/5' : ''}`}
        style={showLogo ? undefined : { background: `var(--ui-channel-monogram, hsl(${hue} 35% 24%))` }}
      >
        {showLogo ? (
          <img
            src={logo!}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-contain drop-shadow-xs"
            onError={() => setLogoFailed(true)}
          />
        ) : (
          <span className="text-xs font-bold tracking-wide text-white/85 sm:text-sm">{mono}</span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h3 className="truncate text-sm font-medium text-fg sm:text-base">{name}</h3>
          {tags.map((t) => (
            <span key={t} className="shrink-0 rounded border border-line px-1 text-3xs font-semibold leading-4 text-fg-muted">
              {t}
            </span>
          ))}
        </div>
        {guide && (
          <div className="mt-0.5 flex items-center gap-2">
            <p className="min-w-0 truncate text-xs text-fg-muted sm:text-sm">{guide.nowName}</p>
            <span className="h-0.5 w-12 shrink-0 overflow-hidden rounded-full bg-white/15 sm:w-16" aria-hidden>
              <GuideProgress start={guide.start} stop={guide.stop} />
            </span>
          </div>
        )}
      </div>
      {guide?.next && (
        <p className="hidden max-w-[35%] shrink-0 truncate text-right text-xs text-fg-subtle lg:block">{guide.next}</p>
      )}
    </div>
  );
});

/**
 * A programme's progress bar that moves by itself: one CSS animation from the programme's
 * start to its stop (scaleX, so the GPU does it), started part-way through with a negative
 * delay. Keyed on both: a new delay on a running animation would add to the time it has run.
 */
export function GuideProgress({ start, stop, className = 'bg-white/60' }: { start: number; stop: number; className?: string }) {
  const duration = Math.max(1, stop - start);
  const elapsed = Math.min(duration, Math.max(0, Date.now() - start));
  return (
    <span
      key={`${start}-${elapsed}`}
      className={`ui-guide-progress block h-full ${className}`}
      style={{ '--guide-dur': `${duration}ms`, animationDelay: `-${elapsed}ms` } as React.CSSProperties}
    />
  );
}

export default TvChannelListCard;
