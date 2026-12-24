import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';
import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';

const inflateRawAsync = promisify(inflateRaw);
import { GUEST_FIELD_MAX, GUEST_IMPORT_LIMITS } from '@wedlink/shared';

/**
 * Reading and writing guest spreadsheets (CSV and .xlsx).
 *
 * Uploads are untrusted. Before anything is parsed, the caller has already
 * capped the file size (multer limit). Here we additionally check the file's
 * real content matches its extension, refuse .xlsx files that would expand to
 * an unreasonable size (zip bombs), and cap rows, columns and cell length.
 */

export interface ParsedSheet {
  headers: string[];
  rows: string[][];
  /** Spreadsheet line number of each row in `rows` (header is usually 1). */
  lines: number[];
}

/** Largest total uncompressed size we let an .xlsx expand to. */
const MAX_XLSX_UNCOMPRESSED = 40 * 1024 * 1024;
const MAX_XLSX_ENTRIES = 2000;
/** Cells are cut here; one past the longest field so length checks still fire. */
const MAX_CELL = GUEST_FIELD_MAX.notes + 1;

export type SheetKind = 'csv' | 'xlsx';

/** Decide the file kind from its name AND its bytes; refuse mismatches. */
export function detectKind(fileName: string, buf: Buffer): SheetKind {
  const ext = fileName.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? '';
  if (ext === '.xlsx') {
    if (!(buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50)) {
      throw new BadRequestException('This file is not a valid .xlsx workbook.');
    }
    return 'xlsx';
  }
  if (ext === '.csv') {
    if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
      throw new BadRequestException(
        'This file is an Excel workbook renamed to .csv. Upload it as .xlsx.',
      );
    }
    return 'csv';
  }
  if (ext === '.xls') {
    throw new BadRequestException(
      'Old .xls files are not supported. In Excel choose Save As > Excel Workbook (.xlsx) or CSV UTF-8.',
    );
  }
  throw new BadRequestException('Upload a .csv or .xlsx file.');
}

export async function parseSheet(kind: SheetKind, buf: Buffer): Promise<ParsedSheet> {
  const raw = kind === 'csv' ? parseCsv(decodeText(buf)) : await readXlsx(buf);
  return shape(raw);
}

// ─────────────────────────── CSV ───────────────────────────

function decodeText(buf: Buffer): string {
  let text: string;
  try {
    if (buf[0] === 0xff && buf[1] === 0xfe) {
      text = new TextDecoder('utf-16le', { fatal: true }).decode(buf.subarray(2));
    } else if (buf[0] === 0xfe && buf[1] === 0xff) {
      text = new TextDecoder('utf-16be', { fatal: true }).decode(buf.subarray(2));
    } else {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    }
  } catch {
    throw new BadRequestException(
      'The CSV file is not UTF-8 text. In Excel choose Save As > CSV UTF-8.',
    );
  }
  if (text.includes('\u0000')) {
    throw new BadRequestException('This file does not look like a CSV text file.');
  }
  return text.replace(/^\uFEFF/, '');
}

/** Pick the delimiter that appears most on the first line (outside quotes). */
function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
    else if (!inQuotes && ch in counts) counts[ch]++;
  }
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return n > 0 ? best : ',';
}

/** RFC 4180 parser: quoted fields, doubled quotes, CRLF or LF line ends. */
export function parseCsv(text: string): RawRow[] {
  const delim = detectDelimiter(text);
  const rows: RawRow[] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let rowLine = 1;
  let filled = 0;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    // Blank lines (Excel often leaves ",,,," rows) are dropped right away.
    if (row.some((c) => c.trim() !== '')) {
      rows.push({ line: rowLine, cells: row });
      guardRowCount(++filled);
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line++;
        if (field.length <= MAX_CELL) field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') inQuotes = true;
    else if (ch === delim) endField();
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
      rowLine = line;
    } else if (field.length <= MAX_CELL) field += ch;
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

// ─────────────────────────── XLSX ───────────────────────────

/**
 * Refuse a workbook that would expand to more than MAX_XLSX_UNCOMPRESSED.
 *
 * The sizes in a zip's headers are written by whoever made the file and can
 * understate the real size, and the zip reader inside exceljs inflates an
 * entry fully before it compares sizes. So each entry is inflated here first,
 * with zlib's maxOutputLength set to the remaining budget: a lying entry
 * stops at the cap instead of filling memory.
 */
async function assertSafeZip(buf: Buffer): Promise<void> {
  const minEocd = 22;
  let eocd = -1;
  for (let i = buf.length - minEocd; i >= Math.max(0, buf.length - minEocd - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new BadRequestException('This file is not a valid .xlsx workbook.');

  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (entries > MAX_XLSX_ENTRIES || p >= buf.length) {
    throw new BadRequestException('This workbook is too large or damaged.');
  }
  const damaged = () => new BadRequestException('This file is not a valid .xlsx workbook.');
  const tooLarge = () => new BadRequestException('This workbook is too large once unpacked.');

  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw damaged();
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const declared = buf.readUInt32LE(p + 24);
    const localOffset = buf.readUInt32LE(p + 42);
    if (declared === 0xffffffff || compressed === 0xffffffff) {
      throw new BadRequestException('This workbook is too large.');
    }
    if (total + declared > MAX_XLSX_UNCOMPRESSED) throw tooLarge();

    // Local header: name and extra field lengths can differ from the central one.
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw damaged();
    }
    const start =
      localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    if (start + compressed > buf.length) throw damaged();
    const data = buf.subarray(start, start + compressed);

    let actual: number;
    if (method === 0) {
      actual = data.length; // stored
    } else if (method === 8) {
      try {
        actual = (await inflateRawAsync(data, { maxOutputLength: MAX_XLSX_UNCOMPRESSED - total + 1 }))
          .length;
      } catch (err) {
        if (err instanceof RangeError || (err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') {
          throw tooLarge();
        }
        throw damaged();
      }
    } else {
      throw new BadRequestException('This workbook uses an unsupported compression method.');
    }
    total += actual;
    if (total > MAX_XLSX_UNCOMPRESSED) throw tooLarge();
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
}

async function readXlsx(buf: Buffer): Promise<RawRow[]> {
  await assertSafeZip(buf);
  const wb = new ExcelJS.Workbook();
  try {
    // exceljs's types predate Node's generic Buffer; the runtime accepts it.
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  } catch {
    throw new BadRequestException('This .xlsx workbook could not be read.');
  }
  // First worksheet that has any content.
  const sheet = wb.worksheets.find((ws) => ws.actualRowCount > 0);
  if (!sheet) return [];

  const rows: RawRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    const count = Math.min(row.cellCount, GUEST_IMPORT_LIMITS.maxColumns + 1);
    for (let c = 1; c <= count; c++) {
      cells.push(cellText(row.getCell(c).value));
    }
    rows.push({ line: row.number, cells });
    guardRowCount(rows.length);
  });
  return rows;
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.slice(0, MAX_CELL);
  if (typeof v === 'number') {
    // Whole numbers (e.g. a phone typed without a leading zero) stay digits.
    return Number.isInteger(v) ? BigInt(v).toString() : String(v);
  }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v && Array.isArray(v.richText)) {
      return v.richText.map((t) => t.text).join('').slice(0, MAX_CELL);
    }
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v && typeof v.text === 'string') return v.text.slice(0, MAX_CELL);
    if ('error' in v) return '';
  }
  return '';
}

// ─────────────────────────── shared ───────────────────────────

interface RawRow {
  line: number;
  cells: string[];
}

function guardRowCount(n: number) {
  // Header + data rows.
  if (n > GUEST_IMPORT_LIMITS.maxRows + 1) {
    throw new BadRequestException(
      `The file has more than ${GUEST_IMPORT_LIMITS.maxRows} rows. Split it into smaller files.`,
    );
  }
}

/** First non-empty row is the header; blank rows are dropped. */
function shape(raw: RawRow[]): ParsedSheet {
  const nonEmpty = raw
    .map((r) => ({ line: r.line, cells: r.cells.map((c) => c.trim()) }))
    .filter((r) => r.cells.some((c) => c !== ''));
  if (nonEmpty.length === 0) {
    throw new BadRequestException('The file is empty.');
  }
  const [head, ...data] = nonEmpty;
  if (data.length === 0) {
    throw new BadRequestException('The file has a header row but no guests.');
  }
  const width = Math.max(head.cells.length, ...data.map((r) => r.cells.length));
  if (width > GUEST_IMPORT_LIMITS.maxColumns) {
    throw new BadRequestException(
      `The file has more than ${GUEST_IMPORT_LIMITS.maxColumns} columns.`,
    );
  }
  const headers = Array.from({ length: width }, (_, i) => head.cells[i] || `Column ${i + 1}`);
  return {
    headers,
    rows: data.map((r) => Array.from({ length: width }, (_, i) => r.cells[i] ?? '')),
    lines: data.map((r) => r.line),
  };
}

// ─────────────────────────── export ───────────────────────────

/**
 * Stop spreadsheet apps from running a cell as a formula (CSV injection).
 * Plain signed numbers such as "+251911223344" are left alone.
 */
function defuse(value: string): string {
  if (/^[=+\-@\t\r]/.test(value) && !/^[+-]?\d[\d\s]*$/.test(value)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Quote when needed. ";" and tab are quoted too: Excel in regions whose list
 * separator is ";" splits unquoted fields there, which would turn the text
 * after it into a new cell that defuse() never saw (e.g. "a;=1+1").
 */
function csvField(value: string): string {
  const v = defuse(value);
  return /[",;\t\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** UTF-8 with BOM so Excel shows Amharic correctly. */
export function writeCsv(headers: string[], rows: string[][]): Buffer {
  const lines = [headers, ...rows].map((r) => r.map(csvField).join(','));
  return Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
}

export async function writeXlsx(
  sheetName: string,
  headers: string[],
  rows: string[][],
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WedLink';
  const ws = wb.addWorksheet(sheetName);
  ws.columns = headers.map((h) => ({
    header: h,
    width: Math.min(40, Math.max(12, h.length + 2)),
    // Text format, so phone numbers keep their leading zero and "+".
    style: { numFmt: '@' },
  }));
  ws.getRow(1).font = { bold: true };
  // Values are written as plain strings, never as formulas.
  for (const r of rows) ws.addRow(r);
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
