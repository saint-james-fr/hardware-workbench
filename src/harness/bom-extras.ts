import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { Finding } from './project';
import type { AssemblyConfig } from '../shared/build-config.js';

export const PROJECT_BUILD_MEDIA = ['breadboard', 'perfboard', 'pcb'] as const;
export type ProjectBuildMedium = (typeof PROJECT_BUILD_MEDIA)[number];

export const BOM_EXTRA_KINDS = ['breakout', 'module', 'socket', 'header', 'board', 'mechanical', 'consumable'] as const;
export type BomExtraKind = (typeof BOM_EXTRA_KINDS)[number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isPositiveNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export const isProjectBuildMedium = (value: unknown): value is ProjectBuildMedium =>
  typeof value === 'string' && (PROJECT_BUILD_MEDIA as readonly string[]).includes(value);

export const isBomExtraKind = (value: unknown): value is BomExtraKind =>
  typeof value === 'string' && (BOM_EXTRA_KINDS as readonly string[]).includes(value.trim());

/** Read optional `build_medium` from hwb.yaml without importing project.ts (avoids cycles). */
export const readBuildMedium = (projectDir: string): ProjectBuildMedium | null => {
  const path = join(resolve(projectDir), 'hwb.yaml');
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(path, 'utf8'));
    return isRecord(parsed) && isProjectBuildMedium(parsed.build_medium) ? parsed.build_medium : null;
  } catch {
    return null;
  }
};

export type BomItemExtraContext = {
  /** Project build medium (breadboard/perfboard/pcb), when known. */
  buildMedium?: string | null;
  /** Effective variant assembly strategy, when known. */
  assembly?: AssemblyConfig | null;
  /** Variant id for actionable messages. */
  variant?: string | null;
};

/**
 * Validate optional BOM item metadata for build-medium extras:
 * kind (breakout/module/socket/header/board/mechanical/consumable), needed_qty,
 * order_qty, pack_size, used_by/for_ref, included_on, note.
 */
export const validateBomItemExtras = (
  item: Record<string, unknown>,
  itemRef: string,
  findings: Finding[],
  context: BomItemExtraContext = {},
): void => {
  const push = (finding: Finding): void => {
    findings.push(finding);
  };

  if (item.kind !== undefined) {
    if (!isBomExtraKind(item.kind)) {
      push({
        code: 'BOM_ITEM_KIND',
        severity: 'error',
        ref: itemRef,
        message: `BOM item \`kind\` must be one of: ${BOM_EXTRA_KINDS.join(', ')}`,
        actual: String(item.kind),
        next_action: 'Set kind to one of the documented extra classes or remove it',
      });
    }
  }

  for (const [key, code] of [
    ['needed_qty', 'BOM_ITEM_NEEDED_QTY'],
    ['order_qty', 'BOM_ITEM_ORDER_QTY'],
    ['pack_size', 'BOM_ITEM_PACK_SIZE'],
  ] as const) {
    if (item[key] !== undefined && !isPositiveNumber(item[key])) {
      push({
        code,
        severity: 'error',
        ref: itemRef,
        message: `BOM item \`${key}\` must be a positive number when present`,
        actual: String(item[key]),
      });
    }
  }

  if (item.order_qty !== undefined && item.qty === undefined) {
    push({
      code: 'BOM_ITEM_ORDER_QTY',
      severity: 'error',
      ref: itemRef,
      message: 'BOM item `order_qty` requires `qty` (qty is the purchased quantity used by exports)',
      next_action: 'Set qty to the purchased quantity (order_qty may document the same value)',
    });
  } else if (isPositiveNumber(item.order_qty) && isPositiveNumber(item.qty) && item.order_qty !== item.qty) {
    push({
      code: 'BOM_ITEM_ORDER_QTY_MISMATCH',
      severity: 'warning',
      ref: itemRef,
      message: 'BOM item `order_qty` differs from `qty`',
      expected: `qty ${item.qty}`,
      actual: `order_qty ${item.order_qty}`,
      next_action: 'Keep order_qty equal to qty (purchased units) or remove order_qty',
    });
  }

  for (const key of ['used_by', 'for_ref'] as const) {
    const value = item[key];
    if (value === undefined) continue;
    const valid =
      isNonEmptyString(value) ||
      (Array.isArray(value) && value.length > 0 && value.every((entry) => isNonEmptyString(entry)));
    if (!valid) {
      push({
        code: 'BOM_ITEM_USED_BY',
        severity: 'error',
        ref: itemRef,
        message: `BOM item \`${key}\` must be a non-empty ref string or a non-empty list of ref strings`,
        actual: JSON.stringify(value),
        next_action: `List the circuit/BOM refs this extra covers in ${key}`,
      });
    }
  }

  if (item.included_on !== undefined && !isNonEmptyString(item.included_on)) {
    push({
      code: 'BOM_ITEM_INCLUDED_ON',
      severity: 'error',
      ref: itemRef,
      message: 'BOM item `included_on` must be a non-empty string when present',
      actual: String(item.included_on),
      next_action: 'Set included_on to the module ref/MPN that already carries this part',
    });
  }

  if (item.note !== undefined && typeof item.note !== 'string') {
    push({
      code: 'BOM_ITEM_NOTE',
      severity: 'error',
      ref: itemRef,
      message: 'BOM item `note` must be a string when present',
      actual: String(item.note),
    });
  }

  if (isPositiveNumber(item.needed_qty)) {
    const purchaseQty = isPositiveNumber(item.qty) ? item.qty : item.qty === undefined ? 1 : null;
    const packSize = isPositiveNumber(item.pack_size) ? item.pack_size : 1;
    if (purchaseQty !== null) {
      const supplied = purchaseQty * packSize;
      if (supplied + 1e-9 < item.needed_qty) {
        push({
          code: 'BOM_PACK_QTY_SHORT',
          severity: 'warning',
          ref: itemRef,
          message: `BOM item supply is short of needed_qty (${supplied} supplied vs ${item.needed_qty} needed)`,
          expected: `>= ${item.needed_qty} needed`,
          actual: `qty ${purchaseQty} × pack_size ${packSize} = ${supplied}`,
          next_action: 'Increase qty or correct pack_size/needed_qty',
        });
      }
    }
  }

  if (context.buildMedium === 'pcb' && isBomExtraKind(item.kind) && item.kind === 'breakout') {
    const declaredBreakout = context.assembly?.smd === 'breakout' || context.assembly?.smd === 'mixed';
    push({
      code: 'BOM_BREAKOUT_ON_PCB',
      severity: declaredBreakout ? 'info' : 'warning',
      ref: itemRef,
      message: declaredBreakout
        ? `BOM item is a breakout adapter on a pcb variant (declared assembly.smd: ${context.assembly?.smd})`
        : `BOM item is a breakout adapter but the effective build_medium${context.variant ? ` for ${context.variant}` : ''} is pcb`,
      expected:
        'Use the SMD part footprint directly for PCB builds, declare meta.assembly.smd (breakout/mixed), or override meta.build_medium',
      actual: `kind: ${item.kind}`,
      next_action:
        'Remove the breakout line, declare the variant assembly strategy (meta.assembly.smd + breakouts), or correct build_medium',
    });
  }
};
