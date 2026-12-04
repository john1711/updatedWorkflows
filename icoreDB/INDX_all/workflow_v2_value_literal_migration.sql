/*==============================================================*/
/* WORKFLOW V2: worklist_filter.value_literal                   */
/*                                                              */
/* Adds the LITERAL value source to worklist_filter. Needed      */
/* only for databases created before it existed: the generated   */
/* workflow_v2_tables.sql uses `create table if not exists` and  */
/* so will not add a column to a table that is already there,    */
/* and ck_wklx_value_source already exists under its old         */
/* definition, which rejects 'LITERAL'.                          */
/*                                                              */
/* Safe for populated tables: every existing row has a           */
/* caller-bound (or null) value_source and a null value_literal, */
/* which is exactly what ck_wklx_value_literal requires.         */
/*                                                              */
/* Idempotent: safe to run against a database that is already    */
/* migrated, and against a freshly generated one.                */
/*==============================================================*/

\qecho '======================================================='
\qecho 'Add value_literal to worklist_filter'
\qecho '======================================================='

alter table if exists worklist_filter add column if not exists value_literal text null;
alter table if exists aud_worklist_filter add column if not exists value_literal text null;

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Replace ck_wklx_value_source so it admits LITERAL'
\qecho '------------------------------------------------------------------------------------------------------'

/* Dropped and re-added rather than created: create_constraint() skips a name
   that already exists, which would silently leave the old check in force. */
alter table if exists worklist_filter drop constraint if exists ck_wklx_value_source;
alter table if exists worklist_filter add constraint ck_wklx_value_source
  check ((operator = 'IS_NOT_EMPTY' and value_source is null)
      or (operator <> 'IS_NOT_EMPTY' and value_source in ('CURRENT_USER_NAME', 'CURRENT_USER_ID', 'CURRENT_USER_FULLNAME', 'LITERAL')));

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Pair value_literal with its value source'
\qecho '------------------------------------------------------------------------------------------------------'

/* The literal lives in its own column so the caller-bound sources cannot carry
   a value, and a LITERAL row cannot be left with nothing to compare. */
alter table if exists worklist_filter drop constraint if exists ck_wklx_value_literal;
alter table if exists worklist_filter add constraint ck_wklx_value_literal
  check ((value_source = 'LITERAL' and value_literal is not null and btrim(value_literal) <> '')
      or (value_source is distinct from 'LITERAL' and value_literal is null));
