# Workflow & Worklist v2 API (simplified schema)

The backend for the Workflow Studio frontend in `C:\work\updatedWorkflows`. It
implements *Workflow & Worklist: Simplified Schema (v2 Redesign)* (design doc 4)
for icorev5: `api/v2` plus the icoreDB DDL.

The code is built from `C:\work\workflows\workflow_new_version`, which
implemented an earlier draft of the design, and keeps its icorev5 layout. Each
file drops into the same relative path under `C:\work\icorev5`.

## What changed from the reference

| Design 4 rule | Implementation |
|---|---|
| A workflow governs one entity: `workflow.entity_name` | Required on `POST /workflows`. `PUT` may change it only while there are no assignments; otherwise it returns 409 `INVALID_STATE`. Import can override it. |
| Assignments, worklists and fields carry no `entity_name` | These columns are dropped. Everything resolves through `workflow_id`. |
| `worklist_field` has no `study_id`; adds `display_name` and `is_visible` | One field list serves every study. The records `SELECT` uses visible fields only. Accepted filter keys come from `is_filter`, so a hidden field can still be a filter. Sorting is allowed on visible, available columns only. |
| `worklist_filter.role_id` (NULL = every role) | A caller gets the all-roles rows plus the rows for their own role. `NOT_EQ` must apply to every role: enforced by `ck_worklist_filter_not_eq_all_roles` and by validation. A filter for a role that cannot open the queue is refused. The unique key is a coalescing index. |
| Collision rule is (study, `workflow.entity_name`, status attribute) | It spans two tables, so `POST /assignments` checks it under `pg_advisory_xact_lock(study_id)`. |
| Status-attribute pickers are workflow-scoped | The endpoints are `GET` and `POST /workflows/:id/status-attributes`. |
| `statusAttributeName` is immutable once used; rebind by deleting and recreating | The reference's `PUT /assignments/:id` is removed. |
| Removal is refused while records hold a status | Still the default — but a transition always lands on a status (`to_status_id` is NOT NULL), so nothing takes a record out of a workflow and the assignment would lock for good. `DELETE /assignments/:id` therefore takes `releaseRecords: true`, which soft-deletes those records' status rows in the same transaction (the guard allows it: neither `attribute_name` nor `attribute_value` changes), answers with `released`, and leaves the old values in `aud_<entity>_attribute_value`. The records become entry candidates again. |
| A record enters the workflow through an entry transition | Deploy and assign write no records. The reference back-filled every record at deploy time. |
| A status attribute is shown by name | This also works for **another** workflow's status attribute used as a column. That column is filtered by its own workflow's status names. |
| The queue always has a status column | It is not authored as a `worklist_field`: the field list is one per workflow while the status attribute is per study, so a field row could only ever name one study's attribute and would read "not defined for this study" everywhere else. `/records`, `/records/:id`, `/entry-candidates` and the worklist detail each return `statusColumn: { attributeName, displayName }` for the study in hand, taking the label from that study's `study_attribute.display_name`. |

Other fixes:

- **A status attribute that already holds values from another workflow.** The
  attribute on an icorev5 record often carries a `workflow_status_id` written
  by whatever governed it before (the v2 DDL replaces the workflow tables, not
  the values on the records). A value that is not a status of the governing
  workflow now means *not in this workflow*, consistently in three places: the
  record is offered as an entry candidate, the entry transition takes it
  (updating the row in place, so the audit trail keeps the old value), and it
  does not count towards the assignment's `recordCount`. Before, "in the
  workflow" meant "has any value at all", which left every such record in
  limbo — in no queue, offered by no entry, and locking its assignment.

- `GET /workflows/:id/candidate-studies` lists the studies the workflow's
  entity actually reaches — records resolve to them through that entity's study
  join graph (`helperFunction.buildStudyFilterClause`), or they declare
  attributes on it — with a record count each and the attribute claiming any
  already assigned. The assignment picker offers those instead of every study
  in the instance: on a real icorev5, `case_sample` reaches 1 study of 122 and
  `subject` 7, and assigning any of the rest produces a queue that can never
  have a row. This replaces the dev-only `/_dev/studies` list, which is gone.
- `GET /workflows/entities` serves the entity registry (`entityRegistry.ENTITIES`)
  with each entity's ENTITY_COLUMN whitelist and whether this database carries
  its record table. The frontend's anchor picker reads it instead of repeating
  the list, so it cannot offer a name `POST /workflows` would reject.
- A worklist's `worklistType` is fixed at its first save: a stored worklist that changes it is refused with 409 `WORKLIST_TYPE_IMMUTABLE`, naming each worklist and its stored type. SYSTEM stores the fields and row filters it generates a query from and CUSTOM stores neither, so a swap would strand what is under the worklist or leave it with nothing to show. Remove it and add a new one of the other type.
- Deleting a workflow now also soft-deletes its `worklist_filter` rows. The reference missed them.
- `created_by`, `date_created`, `modified_by` and `date_modified` are valid `ENTITY_COLUMN`s on every entity. The §4 Lab Tech filter (`created_by EQ CURRENT_USER_NAME`) needs this.
- The dev server looks up the caller's real `user_master_id`, so `CURRENT_USER_ID` filters work. The reference hard-coded it to 1.
- The OpenAPI specs come from `tools/generate_specs.js`, not hand-written JSON. The dev server validates requests and responses against them, as icorev5 does.

## Layout

| Path | Purpose |
|---|---|
| `api/v2/routes/{workflows,worklists}.js` | Admin family `/api/v2/workflows/*` and end-user family `/api/v2/worklists/*` |
| `api/v2/services/workflow/workflowDocument.js` | Pure document logic: normalise, validate, replace-set diff, portability. Unit-tested. |
| `api/v2/services/workflow/{workflows,worklists}.js` | Admin service, and the runtime (access → scope → queue → narrowing) |
| `api/v2/models/workflow/*.js` | SQL. All values are bound; the only interpolated identifiers come from `entityRegistry` and the column whitelist. |
| `api/v2/utils/{workflowErrors,worklistHelper}.js` | Error factories, and the CUSTOM handler registry (empty, as §8 ships it) |
| `api/v2/specs/*.json` | Generated by `npm run specs` |
| `devserver/reference.js` | Dev-only `/_dev/roles` and `/_dev/identities`. **Dev only.** |
| `icoreDB/INDX_all/workflow_v2_*.sql` | Tables, triggers, constraints and indexes (generated by `npm run ddl`), plus the status-attribute write guard |
| `icoreDB/INDX_all/seed_workflow.sql` | Draft seed workflows, now with `entity_name` |
| `devserver/` | Dev server, DB setup, platform stand-in schema, §4 sample data and seed. **Dev only.** |
| `test/unit`, `test/integration` | Mocha suites: 29 unit tests, and 29 tests running the §4 walkthrough over HTTP |

## Running it

Needs Node 18+, PostgreSQL at localhost:5432 (postgres/postgres by default), and an icorev5 checkout at `C:\work\icorev5`. Override the checkout location with `ICOREV5`.

```
npm install
npm start                 # http://localhost:4000/api/v2, against workflow_v2_icore
npm test                  # unit tests
npm run test:integration  # §4 walkthrough against workflow_v2_dev (re-runnable)
```

The default database is **`workflow_v2_icore`**: an icorev5 copy with the v2
workflow schema already installed, so the studio authors workflows over the
real studies, roles, users and records. Its workflow tables start empty.

The self-contained sandbox with the §4 sample data is `workflow_v2_dev`, and
building it is a `DB_NAME` away:

```
DB_NAME=workflow_v2_dev npm run db:reset   # platform stand-in + workflow DDL
DB_NAME=workflow_v2_dev npm run seed       # §4 sample data, through the API
DB_NAME=workflow_v2_dev npm start
```

**Point the frontend at it.** In `updatedWorkflows`, set `VITE_USE_MOCK=false`. Leave `DEV_API_URL` at its default, `http://localhost:4000`. The studio's identity switcher, role pickers and study picker all read from the running database, so they follow whichever one `DB_NAME` names:

| | `workflow_v2_icore` | `workflow_v2_dev` |
|---|---|---|
| Identities (`/_dev/identities`) | 42 real (role, user) pairs; `admin@indx.ai` holds role 1 `ICORE_ADMIN` in both | the 7 seeded personas (Workflow Admin, Image Reviewer, Analyst, QC Lead, Senior Analyst, Lab Tech, Consent Officer) |
| Roles (`/_dev/roles`) | the 11 active icorev5 roles | the 7 seeded ones |
| Studies (`/workflows/:id/candidate-studies`) | the 120 that hold `storage` | 4 |

Role 1 is the workflow admin in both, so `ADMIN_ROLE_IDS` needs no change.

**Reference lists for the studio.** The frontend hard-codes nothing it offers.
Entities come from the spec'd `GET /workflows/entities`; roles and the dev
switcher's identities come from `/api/v2/_dev/roles` and
`/api/v2/_dev/identities`, which sit beside `/api/v2/_dev/studies` — outside
the spec, ahead of the validator, dev only. They exist because the workflow API
validates role names and user names but lists neither: in icorev5 both come
from the BL layer and the session. `user_role` (dev schema) holds the pairs the
identity switcher offers; it is a stand-in, not part of the icoreDB deliverable.

**Auth on the dev server.** The `x-role-id` and `x-user` headers stand in for the JWT. `/workflows/*` is limited to `ADMIN_ROLE_IDS` (default `1`), as a stand-in for the `api_acl` rows.

**The two databases.**

| `DB_NAME` | What it is |
|---|---|
| `workflow_v2_icore` (default) | An icorev5 copy carrying the v2 workflow schema: 199 studies, 55 roles, 140k storage records, and no workflows until you author them. The entity registry reports every entity as available here, because every record table exists. |
| `workflow_v2_dev` | Self-contained sandbox. `devserver/dev_schema.sql` recreates just the platform tables the workflow schema needs, with `storage` records only, and `npm run seed` fills in the §4 sample data. What the integration suite runs against — it pins `DB_NAME` itself, so it never follows the default. |

`setup-db.js` installs the platform stand-in only when the database has no
`study` table, which is how an icorev5 copy gets the workflow DDL and nothing
else.

**The destructive scripts are fenced off from the icorev5 copy.** `db:reset`
drops only a `workflow_v2*_dev` database, and `seed` refuses to insert the §4
sample data (fixed study, role and user ids, which collide with real rows)
anywhere else. Both take an explicit override — `--force-drop`, `--force` — and
neither should be pointed at `workflow_v2_icore`: the schema would come back,
the 22 GB of data would not.

> **Warning:** the DDL drops an earlier workflow schema, including the reference's, along with its rows. Running it against `icorev5local` would break the reference dev server.

## Lifecycle

```
Draft ──deploy────> Active
       Active   ──deactivate──> Inactive   (pause)
       Inactive ──activate────> Active     (resume)
       Active | Inactive ──retire──> Retired
```

`Inactive` is a reversible pause. `RUNTIME_STATES` in `models/workflow/worklistRuntime.js` excludes it, which is what makes the pause total in one place: the workflow's worklists leave `GET /worklists`, opening one returns **409** `WORKFLOW_INACTIVE`, auto-entry stops, and no transition can run — on records in flight or not. No record row is touched, so resuming restores the same queues with the same contents. The document stays editable while paused, so resuming re-validates it like a deploy.

`Retired` stays the one-way end: its in-flight records keep moving, but the document is read-only and nothing new enters. A paused workflow can be retired without being resumed first.

`POST /workflows/{id}/deploy` keeps its original path; only the state it writes was renamed from `Deployed` to `Active`.

**Seeded state** (workflow 1 matches §4):

- Studies 3, 5 and 9 have records at every status:
  - 3007, 3008 and 5004 have not entered the workflow, so they are entry candidates.
  - Study 9 has no `scan_date`; only study 5 has `biopsy_site`.
  - 3005 was actioned by `ana.analyst`, so segregation of duties hides it from her.
- Workflow 2, *Consent Review*, runs over the same study 3 images.
- Workflow 3 is a Draft imported on `case_sample`.

## Integration into icorev5

1. **DB**
   - Add the `workflow_v2_*.sql` files to `install.sql`, after their `icore_*` counterparts, with `status_guard` after the indexes.
   - Replace `seed_workflow.sql`.
   - On a database that predates the `Active`/`Inactive` lifecycle, run `workflow_v2_active_inactive_state_migration.sql` **before** starting the new API — see *Lifecycle* below. The icorev5 equivalent is `icoreDB/Patched/Patch-40`.
   - Ask the DB team for an index on `(attribute_name, attribute_value) WHERE is_deleted = 0` on every governed `<entity>_attribute_value` table.
2. **API**
   - Copy `api/` over.
   - Delete the retired `worklistMappings` and `worklistRecords` routes, specs, services and models (the reference README lists them).
   - Add the generated specs to the spec bundle.
3. **ACL**
   - `/workflows` goes to the workflow-admin role.
   - `/worklists` goes to end-user roles, with **w**: they POST transitions.
4. **Tests**: copy `test/unit` and run it from icorev5's mocha.
5. **`icore_bl`**: pass-throughs for the endpoints above.
   - Note the moved status-attribute paths.
   - `PUT /assignments/:id` no longer exists.

## Known gaps

- **Trusted write path for `actioned_by`.** §10.1 requires the attribute a segregation-of-duties filter reads to be written by a trusted path. Nothing writes it yet; the seed sets it directly. Before relying on the control, decide who writes it, and either extend the DB guard to it or write it inside the transition.
- **Approval.** `requiresApproval` is a confirmation step (`confirm: true`). No second-person approval flow is specified, so none is built.
- **Not built.** CUSTOM handlers (the registry is empty), cross-entity columns (§10.2), versioned revisions (§10.3) and per-study field overrides (§10.5). A CUSTOM worklist therefore saves with `handlerName` null — the admin UI no longer asks for one — and is refused at runtime (**501**) until a handler is wired up. `workflow_v2_custom_handler_optional_migration.sql` relaxes `ck_wkl_type_handler` for databases created before that.
- **Postman.** The reference's Postman collections targeted the old shapes and were not carried over. The integration suite covers the same ground.
