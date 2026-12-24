import React, { useState } from 'react';
import { ChevronRight, Loader2 } from '@/components/ui/icons';
import { getOverview, type AdminOverview as Overview } from '@/api/endpoints/admin';
import { useVisiblePoll } from '@/hooks/useVisiblePoll';
import SetupGuide from '@/components/organisms/admin/SetupGuide';
import { formatDuration } from '@/hooks/useAdminStats';

/** Where a "Needs you" row leads: an Admin section and page. */
export type AdminTarget = { section: string; page: string };

const REFRESH_MS = 10_000;

const KIND_LABEL: Record<string, string> = { live: 'Live TV', movie: 'Movie', series: 'Series' };

function uptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  if (d > 0) return `${d}d ${h}h`;
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Notices about the provider, and those about stored data: what older servers say apart is the same matter then. */
const OF_PROVIDER = ['subscription', 'account', 'profile', 'provider'];
const OF_DATA: Record<string, string[]> = { backup: ['backup', 'database'], integrity: ['database'] };
/** The provider notes that say no more than a notice does (the server's providerNotes). */
const SAME_AS_NOTICE = /^(Nobody |Signing in to the provider |The playlist is tried again )/;

/**
 * Admin front page, calm by default: one health line, a "Needs you" list that only appears
 * when something needs the admin, who is watching now, and one line of today's numbers.
 * One request every 10 s while the page is visible (GET /api/admin/overview).
 */
const AdminOverview: React.FC<{ onOpen: (t: AdminTarget) => void }> = ({ onOpen }) => {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);

  useVisiblePoll(async (signal) => {
    try {
      setData(await getOverview(signal));
      setFailed(false);
    } catch {
      if (!signal.aborted) setFailed(true);
    }
  }, REFRESH_MS);

  if (!data) {
    return failed ? (
      <p className="py-16 text-center text-sm text-fg-subtle">Could not reach the server.</p>
    ) : (
      <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-fg-subtle" /></div>
    );
  }

  const n = data.needs;
  const notices = n.notices ?? [];
  const has = (ids: string[]) => notices.some((x) => ids.includes(x.id));
  const isProviderSaid = has(OF_PROVIDER);
  const providerNotes = (n.providerNotes ?? []).filter((text) => !(isProviderSaid && SAME_AS_NOTICE.test(text)));
  const failedJobs = n.failedJobs.filter((j) => !has(OF_DATA[j.name] ?? []));
  const needs: { text: string; toDo?: string; target: AdminTarget; urgent?: boolean }[] = notices.map((x) => ({
    text: `${x.what} (since ${new Date(x.since).toLocaleDateString()})`,
    toDo: x.toDo,
    target: OF_PROVIDER.includes(x.id) ? { section: 'iptv', page: 'provider' } : { section: 'server', page: 'settings' },
    urgent: true,
  }));
  if (n.iptvOffline && !isProviderSaid) needs.push({ text: 'IPTV provider is not answering', target: { section: 'iptv', page: 'provider' }, urgent: true });
  for (const text of providerNotes) needs.push({ text, target: { section: 'iptv', page: 'provider' }, urgent: true });
  if (n.pendingUsers) needs.push({ text: `${plural(n.pendingUsers, 'user')} waiting for approval`, target: { section: 'people', page: 'users' } });
  if (n.brokenStreams) needs.push({ text: `${plural(n.brokenStreams, 'broken stream')}`, target: { section: 'iptv', page: 'broken' } });
  if (n.securityAlerts) needs.push({ text: `${plural(n.securityAlerts, 'security alert')} today`, target: { section: 'server', page: 'security' }, urgent: true });
  for (const j of failedJobs) needs.push({ text: `${j.label} failed`, target: { section: 'server', page: 'settings' } });
  if (n.catalogDifferences) needs.push({ text: `${plural(n.catalogDifferences, 'answer')} from the in-memory catalog differed from the database (see the server log)`, target: { section: 'server', page: 'settings' }, urgent: false });
  if (n.dataIssues) needs.push({ text: `${plural(n.dataIssues, 'stored-data problem')} the nightly check could not repair`, target: { section: 'server', page: 'settings' }, urgent: true });
  if (n.missingLocal) needs.push({ text: `${plural(n.missingLocal, 'local title')} missing from the NAS`, target: { section: 'content', page: 'libraries' } });
  if (n.unmatchedLocal) needs.push({ text: `${plural(n.unmatchedLocal, 'local title')} not matched`, target: { section: 'content', page: 'libraries' } });

  const allGood = !notices.length && !n.iptvOffline && !n.providerNotes?.length && n.securityAlerts === 0 && n.failedJobs.length === 0 && !n.dataIssues && !n.catalogDifferences;
  const t = data.today;
  const today = [
    t.activeUsers ? plural(t.activeUsers, 'person', 'people') + ' active' : null,
    t.connectedDevices ? plural(t.connectedDevices, 'device') + ' connected' : null,
    t.outboundLastHour != null ? `${t.outboundLastHour.toLocaleString()} IPTV requests last hour` : `${t.portalRequests.toLocaleString()} IPTV requests`,
    t.portalErrors ? `${t.portalErrors.toLocaleString()} failed` : null,
  ].filter(Boolean);

  return (
    <div className="space-y-10">
      <SetupGuide onOpen={onOpen} />
      {/* Health: one line */}
      <section className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="flex items-center gap-2 font-semibold text-fg">
          <span className={`h-2.5 w-2.5 rounded-full ${allGood ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          {allGood ? 'All good' : 'Something needs a look'}
        </span>
        <span className="text-fg-muted">IPTV {data.health.iptv === 'online' ? 'online' : 'offline'}</span>
        <span className="text-fg-subtle">Up {uptime(data.health.uptimeSeconds)}</span>
        <span
          className="text-fg-subtle"
          title={data.health.memory
            ? `JS heap ${data.health.memory.heapUsedMb} of ${data.health.memory.heapTotalMb} MB · buffers ${data.health.memory.buffersMb} MB`
              + (data.health.catalog ? ` (catalog ${data.health.catalog.sizeMb} MB)` : '')
              + ` · other native ${data.health.memory.nativeMb} MB · resident ${data.health.memory.residentMb} MB (with program files)`
            : undefined}
        >
          {data.health.memoryMb} MB {data.health.memory ? 'in use' : 'memory'}
        </span>
        {data.runningJobs.length > 0 && <span className="text-fg-subtle">Working on: {data.runningJobs.join(', ')}</span>}
      </section>

      {/* Needs you: only when there is something */}
      {needs.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-fg-muted">Needs you</h2>
          <ul className="divide-y divide-white/5 overflow-hidden rounded-xl bg-white/[0.03]">
            {needs.map((x) => (
              <li key={x.text}>
                <button
                  type="button"
                  data-focusable="true"
                  onClick={() => onOpen(x.target)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-fg-soft transition-colors hover:bg-interaction focus:bg-interaction focus:outline-hidden"
                >
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${x.urgent ? 'bg-red-400' : 'bg-amber-400'}`} />
                  <span className="flex-1">
                    {x.text}
                    {x.toDo && <span className="mt-0.5 block text-xs text-fg-subtle">{x.toDo}</span>}
                  </span>
                  <ChevronRight size={16} className="text-fg-subtle" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Watching now */}
      <section>
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-fg-muted">Watching now</h2>
          <button type="button" data-focusable="true" onClick={() => onOpen({ section: 'iptv', page: 'activity' })} className="text-xs text-fg-subtle hover:text-fg-soft">
            Activity →
          </button>
        </div>
        {data.watching.length === 0 ? (
          <p className="text-sm text-fg-subtle">Nobody right now.</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {data.watching.map((w, i) => (
              <li key={`${w.user}-${w.title}-${i}`} className="flex items-center gap-4 py-2.5 text-sm">
                <span className="w-32 shrink-0 truncate font-medium text-fg-soft">{w.user ?? 'Unknown'}</span>
                <span className="min-w-0 flex-1 truncate text-fg-soft" title={w.category ?? undefined}>
                  {w.title ?? 'Something'}
                  {w.kind && <span className="ml-2 text-xs text-fg-subtle">{KIND_LABEL[w.kind] ?? w.kind}</span>}
                </span>
                <span className="shrink-0 tabular-nums text-fg-subtle">{formatDuration(Date.now() - w.startedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Today: one quiet line */}
      <section className="text-sm text-fg-subtle">
        <span className="mr-3 font-semibold text-fg-muted">Today</span>
        {today.join('  ·  ')}
      </section>
    </div>
  );
};

export default AdminOverview;
