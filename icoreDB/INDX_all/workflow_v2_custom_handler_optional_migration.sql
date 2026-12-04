/*==============================================================*/
/* WORKFLOW V2: worklist.handler_name is optional on CUSTOM     */
/*                                                              */
/* ck_wkl_type_handler used to demand a handler_name on every   */
/* CUSTOM worklist. The handler registry (utils/worklistHelper) */
/* ships empty and the admin UI no longer asks for a name, so a */
/* CUSTOM worklist is now saved without one and refused at      */
/* runtime (501) until a handler is wired up. A SYSTEM worklist */
/* generates its own query and must still carry none.           */
/*                                                              */
/* Needed only for databases created before this; freshly       */
/* generated workflow_v2_constraints.sql already has the        */
/* relaxed check.                                               */
/*                                                              */
/* Widening only: every row that satisfied the old check        */
/* satisfies the new one, so it cannot fail on populated data.  */
/*                                                              */
/* Idempotent: safe to run against a database that is already   */
/* migrated, and against a freshly generated one.               */
/*==============================================================*/

\qecho '======================================================='
\qecho 'Relax ck_wkl_type_handler: handler_name optional on CUSTOM'
\qecho '======================================================='

alter table if exists worklist drop constraint if exists ck_wkl_type_handler;

select create_constraint('ck_wkl_type_handler','alter table if exists worklist add constraint ck_wkl_type_handler check (worklist_type = ''CUSTOM'' or (worklist_type = ''SYSTEM'' and handler_name is null))');
