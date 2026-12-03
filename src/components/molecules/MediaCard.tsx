import { useTitleMenu } from '@/context/TitleMenuContext';
import { useLongPress } from '@/hooks/useLongPress';
import { useIptvOffline } from '@/utils/iptvHealth';
import React, { useState, useEffect } from 'react';
import { URL_PATHS } from '@/api/config';
import type { MediaItem } from '@/types';
import ChannelBadge from '@/components/atoms/ChannelBadge';
import { cardPoster } from '@/utils/imageSize';
import { ratingLabel } from '@/utils/titleFormat';
import { isTvApp } from '@/utils/helpers';
import { useTvFocusedItem } from '@/tv/TvHeroContext';
import { PARTS_ARE_CLASSIC, usePart } from '@/themes/registry';

const TV = isTvApp();

export interface MediaCardProps {
  item: MediaItem;
  onClick: (item: MediaItem) => void;
  progressPercent?: number;
  isCompleted?: boolean;
  categoryLabel?: string;
  highlightTerm?: string;
  // True while THIS specific card's click is being resolved (e.g. Discover's
  // handleDiscoverItemClick awaiting a variants check + getMedia/getSeries
  // before it can open anything). Without this, a slow resolve reads as a
  // dead click — no visual difference between "nothing happened" and "still
  // working on it" — which is exactly what made Discover clicks look broken.
  isLoading?: boolean;
  // Rows on a phone: the poster alone (its art carries the title), smaller corners.
  posterOnlyOnPhone?: boolean;
}

// Splits `text` around the first case-insensitive match of `term` so the
// caller can render the matched slice distinctly (search result highlight).
function splitOnMatch(text: string, term: string): [string, string, string] | null {
  if (!term) return null;
  const index = text.toLowerCase().indexOf(term.toLowerCase());
  if (index === -1) return null;
  return [text.slice(0, index), text.slice(index, index + term.length), text.slice(index + term.length)];
}

const ClassicMediaCard: React.FC<MediaCardProps> = React.memo(({
  item,
  onClick,
  progressPercent,
  isCompleted = false,
  categoryLabel,
  highlightTerm,
  isLoading = false,
  posterOnlyOnPhone = false,
}) => {
  const [imageError, setImageError] = useState(false);
  // The title menu: hold (touch), right-click or the ⋯ button (mouse).
  const openMenu = useTitleMenu();
  const hold = useLongPress(openMenu ? () => openMenu(item) : undefined);

  const displayTitle = item.title || item.name;
  const baseUrl = URL_PATHS.HOST === '/' ? '' : URL_PATHS.HOST;
  const initials = displayTitle
    ? displayTitle.substring(0, 2).toUpperCase()
    : '??';
  const imageUrl = item.screenshot_uri
    ? item.screenshot_uri.startsWith('http')
      ? item.screenshot_uri
      : `${baseUrl}/api/images${item.screenshot_uri}`
    : null;

  useEffect(() => {
    setImageError(false);
  }, [item.screenshot_uri]);

  const displayProgress = progressPercent ?? item.progressPercent;
  const rating = ratingLabel(item.rating_best);
  const highlighted = highlightTerm && displayTitle ? splitOnMatch(displayTitle, highlightTerm) : null;

  // No custom IntersectionObserver gate here — it used to hold `isVisible`
  // false until the observer fired (at least one frame, plus the 100px
  // rootMargin threshold) before even attempting to render the <img>, which
  // meant an already-cached poster still had to wait through that JS-side
  // delay before it could paint, even though the bytes were instantly
  // available. loading="lazy" on the <img> tag below lets the browser make
  // that deferral decision itself — its native heuristics don't add that
  // extra round-trip, so a cached image just paints as soon as it's in the
  // DOM.

  const iptvOffline = useIptvOffline();
  const reportFocus = useTvFocusedItem();
  if (TV) {
    // The TV apps' poster (design-system.md, Cards): the art, the rating top right, the title
    // under it in caption size; the remote's ring and 6 % growth on the poster (tv/tv.css).
    return (
      <div className={iptvOffline && String(item.is_local) !== '1' && item.category_id !== 'local' ? 'opacity-35' : ''}>
        <div
          className="tv-card relative aspect-2/3 w-full overflow-hidden rounded-lg bg-surface-8"
          onClick={() => { if (!isLoading) onClick(item); }}
          onFocus={reportFocus ? () => reportFocus(item) : undefined}
          {...hold}
          data-focusable="true"
          tabIndex={-1}
        >
          {imageUrl && !imageError ? (
            <img {...cardPoster(imageUrl)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" onError={() => setImageError(true)} />
          ) : (
            <div className="flex h-full w-full items-center justify-center">
              <span className="select-none text-4xl font-bold text-white/30">{displayTitle?.charAt(0).toUpperCase() || '?'}</span>
            </div>
          )}
          {isLoading && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/70">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            </div>
          )}
          {String(item.is_local) === '1' ? (
            <span className="absolute right-1.5 top-1.5 rounded-md bg-accent/90 px-1.5 py-0.5 text-2xs font-bold text-white">
              {item.quality?.includes('4K') ? 'Local · 4K' : 'Local'}
            </span>
          ) : rating && !isCompleted ? (
            <span className="absolute right-1.5 top-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[12px] font-semibold text-white">
              <span className="text-amber-400">★</span> {rating}
            </span>
          ) : null}
          {isCompleted && <span className="absolute right-2 top-2 h-3 w-3 rounded-full bg-green-500" />}
          {displayProgress !== undefined && displayProgress > 0 && (
            <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/25">
              <div className="h-full bg-accent" style={{ width: `${Math.min(100, displayProgress)}%` }} />
            </div>
          )}
        </div>
        <p className="tv-card-caption mt-2 truncate text-[13px] font-medium text-fg-muted">{displayTitle}</p>
        {categoryLabel && <p className="truncate text-[12px] text-fg-subtle">{categoryLabel}</p>}
      </div>
    );
  }
  return (
    <div
      // IPTV offline (utils/iptvHealth.ts): IPTV cards dim, local-library titles stay bright.
      className={`group relative transform cursor-pointer overflow-hidden ${posterOnlyOnPhone ? 'rounded-md sm:rounded-xl' : 'rounded-xl'} border border-white/10 bg-black/65 transition-all duration-300 hover:scale-[1.03] hover:border-portalcast-light/50 hover:bg-black/75 hover:shadow-2xl hover:shadow-black/40 ${iptvOffline && String(item.is_local) !== '1' && item.category_id !== 'local' ? 'opacity-35' : ''}`}
      onClick={() => {
        if (isLoading) return; // avoid re-triggering the resolve while one is already in flight for this card
        onClick(item);
      }}
      {...hold}
      title={displayTitle}
      data-focusable="true"
      tabIndex={-1}
    >
      {openMenu && (
        <button
          type="button"
          aria-label="More"
          title="More: My List, Mark as watched, Not interested"
          onClick={(e) => { e.stopPropagation(); openMenu(item); }}
          className="absolute bottom-2 right-2 z-20 hidden h-8 w-8 items-center justify-center rounded-full bg-black/70 text-lg font-bold leading-none text-white hover:bg-action-hover hover:text-on-action sm:group-hover:flex"
        >
          ⋯
        </button>
      )}
      {isLoading && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/75">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/30 border-t-white" />
        </div>
      )}
      {isCompleted && (
        <div className="absolute right-2 top-2 z-10 h-3 w-3 rounded-full bg-green-500"></div>
      )}

      <div className="relative z-1 flex aspect-2/3 w-full items-center justify-center overflow-hidden bg-black/20">
        {imageUrl && !imageError ? (
          <img
            // w342 at 1x, w500 at 2x (utils/imageSize.ts): about half the bytes of w500 everywhere.
            {...cardPoster(imageUrl)}
            alt={displayTitle}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
            onError={() => setImageError(true)}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-linear-to-br from-white/10 to-transparent">
            <span className="select-none text-2xl font-bold text-white/30 md:text-4xl">
              {initials}
            </span>
          </div>
        )}
        {item.network && (
          <ChannelBadge channel={item.network} logo={item.network_logo} className="absolute left-2 top-2 z-10" />
        )}
        {String(item.is_local) === '1' ? (
          <span
            className="absolute right-2 top-2 z-10 rounded-md bg-accent/90 px-1.5 py-0.5 text-3xs font-bold text-white shadow"
            title="On your NAS: plays without the IPTV portal"
          >
            {item.quality?.includes('4K') ? 'Local · 4K' : 'Local'}
          </span>
        ) : rating && !isCompleted ? (
          // The title's one rating (design-system.md, Cards): "★ 8.4", top right.
          <span
            className="absolute right-2 top-2 z-10 rounded-full bg-black/60 px-2 py-0.5 text-2xs font-semibold text-white backdrop-blur-sm"
            title={item.rating_source ? `${item.rating_source} rating` : 'Rating'}
          >
            <span className="text-amber-400">★</span> {rating}
          </span>
        ) : null}
        {displayProgress !== undefined && displayProgress > 0 && (
          <div className="absolute bottom-0 left-0 h-1 w-full bg-divider/80">
            <div
              className="h-full bg-linear-to-r from-portalcast-light to-portalcast-dark transition-all duration-300"
              style={{ width: `${Math.min(100, displayProgress)}%` }}
            />
          </div>
        )}
      </div>
      <div className={`relative z-1 flex-col items-center justify-center gap-0.5 p-3 md:p-4 ${posterOnlyOnPhone && imageUrl && !imageError ? 'hidden sm:flex' : 'flex'}`}>
        <h3 className="w-full truncate text-center text-sm font-bold text-white transition-colors duration-300 group-hover:text-portalcast-light md:text-base">
          {highlighted ? (
            <>
              {highlighted[0]}
              <mark className="rounded-sm bg-accent/40 text-white">{highlighted[1]}</mark>
              {highlighted[2]}
            </>
          ) : (
            displayTitle
          )}
        </h3>
        {categoryLabel && (
          <span className="w-full truncate text-center text-xs text-fg-subtle">
            {categoryLabel}
          </span>
        )}
      </div>
    </div>
  );
});

// The current theme's card (src/themes/registry.ts); Classic's, which also draws the TV apps' poster.
const ThemedMediaCard: React.FC<MediaCardProps> = React.memo((props) => {
  const Card = usePart('Card', ClassicMediaCard);
  return <Card {...props} />;
});

// The TV apps always draw Classic's card: no extra layer per poster there.
const MediaCard: React.FC<MediaCardProps> = PARTS_ARE_CLASSIC ? ClassicMediaCard : ThemedMediaCard;

export default MediaCard;
