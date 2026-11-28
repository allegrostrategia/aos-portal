"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import {
  assignReportTeamMember,
  endReportClientAccess,
  restoreReportClientAccess,
  saveReportSections,
  saveWorkspaceSettings,
  sendReportClientInvitation,
  setUpReportClient,
  type EndAccessState,
  type ReportInviteState,
} from "@/lib/admin/report-users";

/**
 * Setting a client up — and not inviting them (Nina, 27 November).
 *
 * This form used to send the invitation as it created the workspace, so
 * the first email a client ever got from aOS arrived before there was
 * anything in their report to read. It now creates the workspace only;
 * the invitation is a button on their card, pressed when their figures
 * are in.
 *
 * Which is why there is no email field hint about the invitation and the
 * button says what it does. The one thing this screen must not do is
 * look like it sends something.
 */
export function NewClientForm() {
  const [state, action] = useActionState<ReportInviteState, FormData>(
    setUpReportClient,
    null,
  );

  // Which kind is selected decides whether the end-date field exists at all.
  // The first version showed it always, labelled "Chiarezza only", and the
  // action then refused any submission that had something in it — which on
  // 30 September left Dom on a form he could not get past, with an error
  // about a field he had not meant to fill. A field that does not apply is
  // not rendered; the same rule §13 sets for the client switcher.
  const [kind, setKind] = useState<"retainer" | "chiarezza">("retainer");

  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Business name" name="business_name" required />
        <Field label="Contact name" name="display_name" required />
        <Field label="Email address" name="email" type="email" required />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="kind" className="text-small font-medium text-ink">
            Kind
          </label>
          <select
            id="kind"
            name="kind"
            value={kind}
            onChange={(event) =>
              setKind(event.target.value as "retainer" | "chiarezza")
            }
            className="w-full rounded-xl border border-ink/12 bg-cream-deep px-3.5 py-2.5 text-body text-ink outline-none focus:border-orange focus:bg-card focus:ring-2 focus:ring-orange/30"
          >
            <option value="retainer">Retainer client</option>
            <option value="chiarezza">Chiarezza attendee</option>
          </select>
        </div>
        <Field
          label="First month with figures"
          name="first_month"
          type="month"
          required
          hint="The earliest month you will enter data for."
        />
        {kind === "chiarezza" ? (
          <Field
            label="Access ends"
            name="access_end_date"
            type="month"
            required
            hint="Their login stops working after this month. Their data is kept."
          />
        ) : null}
      </div>

      <p className="text-caption text-ink/55">
        No email goes out and no login is created yet. You will get a
        &ldquo;Send invitation&rdquo; button on their card for that.
      </p>

      <Footer state={state} label="Set up client" />
    </form>
  );
}

/**
 * The second press of the two Nina asked for: the login and the email.
 *
 * Two presses, like ending and restoring access, and for the same reason
 * written out there: this one sends a real person the first thing they
 * ever receive from aOS and there is no recalling it. The question
 * carries the address and whether anything is published yet, which is
 * what she split the flow in two to be sure of.
 *
 * The address is deliberately NOT posted — the action reads it off the
 * workspace. A form in a list of every client is the last place to take
 * an email address from.
 */
export function SendInvitationForm({
  workspaceId,
  contactName,
  email,
}: {
  workspaceId: string;
  /** Shown here; the action still reads its own copy off the workspace. */
  contactName: string;
  email: string;
}) {
  const [state, action] = useActionState<ReportInviteState, FormData>(
    sendReportClientInvitation,
    null,
  );

  const confirming = Boolean(state?.needsConfirm);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <input type="hidden" name="confirm" value={confirming ? "1" : ""} />
      <p className="text-caption text-ink/55">
        {contactName} at {email} gets a login that opens on this report and
        shows no other part of aOS. Send it once their figures are in — they
        can sign in the moment it arrives.
      </p>
      <EndFooter
        state={state}
        confirming={confirming}
        labels={["Send invitation", "Yes, send the invitation"]}
        confirmTone="neutral"
      />
    </form>
  );
}

export function AssignTeamForm({ workspaceId }: { workspaceId: string }) {
  const [state, action] = useActionState<ReportInviteState, FormData>(
    assignReportTeamMember,
    null,
  );

  // See `fieldId` below: one of these per client card, so the ids have to
  // carry the client.
  const fieldId = (name: string) => `${workspaceId}-${name}`;

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Their name" name="display_name" id={fieldId("display_name")} required />
        <Field
          label="Their email address"
          name="email"
          id={fieldId("email")}
          type="email"
          required
        />
      </div>
      <p className="text-caption text-ink/55">
        They can enter and edit this client&rsquo;s figures and write notes. They
        cannot publish, and they will not see any other client.
      </p>
      <Footer state={state} label="Give them access" />
    </form>
  );
}

function Footer({ state, label }: { state: ReportInviteState; label: string }) {
  const { pending } = useFormStatus();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p
        aria-live="polite"
        className={`text-small ${state?.error ? "text-deep-red" : "text-ink/65"}`}
      >
        {pending ? "Working…" : (state?.error ?? state?.notice ?? "")}
      </p>
      <Button type="submit" variant="primary" disabled={pending}>
        {label}
      </Button>
    </div>
  );
}

/**
 * Correcting a client's details after the fact.
 *
 * The first month is the one that matters: set it to the month you created
 * them in and every completed month becomes unselectable, which is exactly
 * what happened to the first test client. It is admin-only in the database,
 * so this form is only rendered on a screen that already requires an admin.
 */
export function EditWorkspaceForm({
  workspaceId,
  businessName,
  currency,
  firstMonth,
  targetHourlyRate,
  contactName,
  pendingContact,
}: {
  workspaceId: string;
  businessName: string;
  currency: string;
  /** `YYYY-MM-DD`; the input wants `YYYY-MM`. */
  firstMonth: string;
  /** What an hour of their delivery ought to earn (§5.9). Null if unset. */
  targetHourlyRate: number | null;
  /**
   * The client contact's display name, or null when no client login exists
   * yet. Null means the field is not rendered at all, so the action knows
   * there was nothing to rename rather than reading an empty string as one.
   */
  contactName: string | null;
  /**
   * The contact an invitation has not gone to yet, or null once it has.
   *
   * Exclusive with `contactName` in practice and in the database —
   * `report_workspaces_pending_only_before_the_login`. Rendered because
   * otherwise a mistyped address at set-up could only be fixed in SQL,
   * and this form exists because that was true of the first month once.
   */
  pendingContact: { name: string; email: string } | null;
}) {
  const [state, action] = useActionState<ReportInviteState, FormData>(
    saveWorkspaceSettings,
    null,
  );

  /**
   * **The id carries the client, and the name does not.**
   *
   * One of these forms per card, on a screen that lists every client, so
   * `id="business_name"` was on the page once per client — and a
   * duplicate id makes every one of those labels point at the FIRST
   * card's input. Clicking "Currency" on the third client focused the
   * first client's box, and a screen reader read the same field out as
   * many times as there are clients. Exactly what the comment on
   * `Field`'s `id` prop was written about on 13 November, one screen
   * over; found here on 27 November by a browser test that could not
   * reach a field inside its own form.
   *
   * `name` stays as it is — that is what the action reads.
   */
  const fieldId = (name: string) => `${workspaceId}-${name}`;

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Business name"
          name="business_name"
          id={fieldId("business_name")}
          defaultValue={businessName}
          required
        />
        <Field
          label="Currency"
          name="currency"
          id={fieldId("currency")}
          defaultValue={currency}
          required
        />
        <Field
          label="First month with figures"
          name="first_month"
          id={fieldId("first_month")}
          type="month"
          defaultValue={firstMonth.slice(0, 7)}
          required
          hint="The earliest month the picker will offer."
        />
      </div>
      <Field
        label="Target hourly rate"
        name="target_hourly_rate"
        id={fieldId("target_hourly_rate")}
        type="number"
        defaultValue={targetHourlyRate === null ? "" : String(targetHourlyRate)}
        hint="Drawn as the dashed line on their effective hourly rate chart. Leave blank for none."
      />
      {contactName === null ? null : (
        <Field
          label="Client contact's name"
          name="contact_name"
          id={fieldId("contact_name")}
          defaultValue={contactName}
          required
          hint="How they are addressed in their report email, and what signs their replies."
        />
      )}
      {pendingContact === null ? null : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Client contact's name"
            name="pending_client_name"
            id={fieldId("pending_client_name")}
            defaultValue={pendingContact.name}
            required
            hint="Goes on their login when you invite them."
          />
          <Field
            label="Email address for the invitation"
            name="pending_client_email"
            id={fieldId("pending_client_email")}
            type="email"
            defaultValue={pendingContact.email}
            required
            hint="Where Send invitation will send it. Nothing has been sent yet."
          />
        </div>
      )}
      <Footer state={state} label="Save details" />
    </form>
  );
}

/**
 * Ending a retainer client's access.
 *
 * Two presses: the server refuses the first and says what will happen, the
 * second carries `confirm`. The step is server state, the same as publishing a
 * month out of order — a `useState` version works only once the page has
 * hydrated, and the first click would end a real client's access.
 *
 * Its own button tone, because this is the one control on the screen that
 * takes something away. Everything else here adds a client, a name or an
 * assignment.
 */
export function EndAccessForm({
  workspaceId,
  userId,
  businessName,
  contactName,
}: {
  workspaceId: string;
  userId: string;
  businessName: string;
  /** How the client contact is named on their grant, for the warning. */
  contactName: string;
}) {
  const [state, action] = useActionState<EndAccessState, FormData>(
    endReportClientAccess,
    null,
  );

  const confirming = Boolean(state?.needsConfirm);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <input type="hidden" name="user_id" value={userId} />
      <input type="hidden" name="business_name" value={businessName} />
      <input type="hidden" name="contact_name" value={contactName} />
      <input type="hidden" name="confirm" value={confirming ? "1" : ""} />
      <p className="text-caption text-ink/55">
        Their login stops opening this report. Nothing is deleted — every month,
        figure, note and reply stays, and stays readable to you. Use this when a
        retainer ends, not to correct a mistake.
      </p>
      <EndFooter state={state} confirming={confirming} />
    </form>
  );
}

export function RestoreAccessForm({
  workspaceId,
  userId,
  businessName,
  contactName,
}: {
  workspaceId: string;
  userId: string;
  businessName: string;
  /** How the client contact is named on their grant, for the warning. */
  contactName: string;
}) {
  const [state, action] = useActionState<EndAccessState, FormData>(
    restoreReportClientAccess,
    null,
  );

  const confirming = Boolean(state?.needsConfirm);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <input type="hidden" name="user_id" value={userId} />
      <input type="hidden" name="business_name" value={businessName} />
      <input type="hidden" name="contact_name" value={contactName} />
      <input type="hidden" name="confirm" value={confirming ? "1" : ""} />
      <p className="text-caption text-ink/55">
        Their login opens this report again, with every month it already holds.
        It is the same grant they had, so nothing has to be set up twice — and
        both the ending and this are kept on the record.
      </p>
      <EndFooter
        state={state}
        confirming={confirming}
        labels={["Restore their access", "Yes, restore their access"]}
        confirmTone="neutral"
      />
    </form>
  );
}

function EndFooter({
  state,
  confirming,
  labels = ["End their access", "Yes, end their access"],
  confirmTone = "warning",
}: {
  state: EndAccessState;
  confirming: boolean;
  /** [resting, confirming] — the only thing the two forms differ in. */
  labels?: [string, string];
  /**
   * How the question before the second press reads.
   *
   * `error` carries two different things: something that went wrong, and the
   * question asked before the second press. Red is right for the first, and
   * right for ending — that one is not undoable from this screen. It is wrong
   * for restoring, where it puts the colour of a problem on a sentence saying
   * something good is about to happen. Dom, 30 October.
   *
   * A real error stays red either way: this only softens `needsConfirm`.
   */
  confirmTone?: "warning" | "neutral";
}) {
  const { pending } = useFormStatus();
  const asking = Boolean(state?.needsConfirm) && confirmTone === "neutral";
  const messageTone = !state?.error
    ? "text-ink/65"
    : asking
      ? "text-ink/80"
      : "text-deep-red";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p aria-live="polite" className={`text-small ${messageTone}`}>
        {pending ? "Working\u2026" : (state?.error ?? state?.notice ?? "")}
      </p>
      <Button type="submit" variant="secondary" disabled={pending}>
        {confirming ? labels[1] : labels[0]}
      </Button>
    </div>
  );
}

/**
 * What a client's report is made of (Nina, 27 November).
 *
 * Nine tick boxes, all on until somebody says otherwise, on the card of
 * the client they belong to. A section turned off disappears from their
 * report rather than standing empty — and keeps every figure in it, so
 * this is a choice about what they are shown, never about what is kept.
 *
 * **Its own form, not three more fields on the one above.**
 * `saveWorkspaceSettings` has early refusals in it — a first month
 * moved past existing figures is the one that matters — and a save
 * stopped by one of those would have silently dropped the sections with
 * it. Two forms, two answers, and neither can lose the other's work.
 *
 * No `id` on these inputs, and none needed: each box is wrapped in its
 * own label. The sibling forms on this screen had to be given ids
 * carrying the workspace, because one of this page's cards per client
 * meant `id="business_name"` appeared as many times as there are
 * clients — see `fieldId` above.
 */
export function ClientSectionsForm({
  workspaceId,
  categories,
  hidden,
}: {
  workspaceId: string;
  categories: { key: string; label: string }[];
  hidden: string[];
}) {
  const [state, action] = useActionState<ReportInviteState, FormData>(
    saveReportSections,
    null,
  );

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <p className="text-caption text-ink/55">
        Untick anything this client does not get. It disappears from their
        report and from what anyone is asked to fill in — nothing is deleted,
        and ticking it again brings every figure back exactly as it was.
      </p>
      <ul className="grid gap-x-6 sm:grid-cols-2">
        {categories.map((category) => (
          <li key={category.key}>
            <label className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 transition hover:bg-cream-deep">
              {/* What is shown is sent: an unticked checkbox sends
                  nothing, so reading "hidden" off absent boxes could not
                  tell one from a field that was never rendered. */}
              <input
                type="checkbox"
                name="shown"
                value={category.key}
                defaultChecked={!hidden.includes(category.key)}
                className="size-4 accent-orange"
              />
              <span className="text-body text-ink">{category.label}</span>
            </label>
          </li>
        ))}
      </ul>
      <Footer state={state} label="Save the sections" />
    </form>
  );
}
