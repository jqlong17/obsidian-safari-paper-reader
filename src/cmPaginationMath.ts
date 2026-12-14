export interface BlockLike {
  readonly from: number;
  readonly to: number;
  readonly height: number;
  readonly type: number | readonly BlockLike[];
  readonly widget: unknown;
}

export interface LineSampleInput {
  lineFrom: number;
  block: BlockLike | null;
  isHeading: boolean;
  skipped?: boolean;
}

export interface LineBlockSample {
  from: number;
  to: number;
  height: number;
  isHeading: boolean;
}

export interface RawCmPageBreak {
  pos: number;
  fillPx: number;
}

export interface CmBreaksResult {
  breaks: RawCmPageBreak[];
  totalPages: number;
  trailingFillPx: number;
}

/**
 * Extracts a CM6 `BlockInfo`'s true content height while excluding our own
 * pagination widgets (`CmPageBreakWidget` / `CmPageFooterWidget`).
 *
 * In CodeMirror 6, `view.lineBlockAt(pos)` joins any `block: true` `WidgetBefore`
 * and `WidgetAfter` decorations into a composite `BlockInfo` (`Array.isArray(block.type)`),
 * whose `.height` is the sum of text + widgets. Subtracting / skipping our own widgets
 * breaks the height-measurement feedback loop completely.
 */
export function measureBlockHeightExcluding(
  block: BlockLike,
  isExcludedWidget: (widget: unknown) => boolean
): number {
  if (Array.isArray(block.type)) {
    let sum = 0;
    for (const part of block.type) {
      sum += measureBlockHeightExcluding(part, isExcludedWidget);
    }
    return Math.max(0, sum);
  }
  if (isExcludedWidget(block.widget)) {
    return 0;
  }
  return Math.max(0, block.height);
}

/**
 * Converts per-line `view.lineBlockAt(line.from)` readings into deduplicated logical blocks:
 * - Excludes our own pagination widgets from composite `BlockInfo` heights
 * - Counts multi-line replaced widgets (e.g. Obsidian Live Preview tables, tree cards)
 *   only ONCE by advancing `coveredUntil = block.to` instead of multiplying height by line count
 */
export function deduplicateLineBlockSamples(
  inputs: LineSampleInput[],
  isExcludedWidget: (widget: unknown) => boolean
): LineBlockSample[] {
  const samples: LineBlockSample[] = [];
  let coveredUntil = -1;

  for (const item of inputs) {
    if (item.skipped || !item.block) {
      samples.push({
        from: item.lineFrom,
        to: item.lineFrom,
        height: 0,
        isHeading: item.isHeading
      });
      continue;
    }

    if (item.lineFrom <= coveredUntil) {
      samples.push({
        from: item.lineFrom,
        to: item.lineFrom,
        height: 0,
        isHeading: false
      });
      continue;
    }

    const height = measureBlockHeightExcluding(item.block, isExcludedWidget);
    coveredUntil = Math.max(coveredUntil, item.block.to);
    samples.push({
      from: item.lineFrom,
      to: item.block.to,
      height,
      isHeading: item.isHeading
    });
  }

  return samples;
}

/**
 * Computes deterministic page breaks and trailing bottom fill from deduplicated line heights,
 * with orphan-heading protection.
 */
export function computeCmBreaksFromSamples(
  samples: LineBlockSample[],
  headerH: number,
  pageBodyBudget: number
): CmBreaksResult {
  const breaks: RawCmPageBreak[] = [];
  let usedH = headerH;
  let pageHasContent = headerH > 0;
  const total = samples.length;

  for (let i = 0; i < total; i++) {
    const h = samples[i].height;
    if (h <= 0) continue;

    // Orphan-heading protection: keep a heading attached to at least its next non-empty line
    let neededH = h;
    if (samples[i].isHeading && i + 1 < total) {
      for (let next = i + 1; next < Math.min(total, i + 3); next++) {
        if (samples[next].height > 0) {
          neededH = h + samples[next].height;
          break;
        }
      }
    }

    if (pageHasContent && usedH + neededH > pageBodyBudget && samples[i].from > 0) {
      const fillPx = Math.max(0, Math.round(pageBodyBudget - usedH));
      breaks.push({ pos: samples[i].from, fillPx });
      usedH = h;
      pageHasContent = true;
    } else {
      usedH += h;
      pageHasContent = true;
    }
  }

  const totalPages = breaks.length + 1;
  const trailingFillPx = Math.max(0, Math.round(pageBodyBudget - usedH));

  return { breaks, totalPages, trailingFillPx };
}
