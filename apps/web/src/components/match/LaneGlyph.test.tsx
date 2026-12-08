/**
 * Stage 6O-D2c-c — lane glyph presentation & static-guard tests.
 *
 * Plain `node:test` + `ReactDOMServer.renderToStaticMarkup` + static source-text
 * checks (same style as `MatchArenaViewport.test.tsx`). No jsdom.
 *
 * Scope boundary:
 * - Component tests render the real `LaneGlyph` -> `Lane*Icon` -> `ArenaRasterIcon`
 *   -> `next/image` markup in Node SSR (without `next.config.ts` or `/_next/image`).
 * - `MatchRoomPanel.tsx` checks below are STATIC SOURCE-TEXT GUARDS ONLY, not live
 *   gameplay or multiplayer tests. Live pick/reveal behavior requires authenticated
 *   two-player Free Play QA.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";

import LaneGlyph, { LANE_GLYPH_ICONS } from "./LaneGlyph";
import { LANES, laneEmoji, type Lane } from "./matchPresentation";

const HERE = new URL(".", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const panelSource = readFileSync(`${HERE}MatchRoomPanel.tsx`, "utf8").replace(/\r\n/g, "\n");

const EXPECTED_ASSET: Record<Lane, string> = {
  LEFT: "lane-left.png",
  CENTER: "lane-center.png",
  RIGHT: "lane-right.png",
};

const PROD_CONTROL_SIZE = 44;
const PROD_SUMMARY_SIZE = 22;

function render(lane: Lane, size?: number, className?: string): string {
  return renderToStaticMarkup(
    <LaneGlyph lane={lane} size={size} className={className} />,
  );
}

function assertDecorativeImageMarkup(html: string, lane: Lane, expectedSize: number): void {
  assert.ok(html.includes(EXPECTED_ASSET[lane]), `asset for ${lane}: ${html}`);
  assert.ok(/alt=""/.test(html), "alt must be empty (decorative)");
  assert.ok(/aria-hidden="true"/.test(html), "aria-hidden for decorative icon");
  assert.ok(/draggable="false"/.test(html), "must not be draggable");
  assert.ok(
    html.includes(`width="${expectedSize}"`) && html.includes(`height="${expectedSize}"`),
    `expected width/height=${expectedSize} in: ${html}`,
  );
  assert.ok(
    new RegExp(`width:\\s*${expectedSize}px`).test(html) &&
      new RegExp(`height:\\s*${expectedSize}px`).test(html),
    `expected locked square style ${expectedSize}px in: ${html}`,
  );
  assert.ok(/aspect-ratio:\s*1\s*\/\s*1/.test(html), "reserves a square box (no layout shift)");
  assert.ok(/pointer-events-none/.test(html), "icon never intercepts pointer events");
  assert.ok(/select-none/.test(html), "icon is non-selectable");
  assert.ok(!/\son[a-z]+=|role=|tabindex/i.test(html), "no handler / role / tabindex on glyph");
}

function extractLaneButtonBlock(source: string): string {
  const start = source.indexOf("{LANES.map((lane) => (");
  assert.notEqual(start, -1, "LANES.map lane button block must exist");
  const end = source.indexOf("</button>", start);
  assert.notEqual(end, -1, "closing </button> for LANES.map must exist");
  return source.slice(start, end + "</button>".length);
}

// ── Production LaneGlyph component tests ────────────────────────────────────

test("maps exactly LEFT / CENTER / RIGHT (same keys as LANES)", () => {
  assert.deepEqual(Object.keys(LANE_GLYPH_ICONS).sort(), [...LANES].sort());
});

for (const lane of LANES) {
  test(`${lane}: default production button size (44px), approved asset, decorative, non-interactive`, () => {
    const html = render(lane);
    assertDecorativeImageMarkup(html, lane, PROD_CONTROL_SIZE);
  });

  test(`${lane}: production summary size (22px), approved asset, decorative, non-interactive`, () => {
    const html = render(lane, PROD_SUMMARY_SIZE);
    assertDecorativeImageMarkup(html, lane, PROD_SUMMARY_SIZE);
  });
}

test("forwards className while preserving pointer-events-none and select-none", () => {
  const html = render("LEFT", PROD_SUMMARY_SIZE, "mr-1.5 align-middle");
  assert.ok(html.includes("mr-1.5"), "forwarded mr-1.5 missing");
  assert.ok(html.includes("align-middle"), "forwarded align-middle missing");
  assert.ok(html.includes("pointer-events-none"), "pointer-events-none must stay intact");
  assert.ok(html.includes("select-none"), "select-none must stay intact");
});

test("each lane uses a different asset (no swapped/duplicated artwork)", () => {
  const srcs = LANES.map((l) => EXPECTED_ASSET[l]);
  assert.equal(new Set(srcs).size, 3);
  for (const l of LANES) {
    for (const other of LANES) {
      if (other === l) continue;
      assert.ok(
        !render(l).includes(EXPECTED_ASSET[other]),
        `${l} must not reference ${other} asset`,
      );
    }
  }
});

test("unknown or prototype-key lane inputs never throw and render nothing", () => {
  const invalidInputs: unknown[] = [
    "BOGUS",
    "",
    "left",
    "constructor",
    "__proto__",
    "toString",
    "valueOf",
    null,
    undefined,
  ];
  for (const invalid of invalidInputs) {
    const html = renderToStaticMarkup(<LaneGlyph lane={invalid as Lane} />);
    assert.equal(html, "", `unexpected markup for invalid lane ${String(invalid)}`);
  }
});

test("laneEmoji() helper is retained and unchanged (other consumers/back-compat)", () => {
  assert.equal(laneEmoji("LEFT"), "↙");
  assert.equal(laneEmoji("CENTER"), "⬆");
  assert.equal(laneEmoji("RIGHT"), "↘");
});

// ── MatchRoomPanel static source-text guards (NOT live gameplay tests) ───────

test("static guard: MatchRoomPanel uses 44px button size and 22px summary size constants", () => {
  assert.match(panelSource, /const\s+LANE_CONTROL_ICON_SIZE\s*=\s*44\s*;/);
  assert.match(panelSource, /const\s+LANE_SUMMARY_ICON_SIZE\s*=\s*22\s*;/);

  const uses = panelSource.match(/<LaneGlyph[\s\S]*?\/>/g) ?? [];
  assert.equal(uses.length, 3, "expected 1 control + 2 summary LaneGlyph uses");

  const controlUse = uses.find((u) => /size=\{LANE_CONTROL_ICON_SIZE\}/.test(u));
  const summaryUses = uses.filter((u) => /size=\{LANE_SUMMARY_ICON_SIZE\}/.test(u));
  assert.ok(controlUse, "lane button must pass size={LANE_CONTROL_ICON_SIZE}");
  assert.equal(summaryUses.length, 2, "both result summaries must pass size={LANE_SUMMARY_ICON_SIZE}");
});

test("static guard: both summary LaneGlyphs keep align-middle and ban negative vertical margins", () => {
  // Scoped to the two result-summary call sites only (size={LANE_SUMMARY_ICON_SIZE}).
  // Negative vertical margins (e.g. -my-1) shrink the line box so truncate clips the 22px icon.
  const uses = panelSource.match(/<LaneGlyph[\s\S]*?\/>/g) ?? [];
  const summaryUses = uses.filter((u) => /size=\{LANE_SUMMARY_ICON_SIZE\}/.test(u));
  assert.equal(summaryUses.length, 2, "expected both kicker and keeper summary LaneGlyphs");

  for (const [i, u] of summaryUses.entries()) {
    assert.ok(
      /size=\{LANE_SUMMARY_ICON_SIZE\}/.test(u),
      `summary[${i}] must keep size={LANE_SUMMARY_ICON_SIZE}`,
    );
    assert.ok(/\balign-middle\b/.test(u), `summary[${i}] must retain align-middle`);
    assert.ok(
      !/-m[ytb]?-/.test(u),
      `summary[${i}] must not use a negative vertical margin class (clipping): ${u}`,
    );
    assert.ok(!/\bon[A-Z][A-Za-z]*=/.test(u), `summary[${i}] must stay noninteractive (no handlers)`);
    assert.ok(!/\brole=/.test(u), `summary[${i}] must stay decorative (no role)`);
    assert.ok(!/\btabIndex=/.test(u), `summary[${i}] must stay decorative (no tabIndex)`);
  }
});

test("static guard: lane button keeps handler, disabled, aria-pressed, and pick() path (order-independent)", () => {
  const buttonBlock = extractLaneButtonBlock(panelSource);
  const openingEnd = buttonBlock.indexOf("<span");
  assert.notEqual(openingEnd, -1, "expected inner span inside lane button");
  const buttonOpeningTag = buttonBlock.slice(0, openingEnd);

  assert.ok(buttonOpeningTag.includes("<button"), "must render native <button>");
  assert.ok(buttonOpeningTag.includes("key={lane}"), "button key={lane} required");
  assert.ok(buttonOpeningTag.includes("onClick={() => pick(lane)}"), "pick(lane) handler required");
  assert.ok(buttonOpeningTag.includes("disabled={!canPick}"), "disabled={!canPick} required");
  assert.ok(buttonOpeningTag.includes("aria-pressed={myPick === lane}"), "aria-pressed required");

  assert.equal(panelSource.split("function pick(lane: Lane)").length - 1, 1);
  assert.equal(panelSource.split('socket.emit("match:pick"').length - 1, 1);
  assert.ok(panelSource.includes("if (!isValidLane(lane))"));
});

test("static guard: lane label text + selected/Locked/Revealing copy unchanged", () => {
  const buttonBlock = extractLaneButtonBlock(panelSource);
  assert.ok(buttonBlock.includes('{lane}{myPick === lane ? " ✓" : ""}'));
  assert.ok(buttonBlock.includes("Locked"));
  assert.ok(buttonBlock.includes("Revealing"));
  assert.ok(
    buttonBlock.includes('myRole === "KICKER" ? "Shoot" : myRole === "KEEPER" ? "Dive" : "Pick"'),
  );
});

test("static guard: LaneGlyph usages and wrapper carry no handlers, roles, or tabIndex", () => {
  const uses = panelSource.match(/<LaneGlyph[\s\S]*?\/>/g) ?? [];
  assert.equal(uses.length, 3, "1 control + 2 summaries");
  for (const u of uses) {
    assert.ok(!/\bon[A-Z][A-Za-z]*=/.test(u), `no event handler on glyph: ${u}`);
    assert.ok(!/\brole=/.test(u), `no role on glyph: ${u}`);
    assert.ok(!/\btabIndex=/.test(u), `no tabIndex on glyph: ${u}`);
  }

  const buttonBlock = extractLaneButtonBlock(panelSource);
  const glyphIndex = buttonBlock.indexOf("<LaneGlyph");
  const spanStart = buttonBlock.lastIndexOf("<span", glyphIndex);
  const glyphWrapper = buttonBlock.slice(spanStart, glyphIndex);
  assert.ok(!/\bon[A-Z][A-Za-z]*=|\brole=|\btabIndex=/.test(glyphWrapper));
});

test("static guard: laneEmoji is no longer rendered by the panel; GOAL/SAVE/DRAW result glyphs untouched", () => {
  assert.equal(panelSource.includes("laneEmoji"), false);
  assert.ok(panelSource.includes("resultEmoji(shownResult.result)"));
});
