/**
 * Invitation templates (spec §5.1, §5.2) shared by API and web.
 *
 * A template is data, never markup: a layout chosen from a fixed list, a
 * colour palette, font families from a fixed list, and plain-text copy in
 * English and Amharic. The web app renders it with React, so nothing in a
 * template can inject HTML, CSS or script. The API validates every saved
 * config with validateTemplateConfig().
 */

export const TEMPLATE_LANGUAGES = ['EN', 'AM'] as const;
export type TemplateLanguage = (typeof TEMPLATE_LANGUAGES)[number];

export const TEMPLATE_LAYOUTS = ['CLASSIC', 'MODERN', 'FLORAL', 'TILET'] as const;
export type TemplateLayout = (typeof TEMPLATE_LAYOUTS)[number];

export const HEADING_FONTS = ['SERIF', 'SANS', 'SCRIPT'] as const;
export const BODY_FONTS = ['SERIF', 'SANS'] as const;
export type HeadingFont = (typeof HEADING_FONTS)[number];
export type BodyFont = (typeof BODY_FONTS)[number];

export const PALETTE_KEYS = ['background', 'surface', 'primary', 'accent', 'text'] as const;
export type PaletteKey = (typeof PALETTE_KEYS)[number];

/** Editable copy. {guest}, {groom} and {bride} are replaced when shown. */
export const TEXT_KEYS = ['greeting', 'invite', 'scheduleTitle', 'rsvpTitle', 'closing'] as const;
export type TextKey = (typeof TEXT_KEYS)[number];
export type TemplateTexts = Record<TextKey, string>;

export const TEMPLATE_LIMITS = {
  name: 80,
  text: { greeting: 120, invite: 200, scheduleTitle: 60, rsvpTitle: 60, closing: 300 } as Record<TextKey, number>,
  /** Custom templates one wedding may keep. */
  perWedding: 20,
} as const;

export interface TemplateConfig {
  version: 1;
  layout: TemplateLayout;
  palette: Record<PaletteKey, string>;
  fonts: { heading: HeadingFont; body: BodyFont };
  texts: Record<TemplateLanguage, TemplateTexts>;
}

const DEFAULT_TEXTS: Record<TemplateLanguage, TemplateTexts> = {
  EN: {
    greeting: 'Dear {guest}',
    invite: 'You are warmly invited to the wedding of',
    scheduleTitle: 'Schedule',
    rsvpTitle: 'RSVP',
    closing: 'We look forward to celebrating with you.',
  },
  AM: {
    greeting: 'ውድ {guest}',
    invite: 'ለሰርጋችን በአክብሮት ተጋብዘዋል',
    scheduleTitle: 'መርሐ ግብር',
    rsvpTitle: 'የመገኘት ማረጋገጫ',
    closing: 'ከእርስዎ ጋር ለማክበር በጉጉት እንጠብቃለን።',
  },
};

function builtIn(
  layout: TemplateLayout,
  palette: Record<PaletteKey, string>,
  fonts: TemplateConfig['fonts'],
): TemplateConfig {
  return { version: 1, layout, palette, fonts, texts: structuredClone(DEFAULT_TEXTS) };
}

/**
 * The global library. Kept in code and written to the database on API start
 * (by key), so every environment has the same templates.
 */
export const BUILT_IN_TEMPLATES: { key: string; name: string; config: TemplateConfig }[] = [
  {
    key: 'LUXURY_GOLD',
    name: 'Luxury Gold',
    config: builtIn(
      'CLASSIC',
      { background: '#FBF8F3', surface: '#FFFFFF', primary: '#8A6D24', accent: '#C7A14A', text: '#2A2621' },
      { heading: 'SERIF', body: 'SANS' },
    ),
  },
  {
    key: 'MODERN_MINIMAL',
    name: 'Modern Minimal',
    config: builtIn(
      'MODERN',
      { background: '#F5F5F4', surface: '#FFFFFF', primary: '#1C1917', accent: '#B45309', text: '#292524' },
      { heading: 'SANS', body: 'SANS' },
    ),
  },
  {
    key: 'GARDEN',
    name: 'Garden',
    config: builtIn(
      'FLORAL',
      { background: '#F1F5EE', surface: '#FFFFFF', primary: '#2F4733', accent: '#6E8F68', text: '#24302A' },
      { heading: 'SCRIPT', body: 'SERIF' },
    ),
  },
  {
    key: 'HABESHA_TILET',
    name: 'Habesha Tilet',
    config: builtIn(
      'TILET',
      { background: '#FFFDF6', surface: '#FFFFFF', primary: '#14532D', accent: '#B7791F', text: '#1F2937' },
      { heading: 'SERIF', body: 'SANS' },
    ),
  },
];

export const DEFAULT_TEMPLATE_KEY = 'LUXURY_GOLD';

export function builtInTemplate(key: string | null | undefined): TemplateConfig {
  const t = BUILT_IN_TEMPLATES.find((b) => b.key === key) ?? BUILT_IN_TEMPLATES[0];
  return structuredClone(t.config);
}

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function onlyKeys(obj: Record<string, unknown>, allowed: readonly string[], path: string, errors: string[]) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) errors.push(`${path}.${k} is not a template setting`);
  }
}

/**
 * Check a whole config sent by a client. Returns the cleaned config
 * (strings trimmed, colours upper-cased) or the list of problems.
 */
export function validateTemplateConfig(
  input: unknown,
): { ok: true; config: TemplateConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isPlainObject(input)) return { ok: false, errors: ['config must be an object'] };
  onlyKeys(input, ['version', 'layout', 'palette', 'fonts', 'texts'], 'config', errors);

  if (input.version !== 1) errors.push('config.version must be 1');
  if (!TEMPLATE_LAYOUTS.includes(input.layout as TemplateLayout)) {
    errors.push(`config.layout must be one of ${TEMPLATE_LAYOUTS.join(', ')}`);
  }

  const palette: Record<string, string> = {};
  if (!isPlainObject(input.palette)) errors.push('config.palette must be an object');
  else {
    onlyKeys(input.palette, PALETTE_KEYS, 'config.palette', errors);
    for (const k of PALETTE_KEYS) {
      const v = input.palette[k];
      if (typeof v !== 'string' || !HEX_RE.test(v)) errors.push(`config.palette.${k} must be a colour like #A6842F`);
      else palette[k] = v.toUpperCase();
    }
  }

  if (!isPlainObject(input.fonts)) errors.push('config.fonts must be an object');
  else {
    onlyKeys(input.fonts, ['heading', 'body'], 'config.fonts', errors);
    if (!HEADING_FONTS.includes(input.fonts.heading as HeadingFont)) {
      errors.push(`config.fonts.heading must be one of ${HEADING_FONTS.join(', ')}`);
    }
    if (!BODY_FONTS.includes(input.fonts.body as BodyFont)) {
      errors.push(`config.fonts.body must be one of ${BODY_FONTS.join(', ')}`);
    }
  }

  const texts: Record<string, Record<string, string>> = {};
  if (!isPlainObject(input.texts)) errors.push('config.texts must be an object');
  else {
    onlyKeys(input.texts, TEMPLATE_LANGUAGES, 'config.texts', errors);
    for (const lang of TEMPLATE_LANGUAGES) {
      const t = input.texts[lang];
      if (!isPlainObject(t)) {
        errors.push(`config.texts.${lang} must be an object`);
        continue;
      }
      onlyKeys(t, TEXT_KEYS, `config.texts.${lang}`, errors);
      texts[lang] = {};
      for (const k of TEXT_KEYS) {
        const v = t[k];
        if (typeof v !== 'string') {
          errors.push(`config.texts.${lang}.${k} must be text`);
          continue;
        }
        const clean = v.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim();
        if (clean.length > TEMPLATE_LIMITS.text[k]) {
          errors.push(`config.texts.${lang}.${k} must be at most ${TEMPLATE_LIMITS.text[k]} characters`);
        }
        texts[lang][k] = clean;
      }
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    config: {
      version: 1,
      layout: input.layout as TemplateLayout,
      palette: palette as TemplateConfig['palette'],
      fonts: input.fonts as TemplateConfig['fonts'],
      texts: texts as TemplateConfig['texts'],
    },
  };
}

/** A stored config, or the default design if it is missing or no longer valid. */
export function normalizeTemplateConfig(stored: unknown, fallbackKey?: string | null): TemplateConfig {
  const r = validateTemplateConfig(stored);
  return r.ok ? r.config : builtInTemplate(fallbackKey);
}

/** Replace {guest}, {groom} and {bride}. Output is plain text. */
export function fillTemplateText(
  text: string,
  vars: { guest: string; groom: string; bride: string },
): string {
  return text.replace(/\{(guest|groom|bride)\}/g, (_m, k: 'guest' | 'groom' | 'bride') => vars[k]);
}

/** WCAG contrast ratio of two #RRGGBB colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r, g, bl] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on the colour (e.g. button text). */
export function readableOn(hex: string): '#FFFFFF' | '#111111' {
  return contrastRatio(hex, '#FFFFFF') >= contrastRatio(hex, '#111111') ? '#FFFFFF' : '#111111';
}

/** CSS font stacks. Each ends with Ethiopic fonts so Amharic always renders. */
export const FONT_STACKS: Record<HeadingFont, string> = {
  SERIF: "Georgia, 'Times New Roman', 'Noto Serif Ethiopic', Nyala, Ebrima, Kefa, serif",
  SANS: "Inter, 'Segoe UI', Roboto, 'Helvetica Neue', 'Noto Sans Ethiopic', Ebrima, Kefa, sans-serif",
  SCRIPT: "'Brush Script MT', 'Segoe Script', 'Apple Chancery', 'Noto Serif Ethiopic', Nyala, cursive",
};

/** Intl locale for each language. Amharic dates use the Ethiopian calendar. */
export const DATE_LOCALES: Record<TemplateLanguage, { date: string; time: string }> = {
  EN: { date: 'en-US', time: 'en-US' },
  AM: { date: 'am-ET-u-ca-ethiopic', time: 'am-ET' },
};
