'use client';

import { useMemo, useRef, useState } from 'react';
import { GUEST_IMPORT_FIELD_LABELS, GUEST_IMPORT_FIELDS, GUEST_IMPORT_LIMITS } from '@wedlink/shared';
import {
  api,
  ApiError,
  uploadFile,
  type ImportField,
  type ImportParse,
  type ImportPreview,
  type ImportResult,
  type ImportRowResult,
} from '@/lib/api';
import { Modal } from '@/components/Modal';

type Step = 'upload' | 'map' | 'review' | 'done';
type Filter = 'all' | 'valid' | 'invalid' | 'duplicate' | 'excluded';
const PAGE = 50;

/**
 * Guest import (spec §6.3): upload → map columns → review (fix or leave out
 * rows) → confirm → summary. The destination is always the current wedding;
 * the API takes it from the URL and re-checks every row before creating.
 */
export function ImportWizard({
  weddingId,
  weddingName,
  onClose,
}: {
  weddingId: string;
  weddingName: string;
  onClose: () => void;
}) {
  const base = `/weddings/${weddingId}/guests/import`;
  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ImportParse | null>(null);
  const [mapping, setMapping] = useState<(ImportField | null)[]>([]);
  const [columns, setColumns] = useState<ImportField[]>([]);
  const [cells, setCells] = useState<string[][]>([]);
  const [exclude, setExclude] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<{ index: number; values: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checkSeq = useRef(0);

  async function parse() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const p = await uploadFile<ImportParse>(`${base}/parse`, file);
      if (p.rows.length === 0) throw new ApiError(400, 'The file has no guest rows under the header row.');
      setParsed(p);
      setMapping(p.suggestedMapping);
      setStep('map');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not read the file.');
    } finally {
      setBusy(false);
    }
  }

  const mappingError = useMemo(() => {
    const used = mapping.filter(Boolean) as ImportField[];
    if (used.includes('fullName') && (used.includes('firstName') || used.includes('lastName'))) {
      return 'Map either “Full name” or “First name”/“Last name”, not both.';
    }
    if (!used.includes('fullName') && !used.includes('firstName')) {
      return 'Map one column to “First name” or “Full name”.';
    }
    return null;
  }, [mapping]);

  async function check(nextCells: string[][], nextExclude: Set<number>, nextColumns = columns) {
    if (!parsed) return;
    const seq = ++checkSeq.current;
    setBusy(true);
    setError(null);
    try {
      const p = await api.post<ImportPreview>(`${base}/preview`, {
        columns: nextColumns,
        rows: nextCells,
        lines: parsed.lines,
        exclude: [...nextExclude],
      });
      if (seq === checkSeq.current) setPreview(p);
    } catch (err) {
      if (seq === checkSeq.current) setError(err instanceof ApiError ? err.message : 'Could not check the rows.');
    } finally {
      if (seq === checkSeq.current) setBusy(false);
    }
  }

  async function toReview() {
    if (!parsed || mappingError) return;
    const idx = mapping.flatMap((f, i) => (f ? [i] : []));
    const cols = idx.map((i) => mapping[i]!) as ImportField[];
    const rows = parsed.rows.map((r) => idx.map((i) => r[i] ?? ''));
    setColumns(cols);
    setCells(rows);
    setExclude(new Set());
    setFilter('all');
    setPage(0);
    setStep('review');
    await check(rows, new Set(), cols);
  }

  function toggleExclude(i: number) {
    const next = new Set(exclude);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    setExclude(next);
    void check(cells, next);
  }

  function excludeAllProblems() {
    if (!preview) return;
    const next = new Set(exclude);
    for (const r of preview.rows) if (r.status !== 'valid') next.add(r.index);
    setExclude(next);
    void check(cells, next);
  }

  function saveEdit() {
    if (!editing) return;
    const next = cells.map((r, i) => (i === editing.index ? editing.values : r));
    setCells(next);
    setEditing(null);
    void check(next, exclude);
  }

  async function confirm() {
    if (!parsed) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<ImportResult>(base, {
        columns,
        rows: cells,
        lines: parsed.lines,
        exclude: [...exclude],
        fileName: parsed.fileName,
      });
      setResult(r);
      setStep('done');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The import failed. Nothing was created.');
    } finally {
      setBusy(false);
    }
  }

  const shown = useMemo(() => {
    const rows = preview?.rows ?? [];
    return rows.filter((r) =>
      filter === 'all' ? true : filter === 'excluded' ? r.excluded : !r.excluded && r.status === filter,
    );
  }, [preview, filter]);
  const willCreate = preview ? preview.summary.valid : 0;

  return (
    <Modal onClose={busy ? () => {} : onClose} wide>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-ink">Import guests</h2>
          <p className="mt-1 text-sm text-ink/60">
            Into <strong className="text-ink">{weddingName}</strong>
            {parsed && ` · ${parsed.fileName} · ${parsed.rows.length} rows`}
          </p>
        </div>
        <Steps step={step} />
      </div>

      {error && <p className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}

      {step === 'upload' && (
        <div className="mt-6 space-y-4">
          <p className="text-sm text-ink/70">
            Choose an Excel (.xlsx) or CSV file. The first row must hold the column names, e.g. “First name”, “Phone”,
            “Category”. Up to {GUEST_IMPORT_LIMITS.maxRows} rows and {GUEST_IMPORT_LIMITS.maxFileBytes / 1024 / 1024} MB.
            Nothing is saved until you confirm.
          </p>
          <input
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm"
          />
          <p className="text-xs text-ink/50">Tip: an exported guest list can be edited and imported again.</p>
          <div className="flex justify-end gap-2">
            <button className="btn-outline" onClick={onClose}>Cancel</button>
            <button className="btn-gold" disabled={!file || busy} onClick={() => void parse()}>
              {busy ? 'Reading…' : 'Next'}
            </button>
          </div>
        </div>
      )}

      {step === 'map' && parsed && (
        <div className="mt-6 space-y-4">
          <p className="text-sm text-ink/70">Tell WedLink what each column holds. Columns set to “Ignore” are not imported.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-ink/50">
                <tr>
                  <th className="py-2 pr-3 font-medium">Column in file</th>
                  <th className="py-2 pr-3 font-medium">Example values</th>
                  <th className="py-2 font-medium">Import as</th>
                </tr>
              </thead>
              <tbody>
                {parsed.headers.map((h, i) => (
                  <tr key={i} className="border-t border-champagne/30">
                    <td className="py-2 pr-3 font-medium text-ink">{h || <em className="text-ink/40">(no name)</em>}</td>
                    <td className="max-w-[16rem] truncate py-2 pr-3 text-ink/60">
                      {parsed.rows.slice(0, 3).map((r) => r[i]).filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-2">
                      <select
                        className="input"
                        value={mapping[i] ?? ''}
                        aria-label={`Import column ${h} as`}
                        onChange={(e) => {
                          const next = [...mapping];
                          next[i] = (e.target.value || null) as ImportField | null;
                          setMapping(next);
                        }}
                      >
                        <option value="">Ignore</option>
                        {GUEST_IMPORT_FIELDS.map((f) => (
                          <option key={f} value={f} disabled={mapping.includes(f) && mapping[i] !== f}>
                            {GUEST_IMPORT_FIELD_LABELS[f]}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {mappingError && <p className="text-sm text-amber-700">{mappingError}</p>}
          <div className="flex justify-between gap-2">
            <button className="btn-outline" onClick={() => setStep('upload')}>Back</button>
            <button className="btn-gold" disabled={!!mappingError || busy} onClick={() => void toReview()}>
              Check rows
            </button>
          </div>
        </div>
      )}

      {step === 'review' && (
        <div className="mt-6 space-y-4">
          {preview && (
            <div className="flex flex-wrap gap-2 text-sm">
              <Chip active={filter === 'all'} onClick={() => { setFilter('all'); setPage(0); }} label={`All ${preview.summary.total}`} />
              <Chip active={filter === 'valid'} onClick={() => { setFilter('valid'); setPage(0); }} label={`Ready ${preview.summary.valid}`} tone="green" />
              <Chip active={filter === 'invalid'} onClick={() => { setFilter('invalid'); setPage(0); }} label={`Problems ${preview.summary.invalid}`} tone="red" />
              <Chip active={filter === 'duplicate'} onClick={() => { setFilter('duplicate'); setPage(0); }} label={`Duplicates ${preview.summary.duplicates}`} tone="amber" />
              <Chip active={filter === 'excluded'} onClick={() => { setFilter('excluded'); setPage(0); }} label={`Left out ${preview.summary.excluded}`} />
              {(preview.summary.invalid > 0 || preview.summary.duplicates > 0) && (
                <button className="ml-auto text-gold-dark hover:underline" onClick={excludeAllProblems} disabled={busy}>
                  Leave out all rows with problems
                </button>
              )}
            </div>
          )}
          {preview && preview.newCategories.length > 0 && (
            <p className="text-sm text-ink/60">New categories will be created: {preview.newCategories.join(', ')}.</p>
          )}

          <div className={`max-h-[45vh] overflow-auto rounded-lg border border-champagne/50 ${busy ? 'opacity-60' : ''}`}>
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-ivory text-xs uppercase tracking-wide text-ink/50">
                <tr>
                  <th className="px-3 py-2 font-medium">Import</th>
                  <th className="px-3 py-2 font-medium">Line</th>
                  <th className="px-3 py-2 font-medium">Guest</th>
                  <th className="px-3 py-2 font-medium">Contact</th>
                  <th className="px-3 py-2 font-medium">Category</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(page * PAGE, page * PAGE + PAGE).map((r) =>
                  editing?.index === r.index ? (
                    <tr key={r.index} className="border-t border-champagne/30 bg-ivory">
                      <td colSpan={6} className="px-3 py-3">
                        <div className="grid gap-2 sm:grid-cols-3">
                          {columns.map((c, j) => (
                            <label key={c} className="text-xs text-ink/60">
                              {GUEST_IMPORT_FIELD_LABELS[c]}
                              <input
                                className="input mt-1"
                                value={editing.values[j]}
                                onChange={(e) => {
                                  const values = [...editing.values];
                                  values[j] = e.target.value;
                                  setEditing({ index: r.index, values });
                                }}
                              />
                            </label>
                          ))}
                        </div>
                        <div className="mt-2 flex gap-2">
                          <button className="btn-gold px-3 py-1 text-sm" onClick={saveEdit}>Save and re-check</button>
                          <button className="btn-outline px-3 py-1 text-sm" onClick={() => setEditing(null)}>Cancel</button>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    <Row
                      key={r.index}
                      row={r}
                      newCategories={preview?.newCategories ?? []}
                      onToggle={() => toggleExclude(r.index)}
                      onEdit={() => setEditing({ index: r.index, values: [...cells[r.index]] })}
                      disabled={busy}
                    />
                  ),
                )}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-ink/50">
                      {preview ? 'No rows here.' : 'Checking…'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {shown.length > PAGE && (
            <div className="flex items-center justify-end gap-2 text-sm text-ink/60">
              Rows {page * PAGE + 1}–{Math.min(shown.length, (page + 1) * PAGE)} of {shown.length}
              <button className="btn-outline px-3 py-1" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="btn-outline px-3 py-1" disabled={(page + 1) * PAGE >= shown.length} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-champagne/40 pt-4">
            <button className="btn-outline" onClick={() => setStep('map')} disabled={busy}>Back to columns</button>
            <div className="flex items-center gap-3">
              {preview && preview.summary.invalid + preview.summary.duplicates > 0 && (
                <span className="text-sm text-ink/60">
                  {preview.summary.invalid + preview.summary.duplicates} rows with problems will be skipped.
                </span>
              )}
              <button className="btn-gold" disabled={busy || !preview || willCreate === 0} onClick={() => void confirm()}>
                {busy ? 'Working…' : `Import ${willCreate} guest${willCreate === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 'done' && result && (
        <div className="mt-6 space-y-4">
          <p className="text-lg text-green-800">
            {result.created} guest{result.created === 1 ? '' : 's'} added to {weddingName}.
          </p>
          <ul className="text-sm text-ink/70">
            <li>{result.total} rows in the file</li>
            {result.excluded > 0 && <li>{result.excluded} left out by you</li>}
            {result.duplicates > 0 && <li>{result.duplicates} skipped as duplicates</li>}
            {result.invalid > 0 && <li>{result.invalid} skipped because of problems</li>}
            {result.categoriesCreated.length > 0 && <li>New categories: {result.categoriesCreated.join(', ')}</li>}
          </ul>
          {result.skipped.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-gold-dark">Skipped rows</summary>
              <ul className="mt-2 max-h-48 overflow-y-auto text-ink/70">
                {result.skipped.map((s) => (
                  <li key={s.line}>
                    Line {s.line}: {s.status === 'duplicate' ? 'duplicate' : s.errors.join(' ')}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="flex justify-end">
            <button className="btn-gold" onClick={onClose}>Done</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Row({
  row,
  newCategories,
  onToggle,
  onEdit,
  disabled,
}: {
  row: ImportRowResult;
  newCategories: string[];
  onToggle: () => void;
  onEdit: () => void;
  disabled: boolean;
}) {
  const g = row.guest;
  const tone = row.excluded
    ? 'text-ink/40'
    : row.status === 'valid'
      ? 'text-green-700'
      : row.status === 'duplicate'
        ? 'text-amber-700'
        : 'text-red-700';
  return (
    <tr className={`border-t border-champagne/30 ${row.excluded ? 'opacity-50' : ''}`}>
      <td className="px-3 py-2">
        <input
          type="checkbox"
          checked={!row.excluded}
          onChange={onToggle}
          disabled={disabled}
          aria-label={`Import line ${row.line}`}
        />
      </td>
      <td className="px-3 py-2 text-ink/50">{row.line}</td>
      <td className="px-3 py-2">
        {[g.firstName, g.lastName].filter(Boolean).join(' ') || <em className="text-ink/40">no name</em>}
        {g.displayName && <div className="text-xs text-ink/50">{g.displayName}</div>}
      </td>
      <td className="px-3 py-2 text-xs text-ink/70">
        {g.phone && <div>{g.phone}</div>}
        {g.email && <div>{g.email}</div>}
      </td>
      <td className="px-3 py-2 text-ink/70">
        {g.category}
        {g.category && newCategories.includes(g.category) && <span className="ml-1 text-xs text-ink/40">(new)</span>}
      </td>
      <td className={`px-3 py-2 text-xs ${tone}`}>
        {row.excluded
          ? 'Left out'
          : row.status === 'valid'
            ? 'Ready'
            : row.status === 'duplicate'
              ? row.duplicateOf?.source === 'existing'
                ? `Same ${row.duplicateOf.field} as ${row.duplicateOf.name}`
                : `Same ${row.duplicateOf?.field} as line ${row.duplicateOf && 'line' in row.duplicateOf ? row.duplicateOf.line : '?'}`
              : row.errors.join(' ')}
        {!row.excluded && row.status !== 'valid' && (
          <button className="ml-2 text-gold-dark hover:underline" onClick={onEdit} disabled={disabled}>
            Fix
          </button>
        )}
      </td>
    </tr>
  );
}

function Chip({
  label,
  active,
  onClick,
  tone,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  tone?: 'green' | 'red' | 'amber';
}) {
  const color = tone === 'green' ? 'text-green-800' : tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-800' : 'text-ink/70';
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3 py-1 ${color} ${active ? 'border-gold bg-champagne/30' : 'border-champagne/60 bg-white'}`}
    >
      {label}
    </button>
  );
}

function Steps({ step }: { step: Step }) {
  const steps: [Step, string][] = [
    ['upload', 'File'],
    ['map', 'Columns'],
    ['review', 'Review'],
    ['done', 'Done'],
  ];
  const at = steps.findIndex(([s]) => s === step);
  return (
    <ol className="flex gap-2 text-xs">
      {steps.map(([s, label], i) => (
        <li
          key={s}
          className={`rounded-full px-2 py-0.5 ${i === at ? 'bg-gold text-white' : i < at ? 'bg-champagne/50 text-ink/70' : 'bg-gray-100 text-ink/40'}`}
        >
          {i + 1}. {label}
        </li>
      ))}
    </ol>
  );
}
