import React, { useEffect, useState } from 'react';
import { ChevronRight } from '@/components/ui/icons';
import { getPeople, type PeopleKind, type PersonHit } from '@/api/endpoints/discover';
import { useOpenPerson } from '@/context/PersonPageContext';
import { isTvApp } from '@/utils/helpers';
import { CAST } from '@/copy';

const TV = isTvApp();
const SHOWN = 20;

// The row's people per kind, kept for the session: Home, Movies and Shows draw it at once when
// they open again, while the server's answer (one request, its first page) refreshes it.
const seen = new Map<PeopleKind, PersonHit[]>();

interface PeopleRowProps {
  /** Home: everyone; Movies: film people; Shows: TV people. */
  kind: PeopleKind;
  /** The row's title and its last card: everyone of this kind (PeopleView). */
  onSeeAll: () => void;
}

/**
 * People in the middle of Home, Movies and Shows: round photos, the profile's own first (the
 * people of what it watches now and watched lately, server: viewerCastBoost), then the most
 * popular. A face opens the person; the title or the last card opens everyone.
 */
const PeopleRow: React.FC<PeopleRowProps> = ({ kind, onSeeAll }) => {
  const openPerson = useOpenPerson();
  const [people, setPeople] = useState<PersonHit[]>(() => seen.get(kind) ?? []);

  useEffect(() => {
    let live = true;
    getPeople('all', 1, kind)
      .then((p) => {
        const list = (p?.data ?? []).slice(0, SHOWN);
        seen.set(kind, list);
        if (live) setPeople(list);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [kind]);

  if (people.length < 4) return null;

  const width = TV ? 'w-[110px]' : 'w-[24%] sm:w-[15%] md:w-[12%] lg:w-[10%] xl:w-[9%]';
  return (
    <div className={TV ? 'mb-6' : 'content-transition mb-6 px-2 sm:mb-8 sm:px-0'} data-tv-section="">
      <h2 className={TV ? 'mb-3 text-left text-[20px] font-semibold text-fg' : 'mb-2 text-left text-lg font-bold text-white sm:mb-4 sm:text-2xl'}>
        {TV ? (
          CAST.title
        ) : (
          <button
            type="button"
            onClick={onSeeAll}
            data-focusable="true"
            title="See everyone"
            className="group/title inline-flex items-center gap-1 text-left transition-opacity hover:opacity-80 focus:outline-hidden focus-visible:underline"
          >
            {CAST.title}
            <ChevronRight className="h-5 w-5 opacity-50 transition-transform group-hover/title:translate-x-0.5 sm:h-6 sm:w-6" strokeWidth={2.5} />
          </button>
        )}
      </h2>
      <div className={TV ? 'hide-scrollbar flex gap-4 overflow-x-auto overflow-y-hidden' : 'hide-scrollbar -m-2 flex gap-3 overflow-x-auto overflow-y-hidden p-2 pb-3 sm:gap-5'} data-tv-group="row">
        {people.map((p) => (
          <div key={p.id} className={`shrink-0 ${width}`}>
            <Face person={p} onOpen={() => openPerson?.(p.id)} />
          </div>
        ))}
        <div className={`shrink-0 ${width}`}>
          <button type="button" data-focusable="true" onClick={onSeeAll} className="group w-full text-center focus:outline-hidden">
            <span className="flex aspect-square w-full items-center justify-center rounded-full border border-line bg-white/5 text-fg-soft transition-colors group-hover:bg-white/10 group-focus:ring-2 group-focus:ring-white group-[.focused]:ring-2 group-[.focused]:ring-white">
              <ChevronRight className="h-7 w-7" />
            </span>
            <span className="mt-2 block truncate text-xs font-semibold text-fg-soft sm:text-sm">See all</span>
          </button>
        </div>
      </div>
    </div>
  );
};

/** A round photo with the name under it (initials when there is no photo). */
const Face: React.FC<{ person: PersonHit; onOpen: () => void }> = React.memo(({ person, onOpen }) => {
  const [failed, setFailed] = useState(false);
  return (
    <button type="button" data-focusable="true" onClick={onOpen} title={person.name} className="group w-full text-center focus:outline-hidden">
      <span className="block aspect-square w-full overflow-hidden rounded-full border border-line bg-panel-raised transition-transform duration-300 group-hover:scale-105 group-focus:ring-2 group-focus:ring-white group-[.focused]:scale-105 group-[.focused]:ring-2 group-[.focused]:ring-white">
        {person.photo && !failed ? (
          <img src={person.photo} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" onError={() => setFailed(true)} />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-xl font-bold text-white/30">
            {person.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
          </span>
        )}
      </span>
      <span className="mt-2 block truncate text-xs font-semibold text-fg sm:text-sm">{person.name}</span>
    </button>
  );
});

export default PeopleRow;
