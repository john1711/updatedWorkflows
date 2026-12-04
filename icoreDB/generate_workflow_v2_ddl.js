/*
 * Generates the workflow v2 DDL as standalone files (tables, triggers, constraints,
 * indexes) following the icore_*.sql conventions.
 * Usage: node generate_workflow_v2_ddl.js <out dir>   (e.g. icoreDB/INDX_all)
 */
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
if (!dir) throw new Error('usage: node generate_workflow_v2_ddl.js <out dir>');

const STD = [
  ['is_deleted', 'int', "not null default '0'"],
  ['change_reason_detail', 'text', 'null']
];

// [name, pk, abbrev, comment, columns]
const TABLES = [
  ['workflows', 'workflow_id', 'wf', 'Named workflow state machine over one anchor entity (the row grain of all its worklists)', [
    ['workflow_id', 'bigserial', 'not null'],
    ['workflow_name', 'text', 'not null'],
    ['entity_name', 'text', 'not null'],
    ['description', 'text', 'null'],
    ['workflow_state', 'text', "not null default 'Draft'"],
    ['version', 'int', "not null default '1'"]
  ]],
  ['workflow_status', 'workflow_status_id', 'wfs', 'Node (status) of a workflow state machine', [
    ['workflow_status_id', 'bigserial', 'not null'],
    ['workflow_id', 'bigint', 'not null'],
    ['status_name', 'text', 'not null'],
    ['status_stage', 'text', 'null'],
    ['sequence_order', 'int', 'not null'],
    ['is_initial', 'boolean', 'not null default false'],
    ['is_final', 'boolean', 'not null default false']
  ]],
  ['workflow_transition', 'workflow_transition_id', 'wft', 'Edge (transition) of a workflow state machine; from_status_id NULL = entry transition', [
    ['workflow_transition_id', 'bigserial', 'not null'],
    ['workflow_id', 'bigint', 'not null'],
    ['from_status_id', 'bigint', 'null'],
    ['to_status_id', 'bigint', 'not null'],
    ['transition_name', 'text', 'not null'],
    ['requires_approval', 'boolean', 'not null default false']
  ]],
  ['transition_role', 'transition_role_id', 'trr', 'Roles allowed to execute a workflow transition', [
    ['transition_role_id', 'bigserial', 'not null'],
    ['workflow_transition_id', 'bigint', 'not null'],
    ['role_id', 'bigint', 'not null']
  ]],
  ['workflow_assignment', 'workflow_assignment_id', 'wfa', 'Binds a workflow to a study and names the EAV attribute of workflow.entity_name holding record status', [
    ['workflow_assignment_id', 'bigserial', 'not null'],
    ['workflow_id', 'bigint', 'not null'],
    ['study_id', 'bigint', 'not null'],
    ['status_attribute_name', 'text', 'not null']
  ]],
  ['worklist', 'worklist_id', 'wkl', 'Named queue over a workflow; rows are records of workflow.entity_name', [
    ['worklist_id', 'bigserial', 'not null'],
    ['workflow_id', 'bigint', 'not null'],
    ['worklist_name', 'text', 'not null'],
    ['worklist_type', 'text', "not null default 'SYSTEM'"],
    ['handler_name', 'text', 'null'],
    ['is_active', 'boolean', 'not null default true'],
    // The one status attribute this worklist works with: it covers exactly the
    // assigned studies whose workflow_assignment.status_attribute_name is this.
    // NULL = every assigned study (what every worklist did before it existed).
    ['status_attribute_name', 'text', 'null']
  ]],
  ['worklist_status', 'worklist_status_id', 'wkls', 'Workflow statuses that feed a worklist', [
    ['worklist_status_id', 'bigserial', 'not null'],
    ['worklist_id', 'bigint', 'not null'],
    ['workflow_status_id', 'bigint', 'not null']
  ]],
  ['worklist_role', 'worklist_role_id', 'wklr', 'Roles allowed to open a worklist', [
    ['worklist_role_id', 'bigserial', 'not null'],
    ['worklist_id', 'bigint', 'not null'],
    ['role_id', 'bigint', 'not null']
  ]],
  ['worklist_filter', 'worklist_filter_id', 'wklx', 'Row predicates the server always applies to a worklist, bound either to the caller or to a literal; role_id NULL = every role', [
    ['worklist_filter_id', 'bigserial', 'not null'],
    ['worklist_id', 'bigint', 'not null'],
    ['role_id', 'bigint', 'null'],
    ['field_source', 'text', 'not null'],
    ['field_name', 'text', 'not null'],
    ['operator', 'text', 'not null'],
    ['value_source', 'text', 'null'],
    ['value_literal', 'text', 'null']
  ]],
  ['worklist_field', 'worklist_field_id', 'wklf', 'Columns/filters a worklist renders; one list shared by every assigned study', [
    ['worklist_field_id', 'bigserial', 'not null'],
    ['worklist_id', 'bigint', 'not null'],
    ['field_source', 'text', 'not null'],
    ['field_name', 'text', 'not null'],
    ['attribute_master_id', 'bigint', 'null'],
    ['display_name', 'text', 'null'],
    ['display_order', 'int', "not null default '0'"],
    ['is_visible', 'boolean', 'not null default true'],
    ['is_filter', 'boolean', 'not null default false'],
    // Default true: every column a queue renders has always been sortable, so
    // existing rows keep the behaviour they had before the flag existed.
    ['is_sortable', 'boolean', 'not null default true'],
    ['filter_type', 'text', 'null']
  ]]
];

// Every table name either earlier workflow schema used. Dropped (with aud_
// twins) only when one of the old shapes is detected; see migrationBlock.
const OLD_TABLES = ['worklist_transition_role', 'worklist_status_role', 'workflow_worklist_mapping', 'workflow_study_entity',
  'workflow_transitions', 'worklist_filter', 'worklist_field', 'worklist_role', 'worklist_status', 'worklist',
  'workflow_assignment', 'transition_role', 'workflow_transition', 'workflow_status', 'workflows'];

/*
 * Columns added after a table first shipped. `create table if not exists` is a
 * no-op where the table already exists, so a new column needs an additive
 * alter beside it or only fresh databases would get it. The live table and its
 * audit twin are both altered, idempotently, so install stays re-runnable.
 */
const ADDED = {
  workflow_status: [['status_stage', 'text']],
  // NOT NULL with a default so the backfill is the add: every existing field
  // stays sortable, which is what the runtime did before the flag.
  worklist_field: [['is_sortable', 'boolean not null default true']],
  // Nullable, no default: every existing worklist keeps covering every assigned study.
  worklist: [['status_attribute_name', 'text']]
};

const pad = (s, n) => s + ' '.repeat(Math.max(1, n - s.length));
const col = ([n, t, c]) => `   ${pad(n, 21)}${pad(t, 21)}${c}`;
const hr = '/*==============================================================*/';
const dash = "\\qecho '------------------------------------------------------------------------------------------------------'";

function tableBlock([name, pk, , comment, cols]) {
  const added = ADDED[name] || [];
  const addedBlock = !added.length ? '' : `
\\qecho '--------------------------------------------------------------------'
\\qecho 'Add columns introduced after ${name} first shipped'
\\qecho '--------------------------------------------------------------------'
${added.flatMap(([c, t]) => [name, `aud_${name}`]
    .map((tbl) => `alter table if exists ${tbl} add column if not exists ${c} ${t};`)).join('\n')}
`;
  const main = [...cols, ...STD].map(col).join(',\n');
  const aud = [['audit_id', 'bigserial', 'not null'], ...cols.map(c => [c[0], c[1], c[1] === 'bigserial' ? 'not null' : c[2]]), ...STD]
    .map(col).join(',\n');
  return `${hr}
/* Table: ${pad(name, 54)}*/
${hr}
\\qecho '==========================='
\\qecho 'Create ${name}'
\\qecho  '==========================='
create table if not exists ${name} (
${main},
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\\qecho '---------------------------------------------------------------'
\\qecho 'Create AUD_${name}'
\\qecho '---------------------------------------------------------------'
create table if not exists  aud_${name} (
${aud},
   date_created   timestamp,
   created_by   varchar(100),
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30),
   changed_by   varchar(100)  not null,
   date_changed   timestamp   default current_timestamp(0)   not null,
   change_reason   varchar(3)   not null
)
;

\\qecho '--------------------------------------------------------------------'
\\qecho 'Fix PK for AUD_${name}'
\\qecho '--------------------------------------------------------------------'
alter table if exists aud_${name} alter column ${pk} type bigint;
drop sequence if exists aud_${name}_${pk}_seq cascade;
${addedBlock}
comment on table ${name} is '${comment}';


comment on table aud_${name} is 'This table will tracks changes to ${name} table';

comment on column ${name}.${pk} is 'Primary Key';

${dash}
\\qecho '${name} : Insert details in Audit_table_list table'
${dash}
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = '${name}';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, '${name}', '${name}','aud_${name}', '${name}_${pk}_seq', 'tbi_${name}', 'tbd_${name}','taiu_${name}',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = '${name}';
 end if;
end$$;
`;
}

// Drops an earlier workflow schema: the first draft (8 tables around
// workflow_worklist_mapping) or the interim v2 shape (entity_name on
// assignments/worklists/fields, study_id on worklist_field, no role_id on
// worklist_filter). Detection is by shape, so once the current tables exist the
// block is a no-op and re-running install is safe. The old schemas carry no
// production worklist configuration (design doc 8), which is what makes a drop
// acceptable rather than a data migration.
const migrationBlock = `${hr}
/* Workflow v2: drop earlier workflow/worklist schemas          */
${hr}
\\qecho '==========================='
\\qecho 'Drop earlier workflow schemas'
\\qecho  '==========================='
do    $$
declare
 v_old_tables text[] := array[${OLD_TABLES.map(t => `'${t}'`).join(', ')}];
 v_table text;
 v_col constant text := 'select 1 from information_schema.columns where table_schema = current_schema() and table_name = $1 and column_name = $2';
 v_hit int;
 v_old boolean := false;
 v_check record;
begin
 -- [table, column, present?]: the old shape is "column present" or "column missing on an existing table"
 for v_check in select * from (values
     ('workflow_status', 'entity_id', true),
     ('worklist', 'configuration', true),
     ('workflow', 'entity_name', true),
     ('workflows', 'entity_name', false),
     ('workflow_assignment', 'entity_name', true),
     ('worklist', 'entity_name', true),
     ('worklist_field', 'study_id', true),
     ('worklist_field', 'display_label', true),
     ('worklist_filter', 'role_id', false)
   ) as c(table_name, column_name, present)
 loop
   if exists (select 1 from information_schema.tables where table_schema = current_schema() and table_name = v_check.table_name) then
     execute v_col into v_hit using v_check.table_name, v_check.column_name;
     if (v_hit is not null) = v_check.present then
       v_old := true;
     end if;
     v_hit := null;
   end if;
 end loop;
 if v_old
    or exists (select 1 from information_schema.tables where table_schema = current_schema() and table_name in ('workflow_worklist_mapping', 'workflow_study_entity', 'workflow_transitions', 'worklist_status_role', 'worklist_transition_role')) then
    raise notice 'Earlier workflow schema detected: dropping it so the current one can be created';
    foreach v_table in array v_old_tables loop
       execute format('drop table if exists %I cascade', v_table);
       execute format('drop table if exists %I cascade', 'aud_' || v_table);
    end loop;
    -- A v2 table from before the rename still occupies the name workflow, which now
    -- belongs to the v1 table icore_tables.sql creates. Only the v2 shape carries
    -- entity_name, so dropping by shape leaves a genuine v1 workflow untouched.
    if exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'workflow' and column_name = 'entity_name') then
       raise notice 'Dropping pre-rename workflow table (v2 shape) so the v1 workflow can own that name';
       drop table if exists workflow cascade;
       drop table if exists aud_workflow cascade;
       update audit_table_list set audit_status = 0, modified_by = 'icore'
        where owner = user and audit_status <> 0 and table_name = 'workflow';
    end if;
    -- tables that are not recreated below stop being audited (audit_table_list rows are never hard-deleted)
    update audit_table_list set audit_status = 0, modified_by = 'icore'
     where owner = user and audit_status <> 0
       and table_name in ('workflow_study_entity', 'workflow_transitions', 'workflow_worklist_mapping', 'worklist_status_role', 'worklist_transition_role');
 end if;
end$$;
`;

function triggerDrops(name) {
  return ['tbd', 'taiu', 'tbi', 'tbu'].map(k => `drop trigger  if exists ${k}_${name} on ${name} cascade;\n`).join('\n');
}

function triggerBlock(name) {
  const head = (k) => `\n${dash}\n\\qecho 'CREATE ${k.toUpperCase()} TRIGGERS: ${name}'\n${dash}\n`;
  return `${head('tbd')}create or replace function fct_tbd_${name}()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_${name}
before delete on ${name}
for each row execute procedure fct_tbd_${name}();

${head('taiu')}create or replace function fct_taiu_${name}()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_${name}
after insert or update on ${name}
for each row execute procedure fct_taiu_${name}();

${head('tbi')}create or replace function fct_tbi_${name}()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_${name}
before insert on ${name}
for each row execute procedure fct_tbi_${name}();

${head('tbu')}create or replace function fct_tbu_${name}()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_${name}
before update on ${name}
for each row execute procedure fct_tbu_${name}();

`;
}

const eqHead = (t) => `\\qecho '======================================================='\n\\qecho '${t}'\n\\qecho  '======================================================='\n`;
const cc = (n, sql) => `select create_constraint('${n}','${sql.replace(/'/g, "''")}');\n`;

function pkBlock([name, pk, ab]) {
  return `\n${eqHead('Create Primary Constraints for ' + name)}` +
    cc(`pk_${name}_id`, `alter table ${name} add constraint pk_${name}_id  primary key (${pk})`) +
    cc(`pk_aud_${name}_id`, `alter table aud_${name} add constraint pk_aud_${name}_id  primary key (AUDIT_ID)`);
}

const UKS = {
  workflows: [['uk_wfs_name', '(workflow_name, is_deleted)']],
  workflow_status: [['uk_ws_wf_status_name', '(workflow_id, status_name, is_deleted)']],
  workflow_transition: [['uk_wft_name', '(workflow_id, transition_name, is_deleted)']],
  transition_role: [['uk_trr_role', '(workflow_transition_id, role_id, is_deleted)']],
  // The status-attribute collision rule (study, workflow.entity_name, attribute)
  // spans two tables, so it is enforced by POST /assignments under
  // pg_advisory_xact_lock(study_id), not here.
  workflow_assignment: [['uk_wfa_workflow_study', '(workflow_id, study_id, is_deleted)']],
  worklist: [['uk_wkl_name', '(workflow_id, worklist_name, is_deleted)']],
  worklist_status: [['uk_wkls_status', '(worklist_id, workflow_status_id, is_deleted)']],
  worklist_role: [['uk_wklr_role', '(worklist_id, role_id, is_deleted)']],
  // worklist_filter's key includes a nullable role_id: see idx_uk_wklx_predicate.
  worklist_field: [['uk_wklf_field', '(worklist_id, field_source, field_name, is_deleted)']]
};

const CKS = {
  // Inactive is the reversible pause: the queues close and nothing moves
  // until it goes back to Active. Retired stays the one-way end.
  workflows: [['ck_wf_state', "workflow_state in ('Draft', 'Active', 'Inactive', 'Retired')"]],
  // A handler is optional on a CUSTOM worklist (the registry ships empty, so
  // one is saved unservable and refused at runtime); a SYSTEM worklist, which
  // generates its own query, must carry none.
  worklist: [['ck_wkl_type_handler', "worklist_type = 'CUSTOM' or (worklist_type = 'SYSTEM' and handler_name is null)"]],
  worklist_field: [['ck_wklf_field_source', "field_source in ('ENTITY_COLUMN', 'ENTITY_ATTRIBUTE')"],
    ['ck_wklf_filter_type', "filter_type is null or filter_type in ('text', 'number', 'date')"]],
  worklist_filter: [['ck_wklx_field_source', "field_source in ('ENTITY_COLUMN', 'ENTITY_ATTRIBUTE')"],
    ['ck_wklx_operator', "operator in ('EQ', 'NOT_EQ', 'IN', 'IS_NOT_EMPTY')"],
    // IS_NOT_EMPTY is a presence test and binds to nothing; every other operator
    // compares against the caller or against an authored literal.
    ['ck_wklx_value_source', "(operator = 'IS_NOT_EMPTY' and value_source is null) or (operator <> 'IS_NOT_EMPTY' and value_source in ('CURRENT_USER_NAME', 'CURRENT_USER_ID', 'CURRENT_USER_FULLNAME', 'LITERAL'))"],
    // The literal lives in its own column so the caller-bound sources cannot
    // carry a value, and a LITERAL row cannot be left with nothing to compare.
    ['ck_wklx_value_literal', "(value_source = 'LITERAL' and value_literal is not null and btrim(value_literal) <> '') or (value_source is distinct from 'LITERAL' and value_literal is null)"],
    // An exclusion is segregation of duties: scoped to one role it would exempt
    // every other role from the control (design doc 10.1).
    ['ck_worklist_filter_not_eq_all_roles', "operator <> 'NOT_EQ' or role_id is null"]]
};

// [table, name, column, refTable, refColumn]
const FKS = [
  ['workflow_status', 'fk_wfs_workflow_id', 'workflow_id', 'workflows', 'workflow_id'],
  ['workflow_transition', 'fk_wft_workflow_id', 'workflow_id', 'workflows', 'workflow_id'],
  ['workflow_transition', 'fk_wft_from_status_id', 'from_status_id', 'workflow_status', 'workflow_status_id'],
  ['workflow_transition', 'fk_wft_to_status_id', 'to_status_id', 'workflow_status', 'workflow_status_id'],
  ['transition_role', 'fk_trr_workflow_transition_id', 'workflow_transition_id', 'workflow_transition', 'workflow_transition_id'],
  ['transition_role', 'fk_trr_role_id', 'role_id', 'role', 'role_id'],
  ['workflow_assignment', 'fk_wfa_workflow_id', 'workflow_id', 'workflows', 'workflow_id'],
  ['workflow_assignment', 'fk_wfa_study_id', 'study_id', 'study', 'study_id'],
  ['worklist', 'fk_wkl_workflow_id', 'workflow_id', 'workflows', 'workflow_id'],
  ['worklist_status', 'fk_wkls_worklist_id', 'worklist_id', 'worklist', 'worklist_id'],
  ['worklist_status', 'fk_wkls_workflow_status_id', 'workflow_status_id', 'workflow_status', 'workflow_status_id'],
  ['worklist_role', 'fk_wklr_worklist_id', 'worklist_id', 'worklist', 'worklist_id'],
  ['worklist_role', 'fk_wklr_role_id', 'role_id', 'role', 'role_id'],
  ['worklist_filter', 'fk_wklx_worklist_id', 'worklist_id', 'worklist', 'worklist_id'],
  ['worklist_filter', 'fk_wklx_role_id', 'role_id', 'role', 'role_id'],
  ['worklist_field', 'fk_wklf_worklist_id', 'worklist_id', 'worklist', 'worklist_id'],
  ['worklist_field', 'fk_wklf_attribute_master_id', 'attribute_master_id', 'attribute_master', 'attribute_master_id']
];

function ukBlock(name) {
  let out = '';
  if (UKS[name]) {
    out += `\n${dash}\n\\qecho 'Create Unique Key Columns  ${name}'\n${dash}\n\n`;
    out += UKS[name].map(([n, cols]) => cc(n, `alter table if exists ${name} add constraint ${n} unique ${cols}`)).join('');
  }
  if (CKS[name]) {
    out += `\n${dash}\n\\qecho 'Create Check Constraints  ${name}'\n${dash}\n\n`;
    out += CKS[name].map(([n, expr]) => cc(n, `alter table if exists ${name} add constraint ${n} check (${expr})`)).join('');
  }
  return out;
}

function fkBlock([t, n, c, rt, rc]) {
  return `\n\\qecho '================================'\n\\qecho 'ForeignKeys ${t}'\n\\qecho '================================'\n\n` +
    cc(n, `alter table ${t} add constraint ${n} foreign key (${c}) references ${rt} (${rc})  on delete restrict on update restrict`);
}

// [index name, table, definition, unique]
const IDX = [];
for (const [name, , ab, , cols] of TABLES) {
  IDX.push([`idx_${ab}_is_deleted`, name, '(is_deleted)']);
  for (const [c] of cols) {
    if (c.endsWith('_id') && c !== cols[0][0]) IDX.push([`idx_${ab}_${c}`, name, `(${c})`]);
  }
}
IDX.push(['idx_uk_wft_from_to', 'workflow_transition', '(workflow_id, coalesce(from_status_id, 0), to_status_id, is_deleted)', true]);
// role_id NULL means "every role", so it must collide with itself: coalesce, not a plain uk.
IDX.push(['idx_uk_wklx_predicate', 'worklist_filter', '(worklist_id, coalesce(role_id, 0), field_source, field_name, operator, is_deleted)', true]);
IDX.push(['idx_wfa_status_attribute_name', 'workflow_assignment', '(status_attribute_name)']);
IDX.push(['idx_wf_entity_name', 'workflows', '(entity_name)']);

function idxBlock([n, t, def, unique]) {
  return `\n${hr}\n/* Index: ${pad(n, 54)}*/\n${hr}\n${dash}\n\\qecho 'Create INDEX for  ${t}'\n${dash}\n\n` +
    `select create_index('${n}','create ${unique ? 'unique' : ''} index ${n} on ${t} ${def} ');\n`;
}

/* ---------------- standalone output ---------------- */
const CRLF = (s) => s.replace(/\r?\n/g, '\r\n');
const banner = (title) => `${hr}\n/* ${pad(title, 61)}*/\n/* Generated for the workflow v2 redesign; mirrors the     */\n/* conventions of icore_*.sql so it can be merged into them. */\n${hr}\n\n`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'workflow_v2_tables.sql'), CRLF(banner('WORKFLOW V2: TABLES') + migrationBlock + '\n' + TABLES.map(tableBlock).join('\n')));
fs.writeFileSync(path.join(dir, 'workflow_v2_triggers.sql'), CRLF(banner('WORKFLOW V2: TRIGGERS') + TABLES.map(([n]) => triggerDrops(n)).join('\n') + '\n' + TABLES.map(([n]) => triggerBlock(n)).join('')));
fs.writeFileSync(path.join(dir, 'workflow_v2_constraints.sql'), CRLF(banner('WORKFLOW V2: CONSTRAINTS') + TABLES.map(t => pkBlock(t) + ukBlock(t[0])).join('') + FKS.map(fkBlock).join('')));
fs.writeFileSync(path.join(dir, 'workflow_v2_indexes.sql'), CRLF(banner('WORKFLOW V2: INDEXES') + IDX.map(idxBlock).join('')));
console.log('written to', dir);
