import React, { useEffect, useRef } from 'react';
import { ChevronLeft } from '@/components/ui/icons';
import MediaCard from '@/components/molecules/MediaCard';
import type { MediaItem } from '@/types';

interface RowGridProps {
  title: string;
  items: MediaItem[];
  onClick: (item: MediaItem) => void;
  loadingItemId?: string | null;
  /** A row that pages (What's New): the next page loads as the end comes into view. */
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onClose: () => void;
}

/**
 * A row's "See all": its titles as a grid (the same columns as the filtered grid), a back
 * button with the row's name, more pages as the end scrolls into view. Back closes it
 * (DiscoverView, useBackLayer).
 */
const RowGrid: React.FC<RowGridProps> = ({ title, items, onClick, loadingItemId, hasMore, loadingMore, onLoadMore, onClose }) => {
  const end = useRef<HTMLDivElement>(null);
  const more = useRef(onLoadMore);
  more.current = onLoadMore;
  const backRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    backRef.current?.focus({ preventScroll: true });
    document.getElementById('app-content-scroll')?.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const el = end.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && !loadingMore) more.current?.();
    }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loadingMore, items.length]);

  return (
    <div className="row-content-fade-in pb-24">
      <button
        ref={backRef}
        type="button"
        onClick={onClose}
        data-focusable="true"
        className="mb-4 inline-flex items-center gap-1 rounded-full py-1 pr-3 text-left text-lg font-bold text-white transition-opacity hover:opacity-80 sm:text-2xl"
      >
        <ChevronLeft className="h-6 w-6 shrink-0" strokeWidth={2.5} />
        {title}
      </button>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-4 md:grid-cols-5 md:gap-6 lg:grid-cols-6 xl:grid-cols-7" data-tv-group="grid">
        {items.map((item, i) => (
          <MediaCard key={`${item.id}-${i}`} item={item} onClick={onClick} isLoading={loadingItemId === item.id} />
        ))}
      </div>
      <div ref={end} />
      {loadingMore && (
        <div className="flex w-full justify-center py-8">
          <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-t-2 border-accent" />
        </div>
      )}
    </div>
  );
};

export default RowGrid;
