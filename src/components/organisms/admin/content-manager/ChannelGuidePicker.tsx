import React, { useEffect, useRef, useState } from 'react';
import { findGuideChannels, getChannelGuide } from '@/api/endpoints/admin';
import type {
  ChannelGuide,
  GuideChannel,
  GuideChoice,
  GuideProgramme,
} from '@/api/types/admin';
import Chip from '@/components/ui/Chip';

const SEARCH_AFTER_MS = 300;

const clock = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

/** "On now: The news, until 21:00 · Next: A film": whether the guide fits what the channel shows. */
function onNow(programmes: GuideProgramme[]): string {
  const [first, second] = programmes;
  if (!first) return 'Nothing in this guide for the next day';
  const name = first.name || 'a programme without a name';
  if (first.start * 1000 > Date.now())
    return `Nothing on now · Next: ${name}, ${clock(first.start)}`;
  return `On now: ${name}, until ${clock(first.stop)}${second ? ` · Next: ${second.name || 'no name'}` : ''}`;
}

interface ChannelGuidePickerProps {
  channelId: string;
  /** What is picked here and not saved yet; null: nothing. "channel" without one cannot be saved. */
  draft: GuideChoice | null;
  setDraft: (choice: GuideChoice | null) => void;
}

/**
 * Which TV guide a channel shows, where the provider's own is wrong: its own, that of another channel, or none.
 * Saved with the rest of the row. Shows nothing on a server that does not know it.
 */
const ChannelGuidePicker: React.FC<ChannelGuidePickerProps> = ({
  channelId,
  draft,
  setDraft,
}) => {
  const [now, setNow] = useState<ChannelGuide | null>(null);
  const [failed, setFailed] = useState(false);
  const [other, setOther] = useState<GuideChannel | null>(null);
  const [otherShows, setOtherShows] = useState<GuideProgramme[] | null>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{
    items: GuideChannel[];
    more: boolean;
  } | null>(null);
  const searchRequest = useRef(0);

  useEffect(() => {
    let isGone = false;
    getChannelGuide(channelId)
      .then((guide) => {
        if (isGone || !guide || !Array.isArray(guide.programmes)) return;
        setNow(guide);
        if (guide.guide === 'channel' && guide.channel) setOther(guide.channel);
      })
      .catch((err: { response?: { status: number } }) => {
        if (!isGone && err.response?.status !== 404) setFailed(true);
      });
    return () => {
      isGone = true;
    };
  }, [channelId]);

  // What is on in the other channel's guide, before it is saved.
  const otherId = other?.id;
  useEffect(() => {
    setOtherShows(null);
    if (!otherId) return;
    let isGone = false;
    getChannelGuide(otherId)
      .then((guide) => {
        if (!isGone) setOtherShows(guide.programmes);
      })
      .catch(() => {
        if (!isGone) setOtherShows([]);
      });
    return () => {
      isGone = true;
    };
  }, [otherId]);

  useEffect(() => {
    const request = ++searchRequest.current;
    const words = search.trim();
    if (!words) {
      setFound(null);
      return;
    }
    const timer = setTimeout(() => {
      findGuideChannels(words)
        .then((list) => {
          if (request === searchRequest.current) setFound(list);
        })
        .catch(() => {
          if (request === searchRequest.current)
            setFound({ items: [], more: false });
        });
    }, SEARCH_AFTER_MS);
    return () => clearTimeout(timer);
  }, [search]);

  if (failed)
    return (
      <p className="text-fg-subtle w-full text-xs">
        The TV guide of this channel could not be loaded.
      </p>
    );
  if (!now) return null;

  const saved = now.guide === 'gone' ? 'channel' : now.guide;
  const picked = draft?.guide ?? saved;
  const pick = (guide: GuideChoice['guide']) => {
    if (guide === 'channel') setDraft({ guide, channel: other?.id });
    else setDraft(guide === saved ? null : { guide });
  };
  const pickChannel = (channel: GuideChannel) => {
    setOther(channel);
    setSearch('');
    setDraft({ guide: 'channel', channel: channel.id });
  };

  return (
    <div className="w-full space-y-2" role="group" aria-label="TV guide">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-fg-muted text-xs font-bold">TV guide</span>
        <Chip selected={picked === 'own'} onClick={() => pick('own')}>
          Its own
        </Chip>
        <Chip selected={picked === 'channel'} onClick={() => pick('channel')}>
          Another channel's
        </Chip>
        <Chip selected={picked === 'none'} onClick={() => pick('none')}>
          None
        </Chip>
      </div>

      {picked === 'own' && (
        <p className="text-fg-muted text-xs">
          {onNow(now.programmes)}
          {saved !== 'own' &&
            '. While it is not shown it is not fetched: if it has run out, it comes soon after you save.'}
        </p>
      )}
      {picked === 'none' && (
        <p className="text-fg-muted text-xs">
          The channel shows no programmes, and Sports finds no games on it.
        </p>
      )}

      {picked === 'channel' && (
        <div className="space-y-2">
          {now.guide === 'gone' && !other && (
            <p className="text-xs text-yellow-500">
              The channel chosen before ({now.channel?.id}) is not in the
              provider's list any more, so this one shows no guide. Choose
              another.
            </p>
          )}
          {other && (
            <p className="text-fg-muted text-xs break-words">
              <span className="text-fg-soft font-bold">
                {other.name || other.id}
              </span>
              {' · '}
              {otherShows ? onNow(otherShows) : 'Looking what is on…'}
            </p>
          )}
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            maxLength={200}
            placeholder="Search a channel by name"
            aria-label="Search a channel by name"
            data-focusable="true"
            className="border-line bg-page text-fg focus:border-focus w-full rounded-lg border px-2 py-1.5 text-xs outline-hidden"
          />
          {found && (
            <div className="custom-scrollbar border-line max-h-60 overflow-y-auto rounded-lg border">
              {found.items
                .filter((c) => c.id !== channelId)
                .map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    data-focusable="true"
                    onClick={() => pickChannel(c)}
                    className="text-fg-soft hover:bg-panel-hover flex w-full items-center justify-between px-2 py-2 text-left text-xs"
                  >
                    <span className="min-w-0 truncate">{c.name || c.id}</span>
                    {c.group && (
                      <span className="text-2xs text-fg-subtle ml-2 max-w-[40%] shrink-0 truncate">
                        {c.group}
                      </span>
                    )}
                  </button>
                ))}
              {!found.items.some((c) => c.id !== channelId) && (
                <p className="text-fg-subtle px-2 py-2 text-xs">
                  No other channel has this name
                </p>
              )}
              {found.more && (
                <p className="text-2xs text-fg-subtle px-2 py-2">
                  There are more. Type more of the name.
                </p>
              )}
            </div>
          )}
          <p className="text-2xs text-fg-subtle">
            It shows the guide the provider gives that channel, also when
            another is chosen for that one.
          </p>
        </div>
      )}
    </div>
  );
};

export default ChannelGuidePicker;
