/**
 * Beta audit B-4 (#236) — Arena Chat must not hang on "Loading chat…".
 *
 * The defect: `fetchLobbyMessages` documented "Never throws — returns a
 * friendly error result for the panel to render" but had no try/catch, and
 * read the session by destructuring the result inline:
 *
 *     const { data: { session } } = await supabase.auth.getSession();
 *
 * That throws `TypeError: Cannot destructure property 'session' of … as it
 * is null` when `data` is null — which happens on some auth error paths
 * even though the promise resolved. The panel's `loadMessages` had no
 * try/catch either, so the throw skipped `setLoading(false)` and stranded
 * the panel on its spinner with no error message and no recovery: the 12s
 * poller simply re-entered the same throwing path.
 *
 * Two layers of coverage:
 *
 *   1. Real unit tests of `readSessionUserId`, the pure helper that now
 *      reads the session defensively — including the exact null-`data`
 *      shape that used to throw.
 *   2. Static guards that the throw-containment wiring is present in both
 *      the lib and the panel, with a vacuity meta-test proving each guard
 *      can actually fail.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { readSessionUserId } from "./lobbyChat";

// ---------------------------------------------------------------------------
// readSessionUserId — the shape that used to throw
// ---------------------------------------------------------------------------

test("reads the user id from a normal signed-in session", () => {
  assert.equal(
    readSessionUserId({ data: { session: { user: { id: "user-1" } } } }),
    "user-1"
  );
});

test("null data does not throw — this is the exact bug shape", () => {
  // `const { data: { session } } = ...` threw a TypeError here, escaped
  // `fetchLobbyMessages`, and hung the panel forever.
  assert.doesNotThrow(() => readSessionUserId({ data: null }));
  assert.equal(readSessionUserId({ data: null }), null);
});

test("anonymous session (null session) reads as no viewer", () => {
  // Not an error: chat renders for signed-out viewers, just without
  // `mine` flags. RLS limits reads to authenticated users anyway.
  assert.equal(readSessionUserId({ data: { session: null } }), null);
});

test("missing user, missing id, and non-string id all read as null", () => {
  assert.equal(readSessionUserId({ data: { session: {} } }), null);
  assert.equal(readSessionUserId({ data: { session: { user: {} } } }), null);
  assert.equal(
    readSessionUserId({ data: { session: { user: { id: 42 } } } }),
    null
  );
});

test("an empty-string id reads as null rather than matching every row", () => {
  // `mine` is computed as `row.user_id === viewerId`; an empty string must
  // not become a viewer identity.
  assert.equal(
    readSessionUserId({ data: { session: { user: { id: "" } } } }),
    null
  );
});

test("junk inputs do not throw", () => {
  for (const junk of [null, undefined, 0, "", "nope", [], true]) {
    assert.doesNotThrow(
      () => readSessionUserId(junk),
      `threw on ${JSON.stringify(junk)}`
    );
    assert.equal(readSessionUserId(junk), null);
  }
});

// ---------------------------------------------------------------------------
// Static guards on throw containment
// ---------------------------------------------------------------------------

const LIB_PATH = path.join(__dirname, "lobbyChat.ts");
const PANEL_PATH = path.join(
  __dirname,
  "..",
  "..",
  "components",
  "lobby",
  "LobbyChatPanel.tsx"
);

/**
 * Strip comments before asserting on source.
 *
 * These files document the very construct this suite bans — the doc
 * comment on `readSessionUserId` quotes the throwing destructure as the
 * example of what not to do. Matching raw source would therefore flag the
 * explanation as the defect. Earlier source-guard suites in this repo hit
 * exactly this and fixed it the same way.
 *
 * Conservative on purpose: block comments are removed, and line comments
 * only when the line is entirely a comment. That avoids mangling a `//`
 * inside a string literal such as a URL.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      return !t.startsWith("//") && !t.startsWith("*");
    })
    .join("\n");
}

const libSource = readFileSync(LIB_PATH, "utf8");
const panelSource = readFileSync(PANEL_PATH, "utf8");
const libCode = stripComments(libSource);
const panelCode = stripComments(panelSource);

test("neither lib function destructures the session result inline again", () => {
  // The original throwing construct. Guard against reintroduction.
  // Asserted against comment-stripped code: the doc comment on
  // `readSessionUserId` quotes this construct deliberately.
  assert.doesNotMatch(
    libCode,
    /data:\s*\{\s*session\s*\}/,
    "inline `data: { session }` destructuring throws when data is null — " +
      "use readSessionUserId instead"
  );
});

test("the comment stripper actually removes the documented example", () => {
  // Proves the test above is meaningful rather than accidentally passing:
  // the banned construct IS present in the raw file (in prose) and is NOT
  // present after stripping.
  assert.match(
    libSource,
    /data:\s*\{\s*session\s*\}/,
    "expected the doc comment to quote the banned construct"
  );
  assert.doesNotMatch(libCode, /data:\s*\{\s*session\s*\}/);
});

test("both lib entry points contain a catch", () => {
  // Two exported async entry points, each must contain the throw.
  const catches = libCode.match(/\}\s*catch\s*\(/g) ?? [];
  assert.ok(
    catches.length >= 2,
    `expected a catch in both fetchLobbyMessages and sendLobbyMessage, ` +
      `found ${catches.length}`
  );
});

test("the panel clears its loading state in a finally", () => {
  assert.match(
    panelCode,
    /finally\s*\{[^}]*setLoading\(false\)/,
    "without setLoading(false) in a finally, a rejection leaves the panel " +
      "stuck on its spinner forever"
  );
});

test("the panel no longer has an unguarded await of the fetch", () => {
  // `const result = await fetchLobbyMessages();` must sit inside a try.
  const idx = panelCode.indexOf("await fetchLobbyMessages()");
  assert.ok(idx > 0, "panel must still load messages");

  const before = panelCode.slice(0, idx);
  const lastTry = before.lastIndexOf("try {");
  const lastFinally = before.lastIndexOf("finally");

  assert.ok(
    lastTry > lastFinally,
    "the fetch await must be inside a try block"
  );
});

// ---------------------------------------------------------------------------
// Vacuity check — each guard must be able to fail
// ---------------------------------------------------------------------------

test("meta: guards fail when their target is removed", () => {
  // finally-clears-loading
  const noFinally = panelCode.replace(
    /finally\s*\{[\s\S]*?\n    \}/,
    "finally { }"
  );
  assert.doesNotMatch(
    noFinally,
    /finally\s*\{[^}]*setLoading\(false\)/,
    "the finally guard is vacuous"
  );

  // lib catches
  const noCatch = libCode.replace(/\}\s*catch\s*\(/g, "} ignore(");
  assert.ok(
    (noCatch.match(/\}\s*catch\s*\(/g) ?? []).length === 0,
    "the catch guard is vacuous"
  );

  // inline-destructure ban: it must actually detect the bad pattern
  assert.match(
    "const { data: { session } } = await x();",
    /data:\s*\{\s*session\s*\}/,
    "the inline-destructure ban cannot detect the construct it bans"
  );
});
