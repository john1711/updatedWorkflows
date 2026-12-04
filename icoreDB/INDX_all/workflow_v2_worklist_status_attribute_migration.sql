/*==============================================================*/
/* WORKFLOW V2: worklist.status_attribute_name                 */
/*                                                              */
/* The one status attribute a worklist works with: it covers    */
/* exactly the assigned studies whose status_attribute_name is  */
/* this. Needed only for databases created before it existed;   */
/* freshly generated workflow_v2_tables.sql already has it.     */
/*                                                              */
/* Additive and safe for populated tables: the column is NULL   */
/* for every existing worklist, and NULL means every assigned   */
/* study - exactly what they covered before.                    */
/*                                                              */
/* Idempotent: safe to run against a database that is already  */
/* migrated, and against a freshly generated one.               */
/*==============================================================*/

\qecho '======================================================='
\qecho 'Add status_attribute_name to worklist'
\qecho '======================================================='

alter table if exists worklist add column if not exists status_attribute_name text null;
alter table if exists aud_worklist add column if not exists status_attribute_name text null;
