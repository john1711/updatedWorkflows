/*==============================================================*/
/* WORKFLOW V2: workflow_state Deployed -> Active, add Inactive */
/*                                                              */
/* The definition lifecycle was Draft | Deployed | Retired.      */
/* "Deployed" read as a release step rather than as what it      */
/* means - the workflow is running - so it is renamed to Active, */
/* and a fourth state is added:                                  */
/*                                                              */
/*   Draft    --deploy-----> Active                              */
/*   Active   --deactivate-> Inactive   (pause)                  */
/*   Inactive --activate---> Active     (resume)                 */
/*   Active | Inactive --retire--> Retired                       */
/*                                                              */
/* Inactive is a reversible pause. RUNTIME_STATES in             */
/* models/workflow/worklistRuntime.js excludes it, so the        */
/* workflow's queues leave "my queues", refuse to open (409      */
/* WORKFLOW_INACTIVE), auto-entry stops and no transition can    */
/* run - on records in flight or not. No record row is touched,  */
/* so resuming restores the same queues with the same contents.  */
/*                                                              */
/* Needed only for databases created before this; freshly        */
/* generated workflow_v2_constraints.sql already lists the four  */
/* states. The data rename below is then a no-op.                */
/*                                                              */
/* aud_workflows is included so audit reads do not report a state */
/* the application no longer knows. Only the value changes: no   */
/* audit row is added, removed or re-stamped, and changed_by /   */
/* date_changed / change_reason are untouched.                   */
/*                                                              */
/* ORDER: the check is dropped before the rows are renamed and   */
/* added back afterwards, so the rename cannot collide with it.  */
/*                                                              */
/* Idempotent: safe to run against a database that is already    */
/* migrated, and against a freshly generated one.                */
/*                                                              */
/* MUST run before the api/v2 code that speaks 'Active' starts:  */
/* until it does, every running workflow reads as a state the    */
/* new code does not treat as runnable.                          */
/*==============================================================*/

\qecho '======================================================='
\qecho 'workflow_state: rename Deployed -> Active, allow Inactive'
\qecho '======================================================='

alter table if exists workflows drop constraint if exists ck_wf_state;

update workflows     set workflow_state = 'Active' where workflow_state = 'Deployed';
update aud_workflows set workflow_state = 'Active' where workflow_state = 'Deployed';

select create_constraint('ck_wf_state','alter table if exists workflows add constraint ck_wf_state check (workflow_state in (''Draft'', ''Active'', ''Inactive'', ''Retired''))');
