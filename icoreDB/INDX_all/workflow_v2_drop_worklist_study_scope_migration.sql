/*==============================================================*/
/* WORKFLOW V2: drop worklist.study_scope and worklist_study    */
/*                                                              */
/* Removes an explicit per-worklist study list that an earlier  */
/* iteration added by hand: worklist.study_scope ('ALL' or      */
/* 'SELECTED'), the worklist_study table, their audit twins and */
/* the audit_table_list registration. The design (section 3.1)  */
/* has a worklist cover studies by its status_attribute_name,   */
/* with "no study list to maintain or to go stale"; no API,     */
/* frontend or icorev5 code reads either object, and            */
/* generate_workflow_v2_ddl.js never created them, so freshly   */
/* generated databases already lack them.                       */
/*                                                              */
/* Destructive: worklist_study rows and study_scope values are  */
/* discarded. Back them up first if they matter, e.g.           */
/*   pg_dump -t worklist_study -t aud_worklist_study            */
/*                                                              */
/* Idempotent: safe to run against a database that is already   */
/* migrated, and against a freshly generated one.               */
/*==============================================================*/

\set ON_ERROR_STOP on

begin;

\qecho '======================================================='
\qecho 'Unregister worklist_study from audit_table_list'
\qecho '======================================================='

/* First, so audit tooling that walks audit_table_list never sees a live row
   whose table is gone. Soft delete (is_deleted = own id), the icorev5
   convention: on icorev5 databases tbd_audit_table_list refuses hard deletes
   unless the session user is a db_system_user, while tbu_audit_table_list
   accepts any valid modified_by. 'icore' is the system account that
   registers audit tables. The devserver sandbox (workflow_v2_dev) carries a
   slimmer audit_table_list with no is_deleted and no triggers, so there the
   row is simply deleted. */
do $$
begin
  if to_regclass('public.audit_table_list') is null then
    return;
  elsif exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'audit_table_list'
                   and column_name = 'is_deleted') then
    update audit_table_list
       set is_deleted = audit_table_list_id,
           modified_by = 'icore',
           change_reason_detail = 'worklist_study dropped: worklists cover studies by status_attribute_name (design 3.1)'
     where table_name = 'worklist_study' and is_deleted = 0;
  else
    delete from audit_table_list where table_name = 'worklist_study';
  end if;
end $$;

\qecho '======================================================='
\qecho 'Drop worklist_study and aud_worklist_study'
\qecho '======================================================='

/* No cascade: nothing else references these tables, and if something does by
   the time this runs, failing is better than silently dropping it. Their
   triggers, FKs and the owned worklist_study_id sequence go with them. */
drop table if exists worklist_study;
drop table if exists aud_worklist_study;

\qecho '======================================================='
\qecho 'Drop study_scope from worklist and aud_worklist'
\qecho '======================================================='

alter table if exists worklist drop constraint if exists ck_wkl_study_scope;
alter table if exists worklist drop column if exists study_scope;
alter table if exists aud_worklist drop column if exists study_scope;

commit;
