/* eslint-disable no-bitwise */
/**
 * ESC/POS byte builder for thermal printers (Font A).
 * Default 80mm = 48 cols / 576 dots. Narrower paper uses fewer columns.
 * Compatible with network thermal printers (LAN / Wi-Fi) on port 9100.
 * Layout matches KitchenOrderTicket, BarReceipt, and CustomerReceipt templates.
 */

import type {KotLineItem, ReceiptOrder, TaxBreakdownLine} from '../types/receipt';
import type {PrintJob, PrintJobRestaurant} from '../types/printJob';
import {config} from '../constants/config';
import {
  filterItemsBySeat,
  filterItemsBySeats,
  proportionalOrderTotalsForItems,
  resolveSplitReceiptSeatFilter,
} from '../utils/seatHelpers';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

/** Printable columns for Font A on 576-dot (≈80mm) paper */
export const WIDTH = 48;

/** Active layout width for the ticket currently being built */
let activeWidth = WIDTH;

/**
 * Map saved paperWidthMm → Font A columns (≈12 dots/char).
 * 58→32, 72→42, 78→46, 80→48
 */
export function colsForPaperWidthMm(mm?: number | null): number {
  const n = Number(mm);
  if (n === 58) return 32;
  if (n === 72) return 42;
  if (n === 78) return 46;
  return 48;
}

function withPaperWidthMm<T>(mm: number | null | undefined, fn: () => T): T {
  const prev = activeWidth;
  activeWidth = colsForPaperWidthMm(mm);
  try {
    return fn();
  } finally {
    activeWidth = prev;
  }
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let result = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    result += B64_CHARS[b0 >> 2];
    result += B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    result += i + 1 < len ? B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    result += i + 2 < len ? B64_CHARS[b2 & 63] : '=';
  }
  return result;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLen = Math.floor((len * 3) / 4) - padding;
  const bytes = new Uint8Array(byteLen);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 3]);
    if (p < byteLen) bytes[p++] = (c0 << 2) | (c1 >> 4);
    if (p < byteLen) bytes[p++] = ((c1 & 15) << 4) | (c2 >> 2);
    if (p < byteLen) bytes[p++] = ((c2 & 3) << 6) | c3;
  }
  return bytes;
}

export interface EscPosEncoder {
  init: () => EscPosEncoder;
  text: (str: string) => EscPosEncoder;
  raw: (bytes: number[] | Uint8Array) => EscPosEncoder;
  line: (str?: string) => EscPosEncoder;
  align: (mode: 0 | 1 | 2) => EscPosEncoder;
  bold: (on?: boolean) => EscPosEncoder;
  size: (width?: number, height?: number) => EscPosEncoder;
  resetStyle: () => EscPosEncoder;
  cut: () => EscPosEncoder;
  toUint8Array: () => Uint8Array;
  toBase64: () => string;
}

export function encoder(): EscPosEncoder {
  const chunks: Uint8Array[] = [];
  const self: EscPosEncoder = {
    init() {
      // ESC @ reset, then force a known full-width left-aligned Font A state.
      // Some built-in 80mm heads keep a stale left-margin / center mode across jobs.
      self.raw([ESC, 0x40]);
      self.raw([ESC, 0x61, 0x00]); // left align
      self.raw([GS, 0x21, 0x00]); // normal char size
      self.raw([GS, 0x4c, 0x00, 0x00]); // left margin = 0
      // Printable width in dots (Font A ≈ 12 dots/col). 80mm → 576, 58mm → 384.
      const dots = Math.max(1, activeWidth) * 12;
      self.raw([GS, 0x57, dots & 0xff, (dots >> 8) & 0xff]);
      return self;
    },
    text(str: string) {
      const s = String(str);
      const buf = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) {
        buf[i] = s.charCodeAt(i) & 0xff;
      }
      chunks.push(buf);
      return self;
    },
    raw(bytes: number[] | Uint8Array) {
      chunks.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
      return self;
    },
    line(str = '') {
      self.text(str);
      self.raw([LF]);
      return self;
    },
    align(mode: 0 | 1 | 2) {
      self.raw([ESC, 0x61, mode]);
      return self;
    },
    bold(on = true) {
      self.raw([ESC, 0x45, on ? 1 : 0]);
      return self;
    },
    size(width = 1, height = 1) {
      const w = Math.max(1, Math.min(8, width));
      const h = Math.max(1, Math.min(8, height));
      const n = ((w - 1) << 4) | (h - 1);
      self.raw([GS, 0x21, n]);
      return self;
    },
    resetStyle() {
      self.size(1, 1).bold(false).align(0);
      return self;
    },
    cut() {
      // Short tear gap under the last printed line, then partial cut.
      self.raw([LF, LF]);
      self.raw([GS, 0x56, 0x41, 0x00]); // partial cut, no extra feed
      return self;
    },
    toUint8Array(): Uint8Array {
      const total = chunks.reduce((sum, c) => sum + c.length, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out;
    },
    toBase64(): string {
      const bytes = self.toUint8Array();
      return uint8ArrayToBase64(bytes);
    },
  };
  return self;
}

export function divider(char = '-', width = activeWidth): string {
  return char.repeat(width);
}

/** Center text with spaces (keeps printer in left-align mode — more reliable on POS heads). */
export function centerLine(text: string, width = activeWidth): string {
  const t = toPrinterText(text);
  if (!t) return '';
  if (t.length >= width) return t.slice(0, width);
  const pad = Math.floor((width - t.length) / 2);
  return `${' '.repeat(pad)}${t}`;
}

/** Seat section marker: dashed rule + "SEAT 1:" then items */
function writeSeatBanner(
  e: ReturnType<typeof encoder>,
  label: string,
  {blankBefore = false}: {blankBefore?: boolean} = {},
) {
  if (blankBefore) e.line('');
  e.line(divider('-'));
  e.bold(true)
    .line(`${toPrinterText(String(label || 'TABLE').toUpperCase())}:`)
    .bold(false);
}

/** Keep thermal output ASCII-safe (avoids CP437 garbage like "Ca" from UTF-8 ellipsis). */
export function toPrinterText(str: unknown): string {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u2026/g, '...')
    .replace(/[×✕✖⨯]/g, 'x')
    .replace(/[–—−]/g, '-')
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
}

export function money(n: unknown, opts: {signed?: boolean} = {}): string {
  const v = Number(n);
  if (!Number.isFinite(v)) return '$0.00';
  const abs = Math.abs(v).toFixed(2);
  if (opts.signed) {
    return v < 0 ? `-$${abs}` : `$${abs}`;
  }
  if (v < 0) return `-$${abs}`;
  return `$${abs}`;
}

export function formatTwoColumnLine(label: string, value: string, width = activeWidth): string {
  const l = toPrinterText(label);
  const r = toPrinterText(value);
  if (l.length + r.length >= width) {
    const maxL = Math.max(1, width - r.length - 1);
    const trimmed =
      l.length > maxL ? `${l.slice(0, Math.max(1, maxL - 3))}...` : l;
    const spaces = Math.max(1, width - trimmed.length - r.length);
    return `${trimmed}${' '.repeat(spaces)}${r}`;
  }
  const spaces = Math.max(1, width - l.length - r.length);
  return `${l}${' '.repeat(spaces)}${r}`;
}

export function wrapText(text: string, width = activeWidth): string[] {
  const s = toPrinterText(text).trim();
  if (!s) return [];
  if (s.length <= width) return [s];
  const lines: string[] = [];
  let remaining = s;
  while (remaining.length > width) {
    let breakAt = remaining.lastIndexOf(' ', width);
    if (breakAt < Math.floor(width / 2)) breakAt = width;
    lines.push(remaining.slice(0, breakAt).trimEnd());
    remaining = remaining.slice(breakAt).trimStart();
  }
  if (remaining) lines.push(remaining);
  return lines;
}

function writeWrapped(e: EscPosEncoder, text: string, width = activeWidth): void {
  for (const line of wrapText(text, width)) e.line(line);
}

export function formatSentAt(dateLike?: string | Date | null): string {
  const d = dateLike ? new Date(dateLike) : new Date();
  if (Number.isNaN(d.getTime())) return toPrinterText(new Date().toLocaleString());
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const month = months[d.getMonth()];
  const day = String(d.getDate()).padStart(2, '0');
  const year = d.getFullYear();
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  const hh = String(hours).padStart(2, '0');
  return `${month} ${day}, ${year} at ${hh}:${minutes} ${ampm}`;
}

function isDirectSaleOrder(order?: Partial<ReceiptOrder> | null): boolean {
  const source = order?.source;
  return source === 'WALK_IN' || source === 'TAKEAWAY' || source === 'STAFF';
}

function shouldShowTable(order?: Partial<ReceiptOrder> | null): boolean {
  return Boolean(order?.tableNo) && !isDirectSaleOrder(order);
}

/** Mirrors getOrderTypeLabel from orderDisplay.ts */
function getOrderTypeLabel(order?: Partial<ReceiptOrder> | null): string {
  const source = order?.source || 'POS';
  if (source === 'WALK_IN' || source === 'TAKEAWAY') return 'Takeaway';
  if (source === 'STAFF') return 'Staff';
  if (source === 'ONLINE') return 'Online';
  if (order?.tableSession || order?.tableNo) return 'Dine-in';
  return 'Takeaway';
}

function stripFloorSuffix(value?: string | null): {tables: string; floor: string} {
  const text = String(value ?? '').trim();
  const separator = text.lastIndexOf(' · ');
  if (separator === -1) return {tables: text, floor: ''};
  return {
    tables: text.slice(0, separator).trim(),
    floor: text.slice(separator + 3).trim(),
  };
}

function normalizeTableToken(value?: string | null): string {
  return String(value ?? '')
    .trim()
    .replace(/^(tables?|tbl)\s+/i, '')
    .trim();
}

function joinTableNumbers(numbers?: Array<string | null | undefined>): string {
  const tokens: string[] = [];
  for (const value of numbers || []) {
    const raw = String(value ?? '').trim();
    if (!raw) continue;
    const {tables} = stripFloorSuffix(raw);
    for (const part of tables.split(/\s*,\s*/)) {
      const token = normalizeTableToken(part);
      if (token) tokens.push(token);
    }
  }
  const unique = [...new Set(tokens)];
  unique.sort((a, b) => {
    const na = parseInt(String(a).replace(/\D/g, ''), 10);
    const nb = parseInt(String(b).replace(/\D/g, ''), 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a).localeCompare(String(b), undefined, {numeric: true});
  });
  return unique.join(', ');
}

function formatTableNumbersWithFloor(tableNo?: string | null, floorName?: string | null): string {
  const parsed = stripFloorSuffix(tableNo);
  const numbers = joinTableNumbers([parsed.tables || tableNo]);
  const floor = String(floorName || parsed.floor || '').trim();
  if (!numbers) return floor;
  if (!floor) return numbers;
  if (numbers.toLowerCase().includes(floor.toLowerCase())) return numbers;
  return `${numbers}.${floor}`;
}

function formatTableLocation(tableNo?: string | null, floorName?: string | null): string {
  const body = formatTableNumbersWithFloor(tableNo, floorName);
  if (!body) return '';
  if (/^tables?\b/i.test(body)) {
    return body.replace(/^tables?\b/i, 'Table');
  }
  const numbers = joinTableNumbers([tableNo]);
  if (!numbers) return body;
  return `Table ${body}`;
}

function resolveFloorName(job?: PrintJob | null, order?: Partial<ReceiptOrder> | null): string | null {
  const meta = job?.metadata as Record<string, unknown> | undefined;
  return (
    (meta?.floorName as string | undefined) ||
    order?.floorName ||
    null
  );
}

function resolveTableNo(job?: PrintJob | null, order?: Partial<ReceiptOrder> | null): string | null {
  return (
    (job?.metadata?.tableNo != null ? String(job.metadata.tableNo) : null) ||
    (order?.tableNo != null ? String(order.tableNo) : null)
  );
}

export type AnyTicketItem = {
  name?: string;
  productName?: string;
  qty?: number;
  quantity?: number;
  price?: number;
  productCode?: string;
  category?: string;
  size?: string;
  course?: string;
  options?: string[];
  choices?: string[];
  drinks?: string[];
  inclusions?: string[];
  choiceSelections?: Array<{
    name: string;
    subChoices: Array<
      string | {name?: string; label?: string; qty?: number; subOption?: string}
    >;
  }>;
  customDataSelections?: Array<{
    name: string;
    subChoices: string[];
  }>;
  addonChoiceSelections?: Array<{name: string; subChoices: string[]}>;
  modifier?: string;
  preparationStyle?: string;
  isOffer?: boolean;
  seat?: string | number;
  seats?: Array<string | number>;
  [key: string]: unknown;
};

function isOfferItem(item?: AnyTicketItem | null): boolean {
  if (!item) return false;
  if (item.isOffer) return true;
  return /^offers?$/i.test(String(item.category || ''));
}

function cleanList(list?: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.map((value) => String(value).trim()).filter(Boolean);
}

function isStyleOption(opt: unknown, preparationStyle?: string): boolean {
  const value = String(opt || '').trim();
  const lower = value.toLowerCase();
  if (lower.startsWith('style:')) return true;
  if (
    preparationStyle &&
    lower === String(preparationStyle).trim().toLowerCase()
  ) {
    return true;
  }
  return false;
}

function isStandaloneExtraLine(item?: AnyTicketItem | null): boolean {
  return /^extra$/i.test(String(item?.size || ''));
}

/** Extra lines store addon name in options for pricing — don't print it again. */
function isRedundantStandaloneExtraOption(
  item: AnyTicketItem | null | undefined,
  opt: unknown,
): boolean {
  if (!isStandaloneExtraLine(item)) return false;
  const itemName = String(item?.name || '').trim();
  if (!itemName) return false;
  const label = String(opt || '').trim();
  if (!label) return false;
  if (label.toLowerCase() === itemName.toLowerCase()) return true;
  const escaped = itemName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^(?:addons|extras)\\s*:\\s*${escaped}$`, 'i').test(label);
}

export function getReceiptModifierLines(
  item?: AnyTicketItem | null,
  options?: {includeSubOptions?: boolean},
): string[] {
  const includeSubOptions = Boolean(options?.includeSubOptions);
  const lines: string[] = [];
  const isOffer = isOfferItem(item);
  // Extra addon lines: title is the addon name — skip prep style under the line.
  const isExtra = isStandaloneExtraLine(item);
  const style = String(item?.preparationStyle || '').trim();
  if (style && !isExtra) lines.push(`+ ${style}`);

  if (isOffer) {
    const inclusions = cleanList(item?.inclusions);
    const choices = cleanList(item?.choices);
    const drinks = cleanList(item?.drinks);
    if (inclusions.length) lines.push(`Includes: ${inclusions.join(', ')}`);
    if (choices.length) lines.push(`Choices: ${choices.join(', ')}`);
    if (drinks.length) lines.push(`Drinks: ${drinks.join(', ')}`);
    if (lines.length > (style && !isExtra ? 1 : 0)) return lines;

    for (const opt of item?.options || []) {
      const text = String(opt || '').trim();
      if (/^(includes|choices|drinks)\s*:/i.test(text)) lines.push(text);
    }
    return lines;
  }

  if (Array.isArray(item?.customDataSelections)) {
    for (const group of item.customDataSelections) {
      const name = String(group?.name || '').trim();
      const subs = cleanList(group?.subChoices);
      if (!name || !subs.length) continue;
      lines.push(`${name}:`);
      for (const sub of subs) {
        lines.push(`  - ${sub}`);
      }
    }
  }
  if (Array.isArray(item?.choiceSelections)) {
    for (const group of item.choiceSelections) {
      const name = String(group?.name || '').trim();
      const rawSubs = Array.isArray(group?.subChoices) ? group.subChoices : [];
      if (!name || !rawSubs.length) continue;
      const groupRows: string[] = [];
      for (const entry of rawSubs) {
        if (entry && typeof entry === 'object') {
          const subName = String(entry.name || entry.label || '').trim();
          const subOpt = String(entry.subOption || '').trim();
          if (!subName) continue;
          const qtySuffix =
            Number(entry.qty) > 1 ? ` ×${Math.floor(Number(entry.qty))}` : '';
          groupRows.push(`  - ${subName}${qtySuffix}`);
          if (includeSubOptions && subOpt) {
            groupRows.push(`    - ${subOpt}`);
          }
        } else {
          const s = String(entry || '').trim();
          if (s) groupRows.push(`  - ${s}`);
        }
      }
      if (groupRows.length) {
        lines.push(`${name}:`);
        lines.push(...groupRows);
      }
    }
  }
  if (Array.isArray(item?.addonChoiceSelections)) {
    for (const group of item.addonChoiceSelections) {
      const name = String(group?.name || '').trim();
      const subs = cleanList(group?.subChoices);
      if (!name || !subs.length) continue;
      lines.push(`${name}:`);
      for (const sub of subs) {
        // Preserves qty labels from Order.addonChoiceSelections, e.g. "Hot Sauce ×3"
        lines.push(`  - ${sub}`);
      }
    }
  }
  for (const opt of item?.options || []) {
    if (isStyleOption(opt, item?.preparationStyle as string | undefined)) continue;
    if (isRedundantStandaloneExtraOption(item, opt)) continue;
    const label = String(opt || '').trim();
    if (label) lines.push(`+ ${label}`);
  }

  // Legacy fallback when structured selections are missing
  if (
    lines.length === (style && !isExtra ? 1 : 0) &&
    !item?.choiceSelections?.length &&
    !item?.addonChoiceSelections?.length
  ) {
    const legacy = String(item?.modifier || '').trim();
    if (legacy) {
      const itemName = String(item?.name || '').trim();
      const isRedundantExtraModifier =
        isExtra &&
        Boolean(itemName) &&
        (legacy.toLowerCase() === itemName.toLowerCase() ||
          new RegExp(
            `^(?:addons|extras)\\s*:\\s*${itemName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
            'i',
          ).test(legacy));
      if (!isRedundantExtraModifier) lines.push(legacy);
    }
  }

  return lines;
}

function customExtrasUnitTotal(list: unknown): number {
  if (!Array.isArray(list)) return 0;
  return list.reduce(
    (
      sum: number,
      entry: {name?: string; price?: number; qty?: number},
    ) => {
      const price = Number(entry?.price);
      if (
        !String(entry?.name || '').trim() ||
        !Number.isFinite(price) ||
        price < 0
      ) {
        return sum;
      }
      const rawQty = Number(entry?.qty);
      const qty = Number.isFinite(rawQty)
        ? Math.min(99, Math.max(1, Math.floor(rawQty)))
        : 1;
      return sum + price * qty;
    },
    0,
  );
}

/** Custom extras as left/right rows so bill printers can right-align amount. */
function getCustomExtraPrintRows(
  item?: AnyTicketItem | null,
): Array<{left: string; right: string | null}> {
  if (!Array.isArray(item?.customExtras)) return [];
  const rows: Array<{left: string; right: string | null}> = [];
  for (const extra of item.customExtras as Array<{
    name?: string;
    price?: number;
    qty?: number;
  }>) {
    const label = String(extra?.name || '').trim();
    if (!label) continue;
    const unitPrice = Number(extra?.price);
    const rawQty = Number(extra?.qty);
    const qty = Number.isFinite(rawQty)
      ? Math.min(99, Math.max(1, Math.floor(rawQty)))
      : 1;
    const linePrice =
      Number.isFinite(unitPrice) && unitPrice >= 0
        ? Math.round(unitPrice * qty * 100) / 100
        : NaN;
    const qtySuffix = qty > 1 ? ` ×${qty}` : '';
    rows.push({
      left: `+ ${label}${qtySuffix}`,
      right:
        Number.isFinite(linePrice) && linePrice >= 0
          ? `+$${linePrice.toFixed(2)}`
          : null,
    });
  }
  return rows;
}

function buildTicketItemName(
  item: AnyTicketItem,
  {includeSeats = false} = {},
): string {
  const parts: string[] = [];
  if (item.productCode) parts.push(String(item.productCode).trim());
  parts.push(String(item.name || item.productName || 'Item'));
  let name = parts.filter(Boolean).join(' ');
  if (item.size && item.size !== 'Standard') {
    name += ` (${item.size})`;
  }
  if (includeSeats) {
    const seatBits: unknown[] = [];
    if (item.seat != null && item.seat !== '') seatBits.push(item.seat);
    else if (item.seatNumber != null && item.seatNumber !== '') {
      seatBits.push(item.seatNumber);
    }
    if (Array.isArray(item.seats)) {
      item.seats.filter(Boolean).forEach((s) => seatBits.push(s));
    }
    if (seatBits.length) {
      name += ` (${seatBits
        .map((s) => {
          const raw = String(s);
          if (/^table$/i.test(raw)) return 'Table';
          return `S${raw.replace(/^S/i, '')}`;
        })
        .join(', ')})`;
    }
  }
  return toPrinterText(name);
}

function writeTicketItem(
  e: EscPosEncoder,
  item: AnyTicketItem,
  {
    qtySep = 'x',
    includeSeats = false,
    includeSubOptions = false,
  }: {qtySep?: string; includeSeats?: boolean; includeSubOptions?: boolean} = {},
): void {
  const qty = item.qty ?? item.quantity ?? 1;
  const name = buildTicketItemName(item, {includeSeats});
  e.bold(true);
  writeWrapped(e, `${qty} ${qtySep} ${name}`);
  e.bold(false);
  if (item.course) {
    writeWrapped(e, `       Course: ${item.course}`);
  }
  for (const line of getReceiptModifierLines(item, {includeSubOptions})) {
    writeWrapped(e, `       ${line}`);
  }
  // KOT/bar: name + qty only (no amount column)
  for (const row of getCustomExtraPrintRows(item)) {
    writeWrapped(e, `       ${row.left}`);
  }
  if (item.notes || item.specialInstructions) {
    writeWrapped(
      e,
      `       Note: ${toPrinterText(item.notes || item.specialInstructions)}`,
    );
  }
}

export function formatKotItemLine(name: string, qty: number, width = activeWidth): string {
  const left = `${qty}x  ${name || 'Item'}`;
  const lines = wrapText(left, width);
  return lines[0] || left;
}

export function formatReceiptItemLine(
  name: string,
  qty: number,
  unitPrice: number,
  width = activeWidth,
): string {
  const lineTotal = (Number(unitPrice) || 0) * (Number(qty) || 1);
  const right = money(lineTotal);
  const left = Number(qty) > 1 ? `${qty} x ${name || 'Item'}` : `${name || 'Item'}`;
  return formatTwoColumnLine(left, right, width);
}

function writeReceiptItem(
  e: EscPosEncoder,
  item: AnyTicketItem,
): void {
  const qty = item.qty ?? 1;
  const name = buildTicketItemName(item);
  const left = Number(qty) > 1 ? `${qty} x ${name}` : name;
  const unit =
    (Number(item.price) || 0) + customExtrasUnitTotal(item.customExtras);
  const right = money(unit * Number(qty || 1));
  const first = formatTwoColumnLine(left, right);
  const maxLeft = activeWidth - right.length - 1;
  if (toPrinterText(left).length > maxLeft) {
    e.line(first);
    const overflow = toPrinterText(left).slice(maxLeft - 3);
    writeWrapped(e, overflow);
  } else {
    e.line(first);
  }
  for (const line of getReceiptModifierLines(item)) {
    writeWrapped(e, `   ${line}`);
  }
  // Right-align custom-extra amount under AMOUNT column (not inline after name)
  for (const row of getCustomExtraPrintRows(item)) {
    if (row.right) {
      e.line(formatTwoColumnLine(`   ${row.left}`, row.right));
    } else {
      writeWrapped(e, `   ${row.left}`);
    }
  }
  if (item.notes || item.specialInstructions) {
    writeWrapped(
      e,
      `   Note: ${toPrinterText(item.notes || item.specialInstructions)}`,
    );
  }
}

export interface TestTicketParams {
  name?: string;
  target?: string;
  host?: string;
  port?: number;
  connectionType?: string;
  systemPrinterName?: string;
  paperWidthMm?: number | null;
}

export function buildTestTicket(params: TestTicketParams): string {
  return withPaperWidthMm(params.paperWidthMm, () => {
    const {name, target, host, port, connectionType, systemPrinterName} = params;
    const e = encoder();
    e.init();
    e.bold(true).line(centerLine(config.APP_NAME.toUpperCase())).bold(false);
    e.line(centerLine('PRINTER TEST'));
    e.resetStyle();
    e.line(divider());
    e.line(`Printer: ${name || 'Test'}`);
    e.line(`Target:  ${target || '-'}`);
    e.line(`Conn:    ${connectionType || '-'}`);
    if (systemPrinterName) {
      e.line(`System:  ${systemPrinterName}`);
    } else if (host) {
      e.line(`Address: ${host}:${port || config.DEFAULT_PRINTER_PORT}`);
    }
    e.line(
      `Width:   ${activeWidth} cols / ${Number(params.paperWidthMm) || 80}mm`,
    );
    e.line(divider());
    e.line(centerLine(toPrinterText(new Date().toLocaleString())));
    e.resetStyle();
    e.cut();
    return e.toBase64();
  });
}

export interface KotTicketParams {
  job?: PrintJob | null;
  order?: Partial<ReceiptOrder> | null;
  kotItems?: KotLineItem[] | AnyTicketItem[];
  restaurantName?: string;
  serverName?: string | null;
  guestCount?: number | string | null;
  isReprint?: boolean;
  paperWidthMm?: number | null;
}

export function buildKotTicket(params: KotTicketParams): string {
  return withPaperWidthMm(params.paperWidthMm, () =>
    buildKotTicketInner(params),
  );
}

function buildKotTicketInner(params: KotTicketParams): string {
  const {
    job,
    order,
    kotItems = [],
    restaurantName,
    serverName,
    guestCount,
    isReprint = false,
  } = params;

  const e = encoder();
  e.init();

  const brand =
    restaurantName || job?.metadata?.restaurantName || config.APP_NAME.toUpperCase();
  const orderNumber =
    job?.metadata?.orderNumber || order?.orderNumber || '-';
  const tableNo = resolveTableNo(job, order);
  const floorName = resolveFloorName(job, order);
  const tableLabel = formatTableLocation(tableNo, floorName);
  const orderTypeLabel = getOrderTypeLabel(order);
  const directSale = isDirectSaleOrder(order);
  const partyLabel =
    job?.metadata?.partyName ||
    order?.partyName ||
    order?.guestName ||
    job?.metadata?.guestName ||
    (directSale ? orderTypeLabel : '');
  const note = job?.metadata?.specialNote || order?.specialNote;
  const items = (kotItems.length
    ? kotItems
    : job?.metadata?.kotItems || order?.items || []) as AnyTicketItem[];
  const reprint =
    isReprint ||
    Boolean(job?.parentPrintJobId || job?.metadata?.isReprint) ||
    (Number(job?.attemptCount) || 0) > 1;

  e.bold(true).line(centerLine(String(brand).toUpperCase()));
  e.bold(false);
  e.bold(true).line(centerLine('KOT')).bold(false);
  if (reprint) {
    e.bold(true).line(centerLine('*** REPRINT ***')).bold(false);
  }
  e.bold(true)
    .line(
      centerLine(
        toPrinterText(
          directSale
            ? partyLabel || orderTypeLabel
            : tableLabel || orderTypeLabel,
        ),
      ),
    )
    .bold(false);
  e.bold(true)
    .line(centerLine(toPrinterText(String(orderTypeLabel).toUpperCase())))
    .bold(false);
  e.resetStyle();
  e.line(divider('='));

  e.line(`Order #: ${orderNumber}`);
  e.line(`Order type: ${orderTypeLabel}`);
  e.line(`Sent: ${formatSentAt(order?.createdAt || job?.createdAt)}`);
  if (serverName) e.line(`Server: ${toPrinterText(serverName)}`);
  if (partyLabel) e.line(`Party: ${toPrinterText(partyLabel)}`);
  const resolvedGuests =
    guestCount != null && (guestCount as unknown) !== ''
      ? guestCount
      : order?.guestCount != null
        ? order.guestCount
        : null;
  if (resolvedGuests != null) {
    e.line(`Guests: ${resolvedGuests}`);
  }

  e.line(divider('='));

  const normalizeSeat = (item: AnyTicketItem) => {
    if (item?.seatNumber != null && item.seatNumber !== '') {
      const n = Number(item.seatNumber);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
    }
    if (
      item?.seat != null &&
      item.seat !== '' &&
      !/^table$/i.test(String(item.seat))
    ) {
      const n = Number(item.seat);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
    }
    return null;
  };

  const showSeatHeaders = items.some((it) => normalizeSeat(it) != null);
  const seatMap = new Map<
    string,
    {seat: number | null; label: string; byCategory: Record<string, AnyTicketItem[]>}
  >();
  for (const item of items) {
    const seat = normalizeSeat(item);
    const key = seat == null ? 'table' : String(seat);
    if (!seatMap.has(key)) {
      seatMap.set(key, {
        seat,
        label: seat == null ? 'TABLE' : `SEAT ${seat}`,
        byCategory: {},
      });
    }
    const g = seatMap.get(key)!;
    const cat = isOfferItem(item) ? 'Offers' : item.category || 'ITEMS';
    if (!g.byCategory[cat]) g.byCategory[cat] = [];
    g.byCategory[cat].push(item);
  }
  const seatGroups = [
    ...[...seatMap.values()]
      .filter((g) => g.seat != null)
      .sort((a, b) => (a.seat as number) - (b.seat as number)),
    ...(seatMap.has('table') ? [seatMap.get('table')!] : []),
  ];

  if (!seatGroups.length) {
    e.line('(no items)');
  } else {
    let seatPrinted = 0;
    for (const seatGroup of seatGroups) {
      if (showSeatHeaders) {
        writeSeatBanner(e, seatGroup.label, {blankBefore: seatPrinted > 0});
        seatPrinted += 1;
      }
      for (const cat of Object.keys(seatGroup.byCategory)) {
        e.bold(true).line(toPrinterText(String(cat).toUpperCase())).bold(false);
        e.line(divider('-'));
        for (const item of seatGroup.byCategory[cat]) {
          writeTicketItem(e, item, {qtySep: 'x', includeSubOptions: true});
        }
      }
    }
  }

  if (note) {
    e.line(divider('-'));
    writeWrapped(e, `NOTES: ${note}`);
  }

  e.line(divider('='));
  e.line(centerLine(`*** KOT #${orderNumber} ***`));
  e.resetStyle();
  e.cut();
  return e.toBase64();
}

export function buildBarTicket(params: KotTicketParams): string {
  return withPaperWidthMm(params.paperWidthMm, () => buildBarTicketInner(params));
}

function buildBarTicketInner(params: KotTicketParams): string {
  const {
    job,
    order,
    kotItems = [],
    restaurantName,
    serverName,
    guestCount,
    isReprint = false,
  } = params;

  const e = encoder();
  e.init();

  const brand =
    restaurantName || job?.metadata?.restaurantName || config.APP_NAME.toUpperCase();
  const orderNumber =
    job?.metadata?.orderNumber || order?.orderNumber || '-';
  const tableNo = resolveTableNo(job, order);
  const floorName = resolveFloorName(job, order);
  const tableLabel = formatTableNumbersWithFloor(tableNo, floorName);
  const orderTypeLabel = getOrderTypeLabel(order);
  const directSale = isDirectSaleOrder(order);
  const partyLabel =
    job?.metadata?.partyName ||
    order?.partyName ||
    order?.guestName ||
    job?.metadata?.guestName ||
    (directSale ? orderTypeLabel : '');
  const covers =
    guestCount != null && guestCount !== '' ? Number(guestCount) : null;
  const note = job?.metadata?.specialNote || order?.specialNote;
  const items = (kotItems.length
    ? kotItems
    : job?.metadata?.barItems || job?.metadata?.kotItems || order?.items || []) as AnyTicketItem[];
  const reprint =
    isReprint ||
    Boolean(job?.parentPrintJobId || job?.metadata?.isReprint) ||
    (Number(job?.attemptCount) || 0) > 1;

  e.bold(true).line(centerLine(String(brand).toUpperCase()));
  e.bold(false);
  e.bold(true).line(centerLine('BAR RECEIPT')).bold(false);
  if (reprint) {
    e.bold(true).line(centerLine('*** REPRINT ***')).bold(false);
  }
  e.bold(true)
    .line(centerLine(toPrinterText(String(orderTypeLabel).toUpperCase())))
    .bold(false);
  e.resetStyle();

  if (partyLabel || covers != null) {
    const partyLine =
      partyLabel && covers != null
        ? `Party: ${partyLabel} (${covers})`
        : `Party: ${partyLabel || covers}`;
    e.bold(true).line(toPrinterText(partyLine.toUpperCase())).bold(false);
  }
  if (!directSale) {
    e.bold(true)
      .line(
        toPrinterText(`Table: ${tableLabel || orderTypeLabel}`.toUpperCase()),
      )
      .bold(false);
  }

  e.line(divider('-'));

  e.line(`Sent: ${formatSentAt(order?.createdAt || job?.createdAt)}`);
  if (!directSale && tableLabel) {
    const coverBit =
      covers != null ? `, ${covers} Cover${covers === 1 ? '' : 's'}` : '';
    e.line(toPrinterText(`Table: ${tableLabel}${coverBit}`));
  }
  e.line(`Order: ${orderNumber}`);
  e.line(`Order type: ${orderTypeLabel}`);
  if (partyLabel) e.line(`Party Name: ${toPrinterText(partyLabel)}`);
  if (serverName) e.line(`Server: ${toPrinterText(serverName)}`);

  if (note) {
    e.line('');
    e.bold(true).line('NOTES').bold(false);
    writeWrapped(e, note);
  }

  e.line(divider('='));
  e.bold(true).line('DRINKS').bold(false);
  e.line('');

  if (!items.length) {
    e.line('(no items)');
  } else {
    for (const item of items) {
      writeTicketItem(e, item, {qtySep: 'x', includeSeats: true});
      e.line('');
    }
  }

  e.line(divider('='));
  e.line(centerLine(`*** BAR #${orderNumber} ***`));
  e.resetStyle();
  e.cut();
  return e.toBase64();
}

export interface ReceiptTicketParams {
  job?: PrintJob | null;
  order?: Partial<ReceiptOrder> | null;
  restaurantName?: string;
  restaurantDetails?: PrintJobRestaurant | null;
  serverName?: string | null;
  guestCount?: number | string | null;
  isReprint?: boolean;
  paperWidthMm?: number | null;
}

export function buildReceiptTicket(params: ReceiptTicketParams): string {
  return withPaperWidthMm(params.paperWidthMm, () =>
    buildReceiptTicketInner(params),
  );
}

function buildReceiptTicketInner(params: ReceiptTicketParams): string {
  const {
    job,
    order,
    restaurantName,
    restaurantDetails,
    serverName,
    guestCount,
    isReprint = false,
  } = params;

  const e = encoder();
  const rest = (restaurantDetails || {}) as Record<string, string>;
  const brand =
    rest.name ||
    restaurantName ||
    job?.metadata?.restaurantName ||
    config.APP_NAME.toUpperCase();
  const restAddress =
    rest.address ||
    '345 Main Street South\nExeter, ON, Canada, N0M 1S6';
  const restPhone = rest.phone || '519 235 0050';
  const hstNumber = rest.hstNumber || '740811146';
  const thankYou = rest.thankYouMessage || 'Thank You! Please Come Again!';

  const reprint =
    isReprint ||
    Boolean(job?.parentPrintJobId || job?.metadata?.isReprint) ||
    (Number(job?.attemptCount) || 0) > 1;

  const orderNumber =
    job?.metadata?.orderNumber || order?.orderNumber || '-';
  const invoiceNumber = ((order as Record<string, unknown> | undefined)?.invoiceNumber as string | undefined) || '-';
  const tableNo = resolveTableNo(job, order);
  const floorName = resolveFloorName(job, order);
  const tableLabel = formatTableNumbersWithFloor(tableNo, floorName);
  const meta = (job?.metadata || {}) as Record<string, unknown>;
  const isSplitReceipt = Boolean(meta.isSplitReceipt);
  const seatFilter = resolveSplitReceiptSeatFilter(meta, order ?? null);

  const partyLabel = isSplitReceipt
    ? String(meta.splitName || meta.partyName || meta.guestName || '').trim() ||
      order?.partyName ||
      order?.guestName ||
      ''
    : order?.partyName ||
      order?.guestName ||
      job?.metadata?.partyName ||
      job?.metadata?.guestName ||
      '';

  const orderTaxBreakdown = (order as {taxBreakdown?: TaxBreakdownLine[]})?.taxBreakdown;
  const taxBreakdown = (Array.isArray(orderTaxBreakdown)
    ? orderTaxBreakdown
    : []) as TaxBreakdownLine[];
  const hstAmount =
    taxBreakdown.length > 0
      ? taxBreakdown.reduce((sum, t) => sum + Number(t.amount || 0), 0)
      : Number(order?.taxTotal || 0);

  const rawOrder = (order || {}) as Record<string, unknown>;

  const methodStr = String(
    (isSplitReceipt
      ? meta.paymentMethod ||
        (meta.splitMethod
          ? meta.splitCardType
            ? `${meta.splitMethod} - ${meta.splitCardType}`
            : meta.splitMethod
          : '')
      : rawOrder.paymentMethod ||
        meta.paymentMethod ||
        rawOrder.method ||
        meta.method) || '',
  ).trim();

  const tip = isSplitReceipt
    ? Number(meta.tipAmount ?? 0)
    : Number(rawOrder.tipAmount ?? meta.tipAmount ?? 0);
  let discount = isSplitReceipt
    ? Number(meta.discountTotal ?? 0)
    : Number(rawOrder.discountTotal ?? meta.discountTotal ?? 0);
  let serviceCharge = isSplitReceipt
    ? Number(meta.serviceChargeTotal ?? 0)
    : Number(rawOrder.serviceChargeTotal ?? meta.serviceChargeTotal ?? 0);
  const giftUsed = isSplitReceipt
    ? Number(meta.giftcardUsedAmount ?? 0)
    : Number(
        rawOrder.giftcardUsedAmount ??
          rawOrder.giftCardUsedAmount ??
          rawOrder.giftCardUsed ??
          meta.giftcardUsedAmount ??
          meta.giftCardUsedAmount ??
          meta.giftCardUsed ??
          0,
      );
  const cash = isSplitReceipt
    ? Number(
        meta.cashAmount ??
          (meta.splitMethod === 'Cash' ? meta.splitAmount : 0) ??
          0,
      )
    : Number(rawOrder.cashAmount ?? meta.cashAmount ?? 0);
  const card = isSplitReceipt
    ? Number(
        meta.cardAmount ??
          (meta.splitMethod === 'Card' ? meta.splitAmount : 0) ??
          0,
      )
    : Number(rawOrder.cardAmount ?? meta.cardAmount ?? 0);
  let orderTotal = isSplitReceipt
    ? Number(meta.splitAmount ?? meta.totalAmount ?? 0)
    : Number(rawOrder.totalAmount ?? meta.totalAmount ?? rawOrder.amount ?? 0);
  let grandTotal = orderTotal + tip;

  const cardLabelMatch = methodStr.match(/Card\s*-\s*([^+/]+)/i);
  const cardLabel = cardLabelMatch
    ? `Card (${cardLabelMatch[1].trim()})`
    : 'Card';

  const tipMethod = String(rawOrder.tipMethod || meta.tipMethod || '').trim();
  let tipLabel = 'Tip';
  if (tip > 0) {
    if (/gift/i.test(tipMethod)) tipLabel = 'Tip (Gift Card)';
    else if (/cash/i.test(tipMethod)) tipLabel = 'Tip (Cash)';
    else if (/card/i.test(tipMethod)) tipLabel = 'Tip (Card)';
    else if (/gift\s*card/i.test(methodStr) && !/cash|card\s*-/i.test(methodStr)) {
      tipLabel = 'Tip (Gift Card)';
    } else if (/cash/i.test(methodStr) && !/card/i.test(methodStr)) {
      tipLabel = 'Tip (Cash)';
    } else if (/card/i.test(methodStr) && !/cash/i.test(methodStr)) {
      tipLabel = 'Tip (Card)';
    } else if (/cash/i.test(methodStr)) tipLabel = 'Tip (Cash)';
    else if (/card/i.test(methodStr)) tipLabel = 'Tip (Card)';
  }

  const hasPaymentSplit =
    giftUsed > 0 || cash > 0 || card > 0 || Boolean(methodStr);

  const allItems = ((order?.items || []) as unknown[]) as AnyTicketItem[];
  const metaSeatNumbers = meta.splitSeatNumbers as unknown[] | undefined;
  const filterSeats =
    Array.isArray(seatFilter.seatNumbers) && seatFilter.seatNumbers.length > 0
      ? seatFilter.seatNumbers
      : Array.isArray(metaSeatNumbers) && metaSeatNumbers.length > 0
        ? metaSeatNumbers
        : null;

  const rawItems = seatFilter.filter
    ? filterSeats && filterSeats.length > 1
      ? (filterItemsBySeats(allItems, filterSeats) as AnyTicketItem[])
      : (filterItemsBySeat(allItems, seatFilter.seatNumber) as AnyTicketItem[])
    : allItems;
  const seatScopedTotals =
    seatFilter.filter && isSplitReceipt
      ? proportionalOrderTotalsForItems(order, rawItems)
      : null;
  if (seatScopedTotals) {
    discount = Number(seatScopedTotals.discountTotal || 0);
    serviceCharge = Number(seatScopedTotals.serviceChargeTotal || 0);
    orderTotal = isSplitReceipt
      ? Number(meta.splitAmount ?? seatScopedTotals.totalAmount ?? 0)
      : Number(seatScopedTotals.totalAmount || 0);
    grandTotal = orderTotal + tip;
  }
  const receiptSubTotal = seatScopedTotals?.subTotal ?? order?.subTotal;
  const receiptHstAmount = seatScopedTotals
    ? Number(seatScopedTotals.taxTotal || 0)
    : hstAmount;

  const discountPct = (() => {
    if (order?.discountPercent != null && Number(order.discountPercent) > 0) {
      return Number(order.discountPercent);
    }
    const numSub = Number(receiptSubTotal ?? order?.subTotal ?? 0);
    const numDisc = Number(discount || 0);
    if (numSub > 0 && numDisc > 0) {
      return Math.round((numDisc / numSub) * 1000) / 10;
    }
    return null;
  })();

  const discountLabel = (() => {
    if (discountPct != null && discountPct > 0) {
      return `Discount (${discountPct}%)`;
    }
    if (discount > 0) {
      return `Discount ($${discount.toFixed(2)})`;
    }
    return 'Discount';
  })();

  const totalHstRate = (() => {
    const rateBreakdown = seatScopedTotals?.taxBreakdown?.length
      ? seatScopedTotals.taxBreakdown
      : taxBreakdown;
    const breakdownRatesSum = rateBreakdown.reduce(
      (sum, t) => sum + (Number(t.rate) || 0),
      0,
    );
    if (breakdownRatesSum > 0) {
      return Math.round(breakdownRatesSum * 10) / 10;
    }
    const sub = Number(receiptSubTotal ?? order?.subTotal ?? 0);
    const taxableBase = Math.max(0, sub - Number(discount || 0));
    if (
      taxableBase > 0 &&
      (receiptHstAmount > 0 || Number(order?.taxTotal || 0) > 0)
    ) {
      return (
        Math.round(
          (Number(receiptHstAmount || order?.taxTotal || 0) / taxableBase) *
            1000,
        ) / 10
      );
    }
    if (
      sub > 0 &&
      (receiptHstAmount > 0 || Number(order?.taxTotal || 0) > 0)
    ) {
      return (
        Math.round(
          (Number(receiptHstAmount || order?.taxTotal || 0) / sub) * 1000,
        ) / 10
      );
    }
    return null;
  })();

  const hstLabel =
    totalHstRate != null && totalHstRate > 0
      ? `HST (${totalHstRate}%)`
      : 'HST';

  e.init();

  e.bold(true).line(centerLine(String(brand).toUpperCase()));
  e.bold(false);
  if (reprint) {
    e.bold(true).line(centerLine('*** REPRINT ***')).bold(false);
  }
  if (isSplitReceipt) {
    const splitIdx = Number(meta.splitIndex) || 1;
    const splitTot = Number(meta.splitTotal) || 1;
    e.bold(true).line(centerLine(`SPLIT ${splitIdx} of ${splitTot}`)).bold(false);
    if (meta.splitName) {
      e.bold(true)
        .line(centerLine(toPrinterText(String(meta.splitName))))
        .bold(false);
    }
  }
  for (const addrLine of String(restAddress).split(/\r?\n/)) {
    e.line(toPrinterText(addrLine));
  }
  e.line(toPrinterText(restPhone));
  e.line(formatSentAt(order?.createdAt || job?.createdAt));
  e.resetStyle();
  e.line(divider('-'));

  e.line(
    formatTwoColumnLine(
      `Order #: ${orderNumber}`,
      `Invoice No: ${invoiceNumber}`,
    ),
  );
  const orderTypeLabel = getOrderTypeLabel(order);
  e.line(`Order type: ${orderTypeLabel}`);
  e.line(`Server: ${toPrinterText(serverName || 'Server')}`);
  if (shouldShowTable({tableNo: tableNo || undefined, source: order?.source})) {
    e.line(`Table: ${toPrinterText(tableLabel)}`);
  }
  if (partyLabel || !shouldShowTable({tableNo: tableNo || undefined, source: order?.source})) {
    e.line(`Party: ${toPrinterText(partyLabel || orderTypeLabel)}`);
  }
  if (guestCount != null && guestCount !== '') {
    e.line(`Guests: ${guestCount}`);
  }
  e.line(`HST: ${toPrinterText(hstNumber)}`);

  e.line(divider('-'));
  e.bold(true).line(formatTwoColumnLine('ITEM', 'AMOUNT')).bold(false);
  e.line(divider('-'));

  // Seat-wise bill (matches Web CustomerReceipt / mobile ReceiptPreview)
  const normalizeBillSeat = (item: AnyTicketItem) => {
    if (item?.seatNumber != null && item.seatNumber !== '') {
      const n = Number(item.seatNumber);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
    }
    if (
      item?.seat != null &&
      item.seat !== '' &&
      !/^table$/i.test(String(item.seat))
    ) {
      const n = Number(item.seat);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
    }
    return null;
  };
  const showBillSeatHeaders =
    !seatFilter.filter &&
    rawItems.some((it) => normalizeBillSeat(it) != null);
  const billSeatMap = new Map<
    string,
    {seat: number | null; label: string; items: AnyTicketItem[]}
  >();
  for (const item of rawItems) {
    const seat = normalizeBillSeat(item);
    const key = seat == null ? 'table' : String(seat);
    if (!billSeatMap.has(key)) {
      billSeatMap.set(key, {
        seat,
        label: seat == null ? 'Table' : `Seat ${seat}`,
        items: [],
      });
    }
    billSeatMap.get(key)!.items.push(item);
  }
  const billSeatGroups = [
    ...[...billSeatMap.values()]
      .filter((g) => g.seat != null)
      .sort((a, b) => (a.seat as number) - (b.seat as number)),
    ...(billSeatMap.has('table') ? [billSeatMap.get('table')!] : []),
  ];

  if (!billSeatGroups.length) {
    e.line('(no items)');
  } else {
    let seatPrinted = 0;
    for (const group of billSeatGroups) {
      if (showBillSeatHeaders) {
        writeSeatBanner(e, group.label, {blankBefore: seatPrinted > 0});
        seatPrinted += 1;
      }
      const seatRegular = group.items.filter((item) => !isOfferItem(item));
      const seatOffers = group.items.filter((item) => isOfferItem(item));
      for (const item of seatRegular) writeReceiptItem(e, item);
      if (seatOffers.length) {
        if (seatRegular.length) e.line(divider('-'));
        e.bold(true).line('OFFERS').bold(false);
        e.line(divider('-'));
        for (const item of seatOffers) writeReceiptItem(e, item);
      }
    }
  }

  e.line(divider('-'));
  e.line(formatTwoColumnLine('Subtotal', money(receiptSubTotal)));
  if (discount > 0) {
    e.line(formatTwoColumnLine(discountLabel, `-${money(discount).slice(1)}`));
    e.line(
      formatTwoColumnLine(
        'Net Amount',
        money(Math.max(0, Number(receiptSubTotal || 0) - discount)),
      ),
    );
  }
  if (
    receiptHstAmount > 0 ||
    (discount > 0 && totalHstRate != null && totalHstRate > 0)
  ) {
    e.line(formatTwoColumnLine(hstLabel, money(receiptHstAmount)));
  }
  if (serviceCharge > 0) {
    e.line(
      formatTwoColumnLine(
        order?.serviceChargeName || 'Server Charge',
        money(serviceCharge),
      ),
    );
  }
  if (tip > 0) {
    e.line(formatTwoColumnLine(tipLabel, money(tip)));
  }

  e.line(divider('-'));
  e.bold(true)
    .line(formatTwoColumnLine('TOTAL', money(grandTotal)))
    .bold(false);

  if (hasPaymentSplit) {
    e.line(divider('-'));
    e.bold(true).line('PAYMENT METHOD').bold(false);
    if (giftUsed > 0) {
      e.line(formatTwoColumnLine('Gift Card', money(giftUsed)));
    }
    if (cash > 0) e.line(formatTwoColumnLine('Cash', money(cash)));
    if (card > 0) e.line(formatTwoColumnLine(cardLabel, money(card)));
    if (giftUsed <= 0 && cash <= 0 && card <= 0 && methodStr) {
      const displayAmount = grandTotal > 0 ? money(grandTotal) : money(orderTotal);
      if (methodStr.includes('+')) {
        e.line(formatTwoColumnLine(toPrinterText(methodStr), displayAmount));
      } else if (/gift/i.test(methodStr)) {
        e.line(formatTwoColumnLine('Gift Card', displayAmount));
      } else if (/cash/i.test(methodStr)) {
        e.line(formatTwoColumnLine('Cash', displayAmount));
      } else if (/card/i.test(methodStr)) {
        e.line(formatTwoColumnLine(cardLabel, displayAmount));
      } else {
        e.line(formatTwoColumnLine(toPrinterText(methodStr), displayAmount));
      }
    }
  }

  e.line(divider('-'));
  e.bold(true).line(centerLine(toPrinterText(thankYou))).bold(false);
  e.resetStyle();
  e.cut();
  return e.toBase64();
}

export interface BuildTicketFromJobParams {
  job: PrintJob;
  order?: Partial<ReceiptOrder> | null;
  kotItems?: KotLineItem[];
  restaurantName?: string;
  restaurantDetails?: PrintJobRestaurant | null;
  serverName?: string | null;
  guestCount?: number | string | null;
  isReprint?: boolean;
  paperWidthMm?: number | null;
}

export function buildTicketFromJob(params: BuildTicketFromJobParams): string {
  const {
    job,
    order,
    kotItems = [],
    restaurantName,
    restaurantDetails = null,
    serverName,
    guestCount,
    isReprint,
    paperWidthMm,
  } = params;

  const reprintFlag =
    isReprint !== undefined
      ? isReprint
      : Boolean(job?.parentPrintJobId || job?.metadata?.isReprint) ||
        (Number(job?.attemptCount) || 0) > 1;

  const printType = job?.printType || 'KOT';
  if (printType === 'RECEIPT') {
    return buildReceiptTicket({
      job,
      order,
      restaurantName,
      restaurantDetails,
      serverName,
      guestCount,
      isReprint: reprintFlag,
      paperWidthMm,
    });
  }
  if (printType === 'BAR_RECEIPT') {
    return buildBarTicket({
      job,
      order,
      kotItems,
      restaurantName,
      serverName,
      guestCount,
      isReprint: reprintFlag,
      paperWidthMm,
    });
  }
  return buildKotTicket({
    job,
    order,
    kotItems,
    restaurantName,
    serverName,
    guestCount,
    isReprint: reprintFlag,
    paperWidthMm,
  });
}
