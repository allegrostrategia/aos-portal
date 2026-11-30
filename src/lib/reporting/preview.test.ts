import assert from "node:assert/strict";
import { test } from "node:test";

import { PREVIEW_ON, previewName, previewNote, previewing } from "./preview.ts";

/**
 * "Preview as client" — the decision, and nothing else.
 *
 * What preview *does* is the context's job and is tested against a real
 * database in `supabase/tests/report-preview.test.mjs`. This file holds
 * the three questions that are pure: may this request preview, whose
 * name goes on the banner, and what a self-serve client's banner has to
 * admit.
 *
 * The one worth having is the second group. `?preview=1` is a URL
 * parameter, which means anybody can type it — so "admin only" has to be
 * a rule and not an affordance.
 */

const ADMIN = { isAdmin: true, kind: "retainer" as const, asked: PREVIEW_ON };

test("an admin asking for a client's report gets a preview", () => {
  assert.equal(previewing(ADMIN), true);
  assert.equal(previewing({ ...ADMIN, kind: "chiarezza" }), true);
});

test("and without the parameter, nobody does", () => {
  assert.equal(previewing({ ...ADMIN, asked: undefined }), false);
  assert.equal(previewing({ ...ADMIN, asked: null }), false);
  assert.equal(previewing({ ...ADMIN, asked: "" }), false);
});

test("a value that is not the one we set is not a preview", () => {
  // `?preview=true`, `?preview=0`, `?preview=yes` — a bookmark somebody
  // hand-edited. Exactly "1" or nothing, so there is one state and not a
  // family of near-misses that each behave slightly differently.
  for (const asked of ["true", "0", "yes", "on", "1 ", "01"]) {
    assert.equal(previewing({ ...ADMIN, asked }), false, `?preview=${asked}`);
  }
});

test("a client typing it into their own URL changes nothing", () => {
  // The whole reason this is a function and not a `searchParams.preview`
  // read at the call site. A retainer client already sees the client's
  // view, so this is not a leak — but a Chiarezza attendee, who edits
  // their own figures, would have talked their own entry controls away.
  assert.equal(previewing({ ...ADMIN, isAdmin: false }), false);
  assert.equal(previewing({ ...ADMIN, isAdmin: false, kind: "chiarezza" }), false);
});

test("a team member does not get one either", () => {
  // Elize reads every client's report as it is. What she cannot do is
  // publish, and preview is the check made before publishing.
  assert.equal(previewing({ ...ADMIN, isAdmin: false, kind: "retainer" }), false);
});

test("a member's workspace is never previewed, even by an admin", () => {
  // There is no second person in it: a member enters their own figures
  // and chooses their own sections. A preview would show Nina a screen
  // with the member's own controls stripped out, which is not what the
  // member sees — and a preview that lies is worse than none.
  assert.equal(previewing({ ...ADMIN, kind: "aos_member" }), false);
});

// ---------------------------------------------------------------------------
// Whose name goes on it
// ---------------------------------------------------------------------------

test("the person who reads the report, when there is one", () => {
  assert.equal(
    previewName({ clientName: "Bella", pendingName: "B. Hart", businessName: "Northwind" }),
    "Bella",
  );
});

test("the person about to, when there is not", () => {
  // "Before inviting them" is the moment Nina asked for this, and a
  // client with no login yet has no grant and therefore no display name.
  assert.equal(
    previewName({ clientName: null, pendingName: "B. Hart", businessName: "Northwind" }),
    "B. Hart",
  );
});

test("and the business, when there is nobody at all", () => {
  assert.equal(
    previewName({ clientName: null, pendingName: null, businessName: "Northwind" }),
    "Northwind",
  );
});

test("a name that is only spaces is not a name", () => {
  // `pending_client_name` has a non-empty check on it, but the grant's
  // display name is typed by whoever sent the invitation. "Previewing as
  // . This is what they see." is the sentence this prevents.
  assert.equal(
    previewName({ clientName: "   ", pendingName: "\t\n", businessName: "Northwind" }),
    "Northwind",
  );
});

// ---------------------------------------------------------------------------
// What the banner has to admit
// ---------------------------------------------------------------------------

test("a retainer's preview is the whole truth, so it says nothing extra", () => {
  assert.equal(previewNote("retainer"), null);
});

test("a self-serve client's preview says what it cannot show", () => {
  // They enter their own figures, so their real screens carry entry
  // controls a read-only preview has taken away. Without this line Nina
  // would reasonably conclude they have no way to fill anything in.
  const note = previewNote("chiarezza");
  assert.ok(note && /entry screens/.test(note), note ?? "nothing said");
});
