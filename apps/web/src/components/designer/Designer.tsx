'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  BODY_FONTS,
  HEADING_FONTS,
  PALETTE_KEYS,
  TEMPLATE_LAYOUTS,
  TEMPLATE_LIMITS,
  TEXT_KEYS,
  contrastRatio,
  validateTemplateConfig,
  type PaletteKey,
  type TemplateConfig,
  type TemplateLanguage,
  type TextKey,
} from '@wedlink/shared';
import {
  api,
  ApiError,
  type InvitationTemplate,
  type PublicInvitation,
  type WeddingTemplates,
} from '@/lib/api';
import { InvitationView } from '@/components/invitation/InvitationView';
import { RsvpForm } from '@/components/invitation/RsvpForm';
import { dangerButton } from '@/components/invitations/shared';

const LAYOUT_LABEL: Record<string, string> = {
  CLASSIC: 'Classic frame',
  MODERN: 'Modern',
  FLORAL: 'Floral',
  TILET: 'Tilet border',
};
const FONT_LABEL: Record<string, string> = { SERIF: 'Serif', SANS: 'Sans-serif', SCRIPT: 'Script' };
const PALETTE_LABEL: Record<PaletteKey, string> = {
  background: 'Page background',
  surface: 'Card',
  primary: 'Headings and buttons',
  accent: 'Accents',
  text: 'Text',
};
const TEXT_LABEL: Record<TextKey, string> = {
  greeting: 'Greeting',
  invite: 'Invitation line',
  scheduleTitle: 'Schedule heading',
  rsvpTitle: 'RSVP heading',
  closing: 'Closing line',
};
const SAMPLE_GUEST: Record<TemplateLanguage, string> = { EN: 'Selam Tesfaye', AM: 'ሰላም ተስፋዬ' };

interface Draft {
  id: string;
  name: string;
  config: TemplateConfig;
}

/**
 * Template picker, editor and live preview. Library designs are read-only;
 * "Customize" copies one into this wedding. The preview renders the same
 * component as the guest page, with the draft config, so it is exact.
 */
export function Designer({
  weddingId,
  initial,
  sample,
  defaultLanguage,
}: {
  weddingId: string;
  initial: WeddingTemplates;
  sample: Omit<PublicInvitation, 'template'>;
  defaultLanguage: TemplateLanguage;
}) {
  const [data, setData] = useState(initial);
  const [selectedId, setSelectedId] = useState(
    initial.activeTemplateId ?? initial.library[0]?.id ?? '',
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const [lang, setLang] = useState<TemplateLanguage>(defaultLanguage);
  const [device, setDevice] = useState<'mobile' | 'desktop'>('mobile');
  const [group, setGroup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | string[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const all = [...data.library, ...data.custom];
  const selected = all.find((t) => t.id === selectedId) ?? data.library[0];
  const isCustom = !!selected && !selected.isGlobal;
  const saved = selected ? JSON.stringify({ name: selected.name, config: selected.config }) : '';
  const dirty = !!draft && JSON.stringify({ name: draft.name, config: draft.config }) !== saved;

  // Editing a custom design starts from its saved state.
  useEffect(() => {
    setDraft(isCustom && selected ? { id: selected.id, name: selected.name, config: structuredClone(selected.config) } : null);
    setConfirmDelete(false);
    // Only when the selection changes; saving updates `selected` itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, isCustom]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const config = draft?.config ?? selected?.config;
  const preview: PublicInvitation | null = useMemo(
    () =>
      config
        ? {
            ...sample,
            template: config,
            invitation: {
              ...sample.invitation,
              displayName: SAMPLE_GUEST[lang],
              type: group ? 'GROUP' : 'INDIVIDUAL',
              maxAttendees: group ? 4 : 1,
            },
          }
        : null,
    [sample, config, lang, group],
  );

  function select(id: string) {
    if (dirty && !window.confirm('Discard your unsaved changes?')) return;
    setSelectedId(id);
    setError(null);
    setNotice(null);
  }

  function edit(update: (c: TemplateConfig) => void) {
    setDraft((d) => {
      if (!d) return d;
      const config = structuredClone(d.config);
      update(config);
      return { ...d, config };
    });
    setNotice(null);
  }

  async function run<T>(work: () => Promise<T>, done: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await work();
      setNotice(done);
      return r;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function customize() {
    if (!selected) return;
    const copy = await run(
      () => api.post<InvitationTemplate>(`/weddings/${weddingId}/templates/${selected.id}/customize`, {}),
      'Copied. Edit it below, then save.',
    );
    if (copy) {
      setData((d) => ({ ...d, custom: [...d.custom, copy] }));
      setSelectedId(copy.id);
    }
  }

  async function save() {
    if (!draft) return;
    const check = validateTemplateConfig(draft.config);
    if (!check.ok) {
      setError(check.errors);
      return;
    }
    if (!draft.name.trim()) {
      setError('Give the design a name.');
      return;
    }
    const updated = await run(
      () =>
        api.patch<InvitationTemplate>(`/weddings/${weddingId}/templates/${draft.id}`, {
          name: draft.name.trim(),
          config: check.config,
        }),
      data.activeTemplateId === draft.id ? 'Saved. Guests see the change now.' : 'Saved.',
    );
    if (updated) {
      setData((d) => ({ ...d, custom: d.custom.map((t) => (t.id === updated.id ? updated : t)) }));
      setDraft({ id: updated.id, name: updated.name, config: structuredClone(updated.config) });
    }
  }

  async function use() {
    if (!selected || dirty) return;
    const r = await run(
      () => api.post<WeddingTemplates>(`/weddings/${weddingId}/templates/${selected.id}/use`),
      'Guests now see this design.',
    );
    if (r) setData(r);
  }

  async function remove() {
    if (!selected || !isCustom) return;
    const ok = await run(async () => {
      await api.delete(`/weddings/${weddingId}/templates/${selected.id}`);
      return true;
    }, 'Design deleted.');
    if (ok) {
      const fresh = await api.get<WeddingTemplates>(`/weddings/${weddingId}/templates`);
      setData(fresh);
      setDraft(null);
      setSelectedId(fresh.activeTemplateId ?? fresh.library[0]?.id ?? '');
    }
  }

  const contrastIssues = config
    ? [
        ['Text on the card', config.palette.text, config.palette.surface],
        ['Headings on the card', config.palette.primary, config.palette.surface],
        ['Text on the page background', config.palette.text, config.palette.background],
      ].filter(([, a, b]) => contrastRatio(a, b) < 4.5)
    : [];

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,420px)_1fr]">
      <div className="space-y-6">
        <section className="card">
          <h2 className="font-serif text-lg font-semibold text-ink">Designs</h2>
          <TemplateList title="Library" items={data.library} active={data.activeTemplateId} selected={selectedId} onSelect={select} />
          {data.custom.length > 0 && (
            <TemplateList title="This wedding" items={data.custom} active={data.activeTemplateId} selected={selectedId} onSelect={select} />
          )}
        </section>

        {selected && (
          <section className="card space-y-4">
            <div className="flex flex-wrap gap-2">
              <button className="btn-outline" disabled={busy || dirty || data.custom.length >= TEMPLATE_LIMITS.perWedding} onClick={() => void customize()}>
                {isCustom ? 'Duplicate' : 'Customize'}
              </button>
              {data.activeTemplateId !== selected.id && (
                <button className="btn-gold" disabled={busy || dirty} onClick={() => void use()} title={dirty ? 'Save first' : undefined}>
                  Use for this wedding
                </button>
              )}
              {isCustom && (
                <button className="btn-gold" disabled={busy || !dirty} onClick={() => void save()}>
                  {busy ? 'Saving…' : 'Save'}
                </button>
              )}
            </div>
            {!isCustom && (
              <p className="text-sm text-ink/60">
                Library designs are shared by every wedding and cannot be edited. Customize one to
                make your own copy.
              </p>
            )}
            {dirty && <p className="text-sm text-amber-700">Unsaved changes.</p>}
            {notice && <p className="text-sm text-green-700" role="status">{notice}</p>}
            {error && (
              <div className="text-sm text-red-600" role="alert">
                {Array.isArray(error) ? (
                  <ul className="list-disc pl-5">{error.map((e) => <li key={e}>{e}</li>)}</ul>
                ) : (
                  error
                )}
              </div>
            )}

            {draft && (
              <Editor
                draft={draft}
                lang={lang}
                onLang={setLang}
                onName={(name) => setDraft((d) => (d ? { ...d, name } : d))}
                edit={edit}
              />
            )}

            {contrastIssues.length > 0 && (
              <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
                Low contrast, hard to read for some guests:{' '}
                {contrastIssues.map(([label]) => label).join(', ')}.
              </div>
            )}

            {isCustom && (
              <div className="border-t border-champagne/40 pt-4">
                {confirmDelete ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>
                      Delete this design?
                      {data.activeTemplateId === selected.id && ' Guests will see the default design instead.'}
                    </span>
                    <button className={dangerButton} disabled={busy} onClick={() => void remove()}>
                      Delete
                    </button>
                    <button className="btn-outline" onClick={() => setConfirmDelete(false)}>
                      Keep
                    </button>
                  </div>
                ) : (
                  <button className={dangerButton} disabled={busy} onClick={() => setConfirmDelete(true)}>
                    Delete design
                  </button>
                )}
              </div>
            )}
          </section>
        )}
      </div>

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Toggle value={lang} options={[['EN', 'English'], ['AM', 'አማርኛ']]} onChange={setLang} />
          <Toggle value={device} options={[['mobile', 'Phone'], ['desktop', 'Desktop']]} onChange={setDevice} />
          <label className="ml-2 flex items-center gap-2 text-sm text-ink/70">
            <input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} />
            Group invitation
          </label>
          <span className="ml-auto text-xs text-ink/50">Preview with your wedding&apos;s details and a sample guest</span>
        </div>
        <div className="overflow-hidden rounded-xl border border-champagne/60 bg-gray-100 p-3">
          <div
            className={`mx-auto max-h-[80vh] overflow-y-auto rounded-lg bg-white shadow-card transition-all ${
              device === 'mobile' ? 'max-w-[390px]' : 'max-w-full'
            }`}
          >
            {preview && config && (
              <InvitationView
                content={preview}
                template={config}
                lang={lang}
                entryPass="placeholder"
                rsvp={
                  <RsvpForm
                    key={`${lang}-${group}`}
                    token=""
                    initial={preview}
                    lang={lang}
                    template={config}
                    preview
                  />
                }
              />
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function TemplateList({
  title,
  items,
  active,
  selected,
  onSelect,
}: {
  title: string;
  items: InvitationTemplate[];
  active: string | null;
  selected: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="mt-3">
      <h3 className="text-xs font-medium uppercase tracking-wider text-ink/50">{title}</h3>
      <ul className="mt-2 grid grid-cols-2 gap-2">
        {items.map((t) => (
          <li key={t.id}>
            <button
              onClick={() => onSelect(t.id)}
              className={`w-full rounded-lg border p-2 text-left text-sm transition-colors ${
                t.id === selected ? 'border-gold ring-2 ring-gold/30' : 'border-champagne/60 hover:border-gold'
              }`}
              aria-pressed={t.id === selected}
            >
              <span className="flex gap-1" aria-hidden>
                {(['background', 'primary', 'accent', 'text'] as const).map((k) => (
                  <span key={k} className="h-4 w-4 rounded-full border border-black/10" style={{ background: t.config.palette[k] }} />
                ))}
              </span>
              <span className="mt-1 block truncate font-medium text-ink">{t.name}</span>
              {t.id === active && <span className="text-xs font-medium text-green-700">In use</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Editor({
  draft,
  lang,
  onLang,
  onName,
  edit,
}: {
  draft: Draft;
  lang: TemplateLanguage;
  onLang: (l: TemplateLanguage) => void;
  onName: (name: string) => void;
  edit: (update: (c: TemplateConfig) => void) => void;
}) {
  const c = draft.config;
  return (
    <div className="space-y-4 border-t border-champagne/40 pt-4">
      <div>
        <label className="label" htmlFor="tpl-name">Design name</label>
        <input id="tpl-name" className="input" value={draft.name} maxLength={TEMPLATE_LIMITS.name} onChange={(e) => onName(e.target.value)} />
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="label" htmlFor="tpl-layout">Layout</label>
          <select id="tpl-layout" className="input" value={c.layout} onChange={(e) => edit((x) => (x.layout = e.target.value as TemplateConfig['layout']))}>
            {TEMPLATE_LAYOUTS.map((l) => <option key={l} value={l}>{LAYOUT_LABEL[l]}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="tpl-hfont">Headings</label>
          <select id="tpl-hfont" className="input" value={c.fonts.heading} onChange={(e) => edit((x) => (x.fonts.heading = e.target.value as TemplateConfig['fonts']['heading']))}>
            {HEADING_FONTS.map((f) => <option key={f} value={f}>{FONT_LABEL[f]}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="tpl-bfont">Text</label>
          <select id="tpl-bfont" className="input" value={c.fonts.body} onChange={(e) => edit((x) => (x.fonts.body = e.target.value as TemplateConfig['fonts']['body']))}>
            {BODY_FONTS.map((f) => <option key={f} value={f}>{FONT_LABEL[f]}</option>)}
          </select>
        </div>
      </div>

      <fieldset>
        <legend className="label">Colours</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PALETTE_KEYS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm text-ink/80">
              <input
                type="color"
                className="h-8 w-10 cursor-pointer rounded border border-champagne/60"
                value={c.palette[k]}
                onChange={(e) => edit((x) => (x.palette[k] = e.target.value.toUpperCase()))}
              />
              {PALETTE_LABEL[k]}
              <span className="ml-auto font-mono text-xs text-ink/50">{c.palette[k]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <div className="flex items-center justify-between">
          <legend className="label">Wording</legend>
          <Toggle value={lang} options={[['EN', 'English'], ['AM', 'አማርኛ']]} onChange={onLang} />
        </div>
        <p className="mb-2 text-xs text-ink/50">
          {'{guest}'}, {'{groom}'} and {'{bride}'} are replaced with the names. Leave a line empty to hide it.
        </p>
        <div className="space-y-3" lang={lang === 'AM' ? 'am' : 'en'}>
          {TEXT_KEYS.map((k) => (
            <div key={`${lang}-${k}`}>
              <label className="label" htmlFor={`tpl-${lang}-${k}`}>{TEXT_LABEL[k]}</label>
              <input
                id={`tpl-${lang}-${k}`}
                className="input"
                value={c.texts[lang][k]}
                maxLength={TEMPLATE_LIMITS.text[k]}
                onChange={(e) => edit((x) => (x.texts[lang][k] = e.target.value))}
              />
            </div>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

function Toggle<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-champagne/60 text-sm">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={`px-3 py-1 ${value === v ? 'bg-gold text-white' : 'bg-white text-ink/70 hover:bg-ivory'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
