import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BlockLike,
  LineSampleInput,
  computeCmBreaksFromSamples,
  deduplicateLineBlockSamples,
  measureBlockHeightExcluding
} from "../src/cmPaginationMath";

class FakeBreakWidget {
  constructor(public readonly h: number) {}
}
class FakeFooterWidget {
  constructor(public readonly h: number) {}
}
class FakeTableWidget {}

const isOwnWidget = (w: unknown) => w instanceof FakeBreakWidget || w instanceof FakeFooterWidget;

function makeTextBlock(from: number, to: number, height: number): BlockLike {
  return { from, to, height, type: 0, widget: null };
}

function makeWidgetBlock(from: number, to: number, height: number, widget: unknown): BlockLike {
  return { from, to, height, type: 1, widget };
}

function joinBlocks(parts: BlockLike[]): BlockLike {
  return {
    from: parts[0].from,
    to: parts[parts.length - 1].to,
    height: parts.reduce((acc, p) => acc + p.height, 0),
    type: parts,
    widget: null
  };
}

describe("measureBlockHeightExcluding", () => {
  it("strips our own page break and footer widget heights from composite CM6 BlockInfo", () => {
    const composite = joinBlocks([
      makeWidgetBlock(500, 500, 240, new FakeBreakWidget(240)),
      makeTextBlock(500, 540, 28),
      makeWidgetBlock(540, 540, 620, new FakeFooterWidget(620))
    ]);

    assert.equal(composite.height, 888);
    assert.equal(measureBlockHeightExcluding(composite, isOwnWidget), 28);
  });

  it("preserves third-party / Obsidian content widgets such as Live Preview tables", () => {
    const composite = joinBlocks([
      makeWidgetBlock(100, 100, 180, new FakeBreakWidget(180)),
      makeWidgetBlock(100, 380, 420, new FakeTableWidget())
    ]);

    assert.equal(measureBlockHeightExcluding(composite, isOwnWidget), 420);
  });
});

describe("deduplicateLineBlockSamples", () => {
  it("counts a multi-line replaced Live Preview table block ONCE instead of once per source line", () => {
    // 8-line table spanning character positions 100..499 with height 420px
    const sharedTableBlock = makeWidgetBlock(100, 499, 420, new FakeTableWidget());
    const inputs: LineSampleInput[] = [
      { lineFrom: 0, block: makeTextBlock(0, 99, 36), isHeading: true },
      ...Array.from({ length: 8 }, (_, idx) => ({
        lineFrom: 100 + idx * 50,
        block: sharedTableBlock,
        isHeading: false
      })),
      { lineFrom: 500, block: makeTextBlock(500, 560, 28), isHeading: false }
    ];

    const samples = deduplicateLineBlockSamples(inputs, isOwnWidget);
    const totalHeight = samples.reduce((acc, s) => acc + s.height, 0);

    assert.equal(totalHeight, 36 + 420 + 28);
    assert.equal(samples[1].height, 420);
    for (let i = 2; i <= 8; i++) {
      assert.equal(samples[i].height, 0);
    }
  });
});

describe("CM6 pagination idempotence (bottom-scroll flicker regression)", () => {
  it("produces the exact same plan after mounting break & footer widgets (zero oscillation / no phantom last page)", () => {
    const pageBodyBudget = 800;
    const sheetPadY = 44;
    const rowGap = 20;

    // Simulate a multi-page note whose last page is ~620px full (leaving 180px trailing fill)
    const baseLines = Array.from({ length: 80 }, (_, i) => {
      const from = i * 40;
      const to = from + 38;
      const height = i % 12 === 0 ? 40 : 32;
      return { from, to, height, isHeading: i % 12 === 0 };
    });

    // Pass 1: clean document with no pagination widgets yet
    const pass1Inputs: LineSampleInput[] = baseLines.map((l) => ({
      lineFrom: l.from,
      block: makeTextBlock(l.from, l.to, l.height),
      isHeading: l.isHeading
    }));
    const pass1 = computeCmBreaksFromSamples(
      deduplicateLineBlockSamples(pass1Inputs, isOwnWidget),
      0,
      pageBodyBudget
    );

    assert.ok(pass1.totalPages >= 3);
    assert.ok(pass1.trailingFillPx > 0);

    // Pass 2: mount CmPageBreakWidget on every break line AND CmPageFooterWidget on the last line
    const breakByPos = new Map(pass1.breaks.map((b) => [b.pos, b.fillPx]));
    const pass2Inputs: LineSampleInput[] = baseLines.map((l, idx) => {
      const parts: BlockLike[] = [];
      const brFill = breakByPos.get(l.from);
      if (brFill !== undefined) {
        const brH = sheetPadY * 2 + rowGap + brFill;
        parts.push(makeWidgetBlock(l.from, l.from, brH, new FakeBreakWidget(brH)));
      }
      parts.push(makeTextBlock(l.from, l.to, l.height));
      if (idx === baseLines.length - 1) {
        const footH = sheetPadY + pass1.trailingFillPx;
        parts.push(makeWidgetBlock(l.to, l.to, footH, new FakeFooterWidget(footH)));
      }
      return {
        lineFrom: l.from,
        block: parts.length === 1 ? parts[0] : joinBlocks(parts),
        isHeading: l.isHeading
      };
    });

    const pass2 = computeCmBreaksFromSamples(
      deduplicateLineBlockSamples(pass2Inputs, isOwnWidget),
      0,
      pageBodyBudget
    );

    assert.deepEqual(pass2, pass1);

    // 5-pass consecutive fixed-point check (per Obsidian CM6 spec §2.1)
    let prev = pass2;
    for (let pass = 3; pass <= 5; pass++) {
      const nextBreakByPos = new Map(prev.breaks.map((b) => [b.pos, b.fillPx]));
      const nextInputs: LineSampleInput[] = baseLines.map((l, idx) => {
        const parts: BlockLike[] = [];
        const brFill = nextBreakByPos.get(l.from);
        if (brFill !== undefined) {
          const brH = sheetPadY * 2 + rowGap + brFill;
          parts.push(makeWidgetBlock(l.from, l.from, brH, new FakeBreakWidget(brH)));
        }
        parts.push(makeTextBlock(l.from, l.to, l.height));
        if (idx === baseLines.length - 1) {
          const footH = sheetPadY + prev.trailingFillPx;
          parts.push(makeWidgetBlock(l.to, l.to, footH, new FakeFooterWidget(footH)));
        }
        return {
          lineFrom: l.from,
          block: parts.length === 1 ? parts[0] : joinBlocks(parts),
          isHeading: l.isHeading
        };
      });
      const current = computeCmBreaksFromSamples(
        deduplicateLineBlockSamples(nextInputs, isOwnWidget),
        0,
        pageBodyBudget
      );
      assert.deepEqual(current, pass1);
      prev = current;
    }
  });

  it("handles 0-byte blank untitled notes cleanly without phantom breaks or out-of-bounds indices", () => {
    const emptyInput: LineSampleInput[] = [
      { lineFrom: 0, block: makeTextBlock(0, 0, 26), isHeading: false }
    ];
    const samples = deduplicateLineBlockSamples(emptyInput, isOwnWidget);
    const plan = computeCmBreaksFromSamples(samples, 56, 800);
    assert.equal(plan.totalPages, 1);
    assert.deepEqual(plan.breaks, []);
    assert.equal(plan.trailingFillPx, 800 - 56 - 26);
  });
});
