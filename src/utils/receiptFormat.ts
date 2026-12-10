import type {CartLineItem, ChoiceSelection} from '../types/cart';
import type {KotLineItem} from '../types/receipt';
import type {TodayOrderItem} from '../types/todayOrder';
import {isOfferItem, getOfferDetailLines} from './offerDetails';
import {
  formatSelectionSubChoiceLabel,
  getItemExtraOptions,
  isStandaloneExtraLine,
  normalizeChoiceSelections,
  normalizeCustomDataSelections,
  normalizeCustomExtras,
} from './productChoices';

export function formatReceiptDate(dateInput?: string): string {
  const date = dateInput ? new Date(dateInput) : new Date();
  return date.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatTableNumbersWithFloor(
  tableNo?: string,
  floorName?: string,
): string {
  let table = (tableNo ?? '').trim();
  table = table.replace(/^(tables?\s*)+/i, '').trim();
  const floor = (floorName ?? '').trim();
  if (table && floor) {
    if (table.toLowerCase().includes(floor.toLowerCase())) {
      return table;
    }
    return `${table} · ${floor}`;
  }
  if (table) {
    return table;
  }
  if (floor) {
    return floor;
  }
  return '';
}

function isRedundantExtraModifier(
  item: KotLineItem | CartLineItem | TodayOrderItem,
  modifier: string,
): boolean {
  if (!isStandaloneExtraLine(item)) return false;
  const itemName = String(item.name || '').trim();
  if (!itemName) return false;
  const raw = String(modifier || '').trim();
  if (raw.toLowerCase() === itemName.toLowerCase()) return true;
  const escaped = itemName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^(?:addons|extras)\\s*:\\s*${escaped}$`, 'i').test(raw);
}

/**
 * Kitchen + customer tickets share this so extras, addons, and choices
 * print the same way on both.
 * Nested addon qtys (e.g. "Hot Sauce ×3") are listed per sub-choice for chefs.
 */
export function getReceiptModifierLines(
  item: KotLineItem | CartLineItem | TodayOrderItem,
  options?: {includeSubOptions?: boolean},
): Array<{kind: string; text: string; price?: number}> {
  const includeSubOptions = Boolean(options?.includeSubOptions);
  const lines: Array<{kind: string; text: string; price?: number}> = [];

  // Extra addon lines: title is the addon name — never reprint prep style under it.
  const isExtra = isStandaloneExtraLine(item);
  const style = String(item.preparationStyle || '').trim();
  if (style && !isExtra) {
    lines.push({kind: 'style', text: `+ ${style}`});
  }

  if (isOfferItem(item)) {
    for (const line of getOfferDetailLines(item)) {
      lines.push({kind: 'offer', text: `${line.label}: ${line.value}`});
    }
    return lines;
  }

  for (const group of normalizeCustomDataSelections(
    (item as CartLineItem).customDataSelections,
  )) {
    lines.push({kind: 'custom-data', text: `${group.name}:`});
    for (const choice of group.subChoices) {
      lines.push({kind: 'custom-data-item', text: `• ${choice}`});
    }
  }

  for (const group of normalizeChoiceSelections(
    item.choiceSelections as ChoiceSelection[] | undefined,
  )) {
    lines.push({kind: 'choice', text: `${group.name}:`});
    for (const sub of group.subChoices) {
      lines.push({
        kind: 'choice-item',
        text: `• ${formatSelectionSubChoiceLabel(sub, false)}`,
      });
      if (includeSubOptions && sub && typeof sub === 'object' && sub.subOption) {
        lines.push({kind: 'choice-sub-option', text: `◦ ${sub.subOption}`});
      }
    }
  }

  for (const group of normalizeChoiceSelections(
    item.addonChoiceSelections as ChoiceSelection[] | undefined,
  )) {
    lines.push({kind: 'addon-choice', text: `${group.name}:`});
    for (const sub of group.subChoices) {
      lines.push({kind: 'addon-choice-item', text: `• ${sub}`});
    }
  }

  for (const opt of getItemExtraOptions(item)) {
    const label = String(opt || '').trim();
    if (label) {
      lines.push({kind: 'extra', text: `+ ${label}`});
    }
  }

  for (const extra of normalizeCustomExtras(
    (item as CartLineItem).customExtras as CartLineItem['customExtras'],
  )) {
    const linePrice =
      Math.round(Number(extra.price) * Number(extra.qty) * 100) / 100;
    const qtySuffix = extra.qty > 1 ? ` ×${extra.qty}` : '';
    lines.push({
      kind: 'custom-extra',
      text: `+ ${extra.name}${qtySuffix}`,
      price: linePrice,
    });
  }

  // Legacy fallback when structured selections are missing
  if (
    lines.length === (style && !isExtra ? 1 : 0) &&
    !item.choiceSelections?.length &&
    !(item as CartLineItem).customDataSelections?.length &&
    !item.addonChoiceSelections?.length
  ) {
    if (item.modifier && !isRedundantExtraModifier(item, String(item.modifier))) {
      lines.push({kind: 'modifier', text: String(item.modifier)});
    }
    if (item.choices?.length) {
      item.choices.forEach((choice) => {
        lines.push({kind: 'choice', text: choice});
      });
    }
    if (item.drinks?.length) {
      item.drinks.forEach((drink) => {
        lines.push({kind: 'drink', text: drink});
      });
    }
  }

  return lines;
}

export function cartLineToKotItem(line: CartLineItem): KotLineItem {
  const notes = String(line.notes || '').trim();
  const rawSeat = Number(line.seatNumber);
  const seatNumber =
    Number.isFinite(rawSeat) && rawSeat >= 1 ? Math.floor(rawSeat) : null;
  return {
    name: line.name,
    qty: line.qty,
    productCode: line.productCode,
    category: line.category,
    size: line.size,
    options: line.options,
    choices: line.choices,
    drinks: line.drinks,
    choiceSelections: line.choiceSelections,
    customDataSelections: line.customDataSelections,
    addonChoiceSelections: line.addonChoiceSelections,
    customExtras: normalizeCustomExtras(line.customExtras),
    modifier: line.modifier,
    preparationStyle: line.preparationStyle || undefined,
    notes: notes || undefined,
    isOffer: line.isOffer,
    seatNumber,
    ...(seatNumber != null
      ? {seat: seatNumber}
      : line.seatNumber === null
        ? {seat: 'Table', seatNumber: null}
        : {}),
  };
}

export function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}
