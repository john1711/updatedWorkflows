/*==============================================================*/
/* WORKFLOW V2: TABLES                                          */
/* Generated for the workflow v2 redesign; mirrors the     */
/* conventions of icore_*.sql so it can be merged into them. */
/*==============================================================*/

/*==============================================================*/
/* Workflow v2: drop earlier workflow/worklist schemas          */
/*==============================================================*/
\qecho '==========================='
\qecho 'Drop earlier workflow schemas'
\qecho  '==========================='
do    $$
declare
 v_old_tables text[] := array['worklist_transition_role', 'worklist_status_role', 'workflow_worklist_mapping', 'workflow_study_entity', 'workflow_transitions', 'worklist_filter', 'worklist_field', 'worklist_role', 'worklist_status', 'worklist', 'workflow_assignment', 'transition_role', 'workflow_transition', 'workflow_status', 'workflows'];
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

/*==============================================================*/
/* Table: workflows                                             */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create workflows'
\qecho  '==========================='
create table if not exists workflows (
   workflow_id          bigserial            not null,
   workflow_name        text                 not null,
   entity_name          text                 not null,
   description          text                 null,
   workflow_state       text                 not null default 'Draft',
   version              int                  not null default '1',
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_workflows'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_workflows (
   audit_id             bigserial            not null,
   workflow_id          bigserial            not null,
   workflow_name        text                 not null,
   entity_name          text                 not null,
   description          text                 null,
   workflow_state       text                 not null default 'Draft',
   version              int                  not null default '1',
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_workflows'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_workflows alter column workflow_id type bigint;
drop sequence if exists aud_workflows_workflow_id_seq cascade;

comment on table workflows is 'Named workflow state machine over one anchor entity (the row grain of all its worklists)';


comment on table aud_workflows is 'This table will tracks changes to workflows table';

comment on column workflows.workflow_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'workflows : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'workflows';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'workflows', 'workflows','aud_workflows', 'workflows_workflow_id_seq', 'tbi_workflows', 'tbd_workflows','taiu_workflows',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'workflows';
 end if;
end$$;

/*==============================================================*/
/* Table: workflow_status                                       */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create workflow_status'
\qecho  '==========================='
create table if not exists workflow_status (
   workflow_status_id   bigserial            not null,
   workflow_id          bigint               not null,
   status_name          text                 not null,
   status_stage         text                 null,
   sequence_order       int                  not null,
   is_initial           boolean              not null default false,
   is_final             boolean              not null default false,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_workflow_status'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_workflow_status (
   audit_id             bigserial            not null,
   workflow_status_id   bigserial            not null,
   workflow_id          bigint               not null,
   status_name          text                 not null,
   status_stage         text                 null,
   sequence_order       int                  not null,
   is_initial           boolean              not null default false,
   is_final             boolean              not null default false,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_workflow_status'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_workflow_status alter column workflow_status_id type bigint;
drop sequence if exists aud_workflow_status_workflow_status_id_seq cascade;

\qecho '--------------------------------------------------------------------'
\qecho 'Add columns introduced after workflow_status first shipped'
\qecho '--------------------------------------------------------------------'
alter table if exists workflow_status add column if not exists status_stage text;
alter table if exists aud_workflow_status add column if not exists status_stage text;

comment on table workflow_status is 'Node (status) of a workflow state machine';


comment on table aud_workflow_status is 'This table will tracks changes to workflow_status table';

comment on column workflow_status.workflow_status_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'workflow_status : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'workflow_status';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'workflow_status', 'workflow_status','aud_workflow_status', 'workflow_status_workflow_status_id_seq', 'tbi_workflow_status', 'tbd_workflow_status','taiu_workflow_status',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'workflow_status';
 end if;
end$$;

/*==============================================================*/
/* Table: workflow_transition                                   */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create workflow_transition'
\qecho  '==========================='
create table if not exists workflow_transition (
   workflow_transition_id bigserial            not null,
   workflow_id          bigint               not null,
   from_status_id       bigint               null,
   to_status_id         bigint               not null,
   transition_name      text                 not null,
   requires_approval    boolean              not null default false,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_workflow_transition'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_workflow_transition (
   audit_id             bigserial            not null,
   workflow_transition_id bigserial            not null,
   workflow_id          bigint               not null,
   from_status_id       bigint               null,
   to_status_id         bigint               not null,
   transition_name      text                 not null,
   requires_approval    boolean              not null default false,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_workflow_transition'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_workflow_transition alter column workflow_transition_id type bigint;
drop sequence if exists aud_workflow_transition_workflow_transition_id_seq cascade;

comment on table workflow_transition is 'Edge (transition) of a workflow state machine; from_status_id NULL = entry transition';


comment on table aud_workflow_transition is 'This table will tracks changes to workflow_transition table';

comment on column workflow_transition.workflow_transition_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'workflow_transition : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'workflow_transition';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'workflow_transition', 'workflow_transition','aud_workflow_transition', 'workflow_transition_workflow_transition_id_seq', 'tbi_workflow_transition', 'tbd_workflow_transition','taiu_workflow_transition',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'workflow_transition';
 end if;
end$$;

/*==============================================================*/
/* Table: transition_role                                       */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create transition_role'
\qecho  '==========================='
create table if not exists transition_role (
   transition_role_id   bigserial            not null,
   workflow_transition_id bigint               not null,
   role_id              bigint               not null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_transition_role'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_transition_role (
   audit_id             bigserial            not null,
   transition_role_id   bigserial            not null,
   workflow_transition_id bigint               not null,
   role_id              bigint               not null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_transition_role'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_transition_role alter column transition_role_id type bigint;
drop sequence if exists aud_transition_role_transition_role_id_seq cascade;

comment on table transition_role is 'Roles allowed to execute a workflow transition';


comment on table aud_transition_role is 'This table will tracks changes to transition_role table';

comment on column transition_role.transition_role_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'transition_role : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'transition_role';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'transition_role', 'transition_role','aud_transition_role', 'transition_role_transition_role_id_seq', 'tbi_transition_role', 'tbd_transition_role','taiu_transition_role',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'transition_role';
 end if;
end$$;

/*==============================================================*/
/* Table: workflow_assignment                                   */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create workflow_assignment'
\qecho  '==========================='
create table if not exists workflow_assignment (
   workflow_assignment_id bigserial            not null,
   workflow_id          bigint               not null,
   study_id             bigint               not null,
   status_attribute_name text                 not null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_workflow_assignment'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_workflow_assignment (
   audit_id             bigserial            not null,
   workflow_assignment_id bigserial            not null,
   workflow_id          bigint               not null,
   study_id             bigint               not null,
   status_attribute_name text                 not null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_workflow_assignment'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_workflow_assignment alter column workflow_assignment_id type bigint;
drop sequence if exists aud_workflow_assignment_workflow_assignment_id_seq cascade;

comment on table workflow_assignment is 'Binds a workflow to a study and names the EAV attribute of workflow.entity_name holding record status';


comment on table aud_workflow_assignment is 'This table will tracks changes to workflow_assignment table';

comment on column workflow_assignment.workflow_assignment_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'workflow_assignment : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'workflow_assignment';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'workflow_assignment', 'workflow_assignment','aud_workflow_assignment', 'workflow_assignment_workflow_assignment_id_seq', 'tbi_workflow_assignment', 'tbd_workflow_assignment','taiu_workflow_assignment',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'workflow_assignment';
 end if;
end$$;

/*==============================================================*/
/* Table: worklist                                              */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create worklist'
\qecho  '==========================='
create table if not exists worklist (
   worklist_id          bigserial            not null,
   workflow_id          bigint               not null,
   worklist_name        text                 not null,
   worklist_type        text                 not null default 'SYSTEM',
   handler_name         text                 null,
   is_active            boolean              not null default true,
   status_attribute_name text                 null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_worklist'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_worklist (
   audit_id             bigserial            not null,
   worklist_id          bigserial            not null,
   workflow_id          bigint               not null,
   worklist_name        text                 not null,
   worklist_type        text                 not null default 'SYSTEM',
   handler_name         text                 null,
   is_active            boolean              not null default true,
   status_attribute_name text                 null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_worklist'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_worklist alter column worklist_id type bigint;
drop sequence if exists aud_worklist_worklist_id_seq cascade;

\qecho '--------------------------------------------------------------------'
\qecho 'Add columns introduced after worklist first shipped'
\qecho '--------------------------------------------------------------------'
alter table if exists worklist add column if not exists status_attribute_name text;
alter table if exists aud_worklist add column if not exists status_attribute_name text;

comment on table worklist is 'Named queue over a workflow; rows are records of workflow.entity_name';


comment on table aud_worklist is 'This table will tracks changes to worklist table';

comment on column worklist.worklist_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'worklist : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'worklist';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'worklist', 'worklist','aud_worklist', 'worklist_worklist_id_seq', 'tbi_worklist', 'tbd_worklist','taiu_worklist',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'worklist';
 end if;
end$$;

/*==============================================================*/
/* Table: worklist_status                                       */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create worklist_status'
\qecho  '==========================='
create table if not exists worklist_status (
   worklist_status_id   bigserial            not null,
   worklist_id          bigint               not null,
   workflow_status_id   bigint               not null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_worklist_status'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_worklist_status (
   audit_id             bigserial            not null,
   worklist_status_id   bigserial            not null,
   worklist_id          bigint               not null,
   workflow_status_id   bigint               not null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_worklist_status'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_worklist_status alter column worklist_status_id type bigint;
drop sequence if exists aud_worklist_status_worklist_status_id_seq cascade;

comment on table worklist_status is 'Workflow statuses that feed a worklist';


comment on table aud_worklist_status is 'This table will tracks changes to worklist_status table';

comment on column worklist_status.worklist_status_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'worklist_status : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'worklist_status';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'worklist_status', 'worklist_status','aud_worklist_status', 'worklist_status_worklist_status_id_seq', 'tbi_worklist_status', 'tbd_worklist_status','taiu_worklist_status',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'worklist_status';
 end if;
end$$;

/*==============================================================*/
/* Table: worklist_role                                         */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create worklist_role'
\qecho  '==========================='
create table if not exists worklist_role (
   worklist_role_id     bigserial            not null,
   worklist_id          bigint               not null,
   role_id              bigint               not null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_worklist_role'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_worklist_role (
   audit_id             bigserial            not null,
   worklist_role_id     bigserial            not null,
   worklist_id          bigint               not null,
   role_id              bigint               not null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_worklist_role'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_worklist_role alter column worklist_role_id type bigint;
drop sequence if exists aud_worklist_role_worklist_role_id_seq cascade;

comment on table worklist_role is 'Roles allowed to open a worklist';


comment on table aud_worklist_role is 'This table will tracks changes to worklist_role table';

comment on column worklist_role.worklist_role_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'worklist_role : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'worklist_role';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'worklist_role', 'worklist_role','aud_worklist_role', 'worklist_role_worklist_role_id_seq', 'tbi_worklist_role', 'tbd_worklist_role','taiu_worklist_role',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'worklist_role';
 end if;
end$$;

/*==============================================================*/
/* Table: worklist_filter                                       */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create worklist_filter'
\qecho  '==========================='
create table if not exists worklist_filter (
   worklist_filter_id   bigserial            not null,
   worklist_id          bigint               not null,
   role_id              bigint               null,
   field_source         text                 not null,
   field_name           text                 not null,
   operator             text                 not null,
   value_source         text                 null,
   value_literal        text                 null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_worklist_filter'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_worklist_filter (
   audit_id             bigserial            not null,
   worklist_filter_id   bigserial            not null,
   worklist_id          bigint               not null,
   role_id              bigint               null,
   field_source         text                 not null,
   field_name           text                 not null,
   operator             text                 not null,
   value_source         text                 null,
   value_literal        text                 null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_worklist_filter'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_worklist_filter alter column worklist_filter_id type bigint;
drop sequence if exists aud_worklist_filter_worklist_filter_id_seq cascade;

comment on table worklist_filter is 'Row predicates the server always applies to a worklist, bound either to the caller or to a literal; role_id NULL = every role';


comment on table aud_worklist_filter is 'This table will tracks changes to worklist_filter table';

comment on column worklist_filter.worklist_filter_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'worklist_filter : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'worklist_filter';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'worklist_filter', 'worklist_filter','aud_worklist_filter', 'worklist_filter_worklist_filter_id_seq', 'tbi_worklist_filter', 'tbd_worklist_filter','taiu_worklist_filter',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'worklist_filter';
 end if;
end$$;

/*==============================================================*/
/* Table: worklist_field                                        */
/*==============================================================*/
\qecho '==========================='
\qecho 'Create worklist_field'
\qecho  '==========================='
create table if not exists worklist_field (
   worklist_field_id    bigserial            not null,
   worklist_id          bigint               not null,
   field_source         text                 not null,
   field_name           text                 not null,
   attribute_master_id  bigint               null,
   display_name         text                 null,
   display_order        int                  not null default '0',
   is_visible           boolean              not null default true,
   is_filter            boolean              not null default false,
   is_sortable          boolean              not null default true,
   filter_type          text                 null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
   date_created   timestamp default current_timestamp(0)    not null,
   created_by    varchar(100)   not null,
   date_modified   timestamp,
   modified_by   varchar(100),
   subdomain   varchar(30)
)
;

\qecho '---------------------------------------------------------------'
\qecho 'Create AUD_worklist_field'
\qecho '---------------------------------------------------------------'
create table if not exists  aud_worklist_field (
   audit_id             bigserial            not null,
   worklist_field_id    bigserial            not null,
   worklist_id          bigint               not null,
   field_source         text                 not null,
   field_name           text                 not null,
   attribute_master_id  bigint               null,
   display_name         text                 null,
   display_order        int                  not null default '0',
   is_visible           boolean              not null default true,
   is_filter            boolean              not null default false,
   is_sortable          boolean              not null default true,
   filter_type          text                 null,
   is_deleted           int                  not null default '0',
   change_reason_detail text                 null,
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

\qecho '--------------------------------------------------------------------'
\qecho 'Fix PK for AUD_worklist_field'
\qecho '--------------------------------------------------------------------'
alter table if exists aud_worklist_field alter column worklist_field_id type bigint;
drop sequence if exists aud_worklist_field_worklist_field_id_seq cascade;

\qecho '--------------------------------------------------------------------'
\qecho 'Add columns introduced after worklist_field first shipped'
\qecho '--------------------------------------------------------------------'
alter table if exists worklist_field add column if not exists is_sortable boolean not null default true;
alter table if exists aud_worklist_field add column if not exists is_sortable boolean not null default true;

comment on table worklist_field is 'Columns/filters a worklist renders; one list shared by every assigned study';


comment on table aud_worklist_field is 'This table will tracks changes to worklist_field table';

comment on column worklist_field.worklist_field_id is 'Primary Key';

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'worklist_field : Insert details in Audit_table_list table'
\qecho '------------------------------------------------------------------------------------------------------'
do    $$
declare
 v_count   integer;
begin
 select count (*) into v_count from audit_table_list where owner = user and table_name = 'worklist_field';
 if v_count = 0 then
    insert into audit_table_list(owner, table_name, synonym_name,audit_table_name, sequence_name, tbi_name, tbd_name, taiu_name, audit_status, trigger_status,created_by)
         values (user, 'worklist_field', 'worklist_field','aud_worklist_field', 'worklist_field_worklist_field_id_seq', 'tbi_worklist_field', 'tbd_worklist_field','taiu_worklist_field',1,1, 'icore');
 else
    update audit_table_list set audit_status = 1,modified_by = 'icore' where  owner = user and table_name = 'worklist_field';
 end if;
end$$;
