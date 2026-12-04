# Workflow Studio — v2 schema frontend

The Workflow Studio and worklist UI, rebuilt on the simplified schema in
*Workflow & Worklist — Simplified Schema (v2 Redesign)*. It started as a copy of
`C:\work\workflows\workflow_new_version_frontend` and uses the same stack
(React 18, TypeScript, Vite 6, Tailwind 3, shadcn/Radix, Zustand, axios,
Vitest).

## Running it

```
npm install
npm run dev        # http://localhost:5174
npm test           # 140 tests
npm run build
```

## The backend

`.env` sets `VITE_USE_MOCK=false`, so every `/api/v2` call goes through the
Vite proxy to `DEV_API_URL` (default `http://localhost:4000`) — the v2 API in
`C:\work\updatedWorkflowsAPI`. Bring it up first:

```
cd C:\work\updatedWorkflowsAPI
npm install
npm start                 # http://localhost:4000/api/v2
```

That serves **`workflow_v2_icore`**, an icorev5 copy carrying the v2 workflow
schema — real studies, roles, users and records, with no workflows until you
author them. For the design doc's §4 sample data instead, build the sandbox
once and point the server at it:

```
DB_NAME=workflow_v2_dev npm run db:reset
DB_NAME=workflow_v2_dev npm run seed
DB_NAME=workflow_v2_dev npm start
```

Either way the studio's pickers follow the database, since none of those lists
live in this app. It needs PostgreSQL on localhost:5432 and an icorev5 checkout
at Per-machine overrides (a different port or host) go in `.env.local`; see
`.env.local.example`.

Set `VITE_USE_MOCK=true` to work without it. Every `/api/v2` call is then
answered in the browser by `src/mock`, seeded with the same §4 sample data, the
header shows a **Mock API** badge plus a reset button that restores the seed,
and mock state is kept in localStorage.

## Nothing is hard-coded

Every list the UI offers is fetched. There is no entity list, role list or
identity list compiled into the app, and no `VITE_*` variable carrying one:

| List | Endpoint | Notes |
|---|---|---|
| Entities a workflow can govern | `GET /api/v2/workflows/entities` | The server's own registry — the one `POST /workflows` validates against — with the ENTITY_COLUMN whitelist and `isAvailable`, which is false where this environment carries no records of the entity. Read through `store/referenceStore.ts` (`useEntities`). |
| Role names for the pickers | `VITE_ROLES_URL`, default `/api/v2/_dev/roles` | The workflow API validates role names against the live `role` table but lists it nowhere; icorev5 serves roles from the BL layer. `useRoles()` unions in the names the loaded document already references, so a role the endpoint stops returning does not vanish from the document using it. |
| Studies for the assignment picker | `GET /api/v2/workflows/:id/candidate-studies` | Only the studies the workflow's entity reaches, with a record count each and a flag on the ones already assigned. Whether `storage` or `case_sample` exists in a study is a question about that entity's join graph, so the server answers it; there is no studies URL to configure any more. |
| Dev identities for the header switcher | `VITE_IDENTITIES_URL`, default `/api/v2/_dev/identities` | The `(role, user)` pairs the dev database holds (`user_role`). Fetched when the dialog opens. A real deployment takes the identity from the session and the switcher goes away. |

Each is loaded once and shared; a failure degrades rather than falls back to a
guess — the entity picker says it could not load the registry instead of
offering entities the server might reject, and the role picker still accepts a
typed name, which the server validates on save.

### Demo identities

Use the role switcher in the header; it offers whatever the database holds.
Against the `workflow_v2_dev` sandbox those are the §4 personas below — row
filters bind to the user, so each preset carries one:

| Preset (from `/_dev/identities`) | Sees |
|---|---|
| Workflow Admin (`admin@indx.ai`) | The studio (`/workflows/*` is admin-only) and no queues |
| Image Reviewer (`rita.reviewer`) | Image Reviewer Queue, only images assigned to them |
| QC Lead (`quinn.lead`) | The whole Image Reviewer Queue, unfiltered; can run *Enter workflow* |
| Lab Tech (`lee.tech`) | Only images they uploaded; view-only, with no transitions |
| Analyst (`ana.analyst`) | Analyst Action Queue: assigned to them, minus records they actioned |
| Senior Analyst (`sam.senior`) | Every assigned record, never the unassigned pool |

Against `workflow_v2_icore` the switcher lists the real (role, user) pairs
instead, and the studio starts with no workflows at all.

Seed (sandbox): workflow 1 *Single Image* runs on `storage` in studies 3, 5 and 9.
Workflow 2 *Consent Review* runs on the same study 3 / `storage` through
`consent_workflow_status`. Workflow 3 is a Draft copy on `case_sample`. Study
11 has `storage` attributes but no status attribute yet, which exercises the
"create attribute" path.

## The studio's UI

The studio wears icorev5_react's workflow UI (`C:\work\icorev5_react`,
`src/features/workflows`), so the two look and work the same:

- a **workflow rail** on the left — search, sort, state pills, one row per
  workflow — with the route (`/workflows/:id`) carrying the selection, and a
  card dashboard in the main pane while nothing is selected;
- three sections per workflow: **Overview** (the KPI strip, the visual builder,
  and the name/entity/description details), **Configure** (statuses, then
  transitions) and **Routing** (assigned studies, then worklists), each step in
  a guide-and-step card;
- the **visual builder** itself — `vb-canvas.ts`, `vb-geometry.ts`,
  `vb-config.ts` and `components/visual-builder.tsx` are that project's files,
  carried over as-is apart from two added props (`readOnly` for a Retired
  workflow, `showStage` because v2 has no stage column) and an import repoint.

What drives it is this app's v2 document model, not the old GraphQL one.
`vb-adapter.ts` is the join: the canvas wants statuses and transitions with
surrogate ids, the v2 document is name-keyed, so the adapter projects one onto
the other (id = index), derives the swimlane from `isInitial`/`isFinal`, and
folds every edit back through `document.ts`. Canvas edits change the draft; the
header's Save is still what writes it.

Two things the old UI had are deliberately not here: its **worklist mapping
editor** (v2 has no `worklist_mapping` — a worklist names its roles and its row
filters directly) and its **study × entity editor** (a v2 workflow governs one
entity, so an assignment is a study plus a status attribute). Its import/export
dialogs were replaced by this app's, which carry the v2 resolution report.
Entry transitions have no source node, so the canvas lists them beside itself
rather than drawing them.

## What changed from the previous frontend

| Schema change | UI |
|---|---|
| `workflow.entity_name` anchors everything | Chosen in the create dialog. Shown in the header. Editable in the Overview details card only until a study is assigned, then locked. Import can override it. |
| Assignments lose `entity_name` | The assign dialog asks for the study and status attribute only. The study list is scoped to the workflow's entity (`GET /workflows/:id/candidate-studies`) and shows how many records of it each study holds. Attribute candidates come from `GET /workflows/:id/status-attributes?studyId=`, and a new attribute can be defined in place (`POST /workflows/:id/status-attributes`). |
| `statusAttributeName` is immutable once records carry values | No edit action. Each row shows its record count and the attribute shows a lock. Removing an assignment whose records are in the workflow is offered, but behind a checkbox that says what it does: their status is cleared so they leave every queue and can enter again later. Nothing else takes a record out of a workflow. |
| Worklists lose `entity_name` | The per-worklist anchor picker is removed. Every queue is over the workflow's entity. |
| `worklist_field`: no `study_id`; adds `display_name`, `is_visible` | The **Fields** tab has a display-name box (placeholder shows the fallback) and independent Visible and Filter toggles. The filter type is read-only and derived from the data type. Hidden-but-filterable rows are greyed and marked *filter only*; rows with both toggles off are marked *inert*. Availability is shown as *n/m studies*. |
| `worklist_filter.role_id` | The **Row filters** tab gains an *Applies to* column. NOT_EQ is locked to *All roles* (`ck_worklist_filter_not_eq_all_roles`). A filter for a role that can't open the queue is refused, and is dropped when the role is removed. Roles left unfiltered while others are narrowed get flagged. |
| Runtime columns carry `isVisible` | The grid renders visible fields. Filter-only fields get their inputs in the filter panel. |
| The status attribute is per study, the field list per workflow | The queue's status column is built in rather than authored, and its header is the assigned attribute's display name for the study being shown — `image_status` in one study, `abbvie_demo_464_image_status` in the next, under the same worklist. The field picker marks those attributes *shown as the status column* so they are not added again as columns that only resolve for one study. |

The client-side mirror of these rules is in `src/features/workflows/document.ts`.

## The mock (`src/mock`)

- `db.ts`: tables shaped after the DDL, plus the seed and persistence.
- `server.ts`: one handler per §6 endpoint. The runtime computes the legal
  anchor set once (access → scope → queue → row filters, fail-closed,
  NOT_EQ as NOT EXISTS). The list, the counts, the single read and the
  transition endpoint all use it. Writes roll back on any refusal, and errors
  use the INDX envelope that `lib/apiError.ts` parses.
- `adapter.ts`: the axios adapter, reading identity from `x-user` /
  `x-role-id`.

Two shortcuts to know about:

- Moving a record to *Actionable* or *Not Actionable* in workflow 1 writes
  `actioned_by`. This stands in for the trusted write path §10.1 requires, and
  it is what makes the segregation-of-duties filter observable.
- The CUSTOM handler registry is empty, as §8 ships it.

`src/mock/__tests__/server.test.ts` runs the §4 walk-through against it.

## Gaps

- **The v2 API is not in icorev5 yet.** `C:\work\updatedWorkflowsAPI` runs it
  standalone on a dev database; folding it into icorev5 is the §8 rollout, and
  its README lists the steps. The wire types in `features/*/types.ts` follow
  the design's §6 shapes.
- **Endpoints the design implies but doesn't list.** The anchor entities, the
  role names and (for the dev switcher) the identities are all read from
  endpoints the design never specified — see "Nothing is hard-coded" above.
  The "create attribute" path is `POST /workflows/:id/status-attributes`.
- **Not built** (deferred in §10): per-study field overrides, cross-entity
  columns, versioned revisions, and CUSTOM handlers.
