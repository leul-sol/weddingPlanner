'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CHECKIN_LIMITS, formatEventRange } from '@wedlink/shared';
import {
  api,
  ApiError,
  type CheckinReport,
  type CheckinResult,
  type CheckinSearchRow,
  type CheckinStatus,
  type WeddingEvent,
} from '@/lib/api';
import { Scanner } from './Scanner';
import { ResultCard, type AdmitInput } from './ResultCard';

type Target = { code: string } | { invitationId: string };

interface HistoryItem {
  key: string;
  at: Date;
  name: string;
  outcome: CheckinResult['outcome'];
  admitted: number;
}

/** A fresh id per admit action, so a retried request is not counted twice. */
function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function buzz(ok: boolean) {
  navigator.vibrate?.(ok ? 80 : [200, 100, 200]);
}

/** Pick the event happening now or next; else the first one. */
function defaultEvent(events: WeddingEvent[]): string {
  const now = Date.now();
  const current = events.find((e) => {
    const end = e.endsAt ? Date.parse(e.endsAt) : Date.parse(e.startsAt) + 6 * 3600_000;
    return end > now;
  });
  return (current ?? events[0])?.id ?? '';
}

/**
 * Entrance check-in for one event: scan or search, check the result, admit.
 * The server decides everything (allowance, status, event access) inside a
 * lock, so several phones can scan the same invitation at once.
 */
export function CheckinStation({
  weddingId,
  events,
  timeZone,
  canViewReport,
}: {
  weddingId: string;
  events: WeddingEvent[];
  timeZone: string;
  canViewReport: boolean;
}) {
  const storageKey = `wedlink.checkin.event.${weddingId}`;
  const [eventId, setEventId] = useState('');
  const [mode, setMode] = useState<'scan' | 'search'>('scan');
  const [result, setResult] = useState<CheckinResult | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const requestId = useRef(newRequestId());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<CheckinStatus | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [reportVersion, setReportVersion] = useState(0);

  useEffect(() => {
    const saved = localStorage.getItem(storageKey);
    setEventId(saved && events.some((e) => e.id === saved) ? saved : defaultEvent(events));
  }, [events, storageKey]);

  const base = `/weddings/${weddingId}/events/${eventId}/checkin`;

  const loadStatus = useCallback(async () => {
    if (!eventId) return;
    try {
      setStatus(await api.get<CheckinStatus>(`/weddings/${weddingId}/events/${eventId}/checkin/status`));
    } catch {
      /* figures are informational; the next poll retries */
    }
  }, [weddingId, eventId]);

  useEffect(() => {
    void loadStatus();
    const t = setInterval(() => void loadStatus(), 15_000);
    return () => clearInterval(t);
  }, [loadStatus]);

  function chooseEvent(id: string) {
    setEventId(id);
    localStorage.setItem(storageKey, id);
    reset();
  }

  function reset() {
    setResult(null);
    setTarget(null);
    setError(null);
    requestId.current = newRequestId();
  }

  function remember(r: CheckinResult, admitted: number) {
    setHistory((h) =>
      [
        {
          key: `${Date.now()}-${Math.random()}`,
          at: new Date(),
          name: r.invitation?.displayName ?? '—',
          outcome: r.outcome,
          admitted,
        },
        ...h,
      ].slice(0, 15),
    );
  }

  async function check(t: Target) {
    if (!eventId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<CheckinResult>(`${base}/verify`, t);
      requestId.current = newRequestId();
      setTarget(t);
      setResult(r);
      buzz(r.outcome === 'VALID');
      if (r.outcome !== 'VALID') remember(r, 0);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No connection. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function admit(input: AdmitInput) {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<CheckinResult>(`${base}/admit`, {
        ...target,
        count: input.count,
        ...(input.names.length ? { names: input.names } : {}),
        ...(input.mainGuestPresent ? { mainGuestPresent: true } : {}),
        requestId: requestId.current,
      });
      setResult(r);
      buzz(r.outcome === 'ADMITTED');
      remember(r, r.admittedNow);
      setStatus((s) => (s ? { ...s, admitted: r.eventTotals.admitted } : s));
      setReportVersion((v) => v + 1);
      void loadStatus();
    } catch (err) {
      // Keep the same requestId: pressing Admit again is safe even if the
      // first request reached the server before the connection dropped.
      setError(err instanceof ApiError ? err.message : 'No connection. Press Admit again to retry.');
    } finally {
      setBusy(false);
    }
  }

  if (events.length === 0) {
    return (
      <div className="card text-center text-ink/60">
        This wedding has no events yet. An organizer must add one before check-in can start.
      </div>
    );
  }

  const event = events.find((e) => e.id === eventId);

  return (
    <div className="space-y-6">
      <div className="card flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          <label className="label" htmlFor="checkin-event">
            Checking in for
          </label>
          <select
            id="checkin-event"
            className="input"
            value={eventId}
            onChange={(e) => chooseEvent(e.target.value)}
          >
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} · {formatEventRange(e.startsAt, null, timeZone)}
              </option>
            ))}
          </select>
          {event && !event.openToAllGuests && (
            <p className="mt-1 text-xs text-ink/50">Only invitations linked to this event are admitted.</p>
          )}
        </div>
        {status && status.event.id === eventId && (
          <div className="flex gap-6 text-center">
            <Figure label="Checked in" value={status.admitted} strong />
            <Figure label="Expected seats" value={status.seats} />
            <Figure label="RSVP confirmed" value={status.rsvpConfirmed} />
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <div className="mb-4 flex gap-2" role="tablist">
            <button
              role="tab"
              aria-selected={mode === 'scan'}
              className={mode === 'scan' ? 'btn-gold' : 'btn-outline'}
              onClick={() => setMode('scan')}
            >
              Scan QR
            </button>
            <button
              role="tab"
              aria-selected={mode === 'search'}
              className={mode === 'search' ? 'btn-gold' : 'btn-outline'}
              onClick={() => setMode('search')}
            >
              Search by name
            </button>
          </div>
          {mode === 'scan' ? (
            <Scanner paused={!!result || busy} onCode={(code) => void check({ code })} />
          ) : (
            <Search base={base} disabled={!!result || busy} onPick={(id) => void check({ invitationId: id })} />
          )}
        </div>

        <div className="space-y-4">
          {result ? (
            <ResultCard
              key={`${requestId.current}-${result.outcome}`}
              result={result}
              timeZone={timeZone}
              busy={busy}
              error={error}
              onAdmit={(i) => void admit(i)}
              onNext={reset}
            />
          ) : (
            <div className="card text-center text-ink/50">
              {busy ? 'Checking…' : 'Scan an invitation or search for a guest.'}
              {error && (
                <p className="mt-2 text-sm text-red-700" role="alert">
                  {error}
                </p>
              )}
            </div>
          )}

          {history.length > 0 && (
            <div className="card">
              <h3 className="font-medium text-ink">This device</h3>
              <ul className="mt-2 divide-y divide-champagne/30 text-sm">
                {history.map((h) => (
                  <li key={h.key} className="flex justify-between gap-2 py-1">
                    <span className="truncate">{h.name}</span>
                    <span className={h.admitted ? 'text-green-700' : 'text-ink/60'}>
                      {h.admitted ? `+${h.admitted} in` : h.outcome.replace(/^REJECTED_/, '').replace(/_/g, ' ').toLowerCase()}
                      <span className="ml-2 text-ink/40">
                        {h.at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {canViewReport && eventId && (
        <AttendanceLog base={base} timeZone={timeZone} version={reportVersion} />
      )}
    </div>
  );
}

function Figure({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div>
      <div className={`text-2xl font-semibold ${strong ? 'text-gold-dark' : 'text-ink/70'}`}>{value}</div>
      <div className="text-xs text-ink/50">{label}</div>
    </div>
  );
}

/** Manual fallback: find an invitation of this wedding by name or phone. */
function Search({
  base,
  disabled,
  onPick,
}: {
  base: string;
  disabled: boolean;
  onPick: (invitationId: string) => void;
}) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<CheckinSearchRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const query = q.trim();
    if (query.length < CHECKIN_LIMITS.searchMin) {
      setRows(null);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await api.get<{ data: CheckinSearchRow[] }>(`${base}/search?q=${encodeURIComponent(query)}`);
        if (live) {
          setRows(r.data);
          setError(null);
        }
      } catch (err) {
        if (live) setError(err instanceof ApiError ? err.message : 'Search failed.');
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, base]);

  return (
    <div>
      <input
        className="input"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Guest name, listed attendee or phone"
        aria-label="Search guests"
        autoFocus
      />
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      {rows && rows.length === 0 && <p className="mt-3 text-sm text-ink/60">No invitation matches.</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 divide-y divide-champagne/30 rounded-lg border border-champagne/50 bg-white">
          {rows.map((r) => (
            <li key={r.id}>
              <button
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-ivory disabled:opacity-50"
                disabled={disabled}
                onClick={() => onPick(r.id)}
              >
                <span className="min-w-0">
                  <span className="block font-medium text-ink">{r.displayName}</span>
                  <span className="block truncate text-xs text-ink/50">
                    {[r.guestName !== r.displayName ? r.guestName : null, r.category, r.attendeeNames.join(', ') || null]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="shrink-0 text-right text-xs">
                  {r.status !== 'PUBLISHED' ? (
                    <span className="text-red-700">{r.status === 'REVOKED' ? 'Revoked' : 'Not published'}</span>
                  ) : !r.invitedToEvent ? (
                    <span className="text-red-700">Not invited here</span>
                  ) : (
                    <span className={r.admitted >= r.maxAttendees ? 'text-amber-700' : 'text-ink/70'}>
                      {r.admitted} / {r.maxAttendees} in
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Attendance trail for organizers (REPORTS_VIEW). */
function AttendanceLog({ base, timeZone, version }: { base: string; timeZone: string; version: number }) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<CheckinReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    api
      .get<CheckinReport>(`${base}/report`)
      .then((r) => live && (setReport(r), setError(null)))
      .catch((err) => live && setError(err instanceof ApiError ? err.message : 'Could not load the log.'));
    return () => {
      live = false;
    };
  }, [open, base, version]);

  return (
    <section className="card">
      <button className="flex w-full items-center justify-between" onClick={() => setOpen(!open)}>
        <h3 className="font-serif text-lg font-semibold text-ink">Attendance log</h3>
        <span className="text-gold-dark">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      {open && report && (
        <div className="mt-3">
          <p className="text-sm text-ink/60">
            {report.admitted} people on {report.invitationsCheckedIn} of {report.invitations} invitations ·{' '}
            {Object.values(report.rejections).reduce<number>((s, n) => s + (n ?? 0), 0)} refused attempts
          </p>
          <div className="mt-3 max-h-96 overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-ink/50">
                <tr>
                  <th className="py-1 pr-2 font-medium">Time</th>
                  <th className="py-1 pr-2 font-medium">Invitation</th>
                  <th className="py-1 pr-2 font-medium">Result</th>
                  <th className="py-1 font-medium">Staff</th>
                </tr>
              </thead>
              <tbody>
                {report.records.map((r) => (
                  <tr key={r.id} className="border-t border-champagne/30">
                    <td className="py-1 pr-2 text-ink/60">
                      {new Date(r.at).toLocaleTimeString(undefined, { timeZone, hour: 'numeric', minute: '2-digit' })}
                    </td>
                    <td className="py-1 pr-2">
                      {r.displayName}
                      {r.name && <span className="text-ink/50"> · {r.name}{r.doorAddition ? ' (door)' : ''}</span>}
                    </td>
                    <td className={`py-1 pr-2 ${r.result === 'ADMITTED' ? 'text-green-700' : 'text-red-700'}`}>
                      {r.outcome.replace(/^REJECTED_/, '').replace(/_/g, ' ').toLowerCase()}
                    </td>
                    <td className="py-1 text-ink/60">{r.staffName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {report.limited && <p className="mt-2 text-xs text-ink/50">Showing the latest {report.records.length}.</p>}
          </div>
        </div>
      )}
    </section>
  );
}
