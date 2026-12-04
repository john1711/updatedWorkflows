/*==============================================================*/
/* WORKFLOW V2: STATUS ATTRIBUTE WRITE GUARD                    */
/*==============================================================*/
/*
 * A record's workflow status lives in the EAV attribute named by
 * workflow_assignment.status_attribute_name, on the entity named by
 * workflow.entity_name. Only POST /api/v2/worklists/:id/transitions may set
 * it: that code path runs
 *   select set_config('icore.workflow_transition', 'on', true)
 * inside its transaction (transaction-local), and this trigger rejects every
 * other INSERT, and every UPDATE that changes attribute_name/attribute_value,
 * of a workflow-managed attribute. Without it, ordinary attribute-edit rights
 * would set a status directly - bypassing workflow_transition, transition_role
 * and requires_approval - and the audit row would read as an attribute edit
 * rather than a transition (design doc 3).
 *
 * Soft-deletes (is_deleted only) stay allowed so record deletion flows keep
 * working; they are audited as DEL.
 *
 * One trigger per governed <entity>_attribute_value table; TG_ARGV lists the
 * logical entity names (workflow.entity_name) stored in it. The check is by
 * (entity, attribute name) across studies: an attribute name claimed as a
 * status attribute for an entity in any study is guarded for that entity
 * everywhere.
 */

\qecho '==========================='
\qecho 'Create workflow status attribute guard'
\qecho  '==========================='
create or replace function fct_wf_status_attribute_guard()
returns trigger
as $$
	begin
		if coalesce(current_setting('icore.workflow_transition', true), '') = 'on' then
			return new;
		end if;
		if tg_op = 'UPDATE'
		   and new.attribute_name is not distinct from old.attribute_name
		   and new.attribute_value is not distinct from old.attribute_value then
			return new;
		end if;
		if exists (select 1 from workflow_assignment wa
		             join workflows w on w.workflow_id = wa.workflow_id and w.is_deleted = 0
		            where wa.is_deleted = 0
		              and w.entity_name = any(tg_argv)
		              and wa.status_attribute_name in (new.attribute_name, case when tg_op = 'UPDATE' then old.attribute_name end)) then
			raise exception 'WORKFLOW_STATUS_ATTRIBUTE: % is a workflow status attribute on %; change it with POST /api/v2/worklists/{worklistId}/transitions',
				coalesce(new.attribute_name, old.attribute_name), tg_table_name
				using errcode = 'P0001';
		end if;
		return new;
	end;
$$
language 'plpgsql';

do    $$
declare
 v_def record;
begin
 for v_def in
   select * from (values
     ('case_sample_attribute_value', array['case_sample']),
     ('storage_attribute_value',     array['storage', 'pipeline']),
     ('sample_attribute_value',      array['sample']),
     ('accession_attribute_value',   array['accession']),
     ('subject_attribute_value',     array['subject']),
     ('clinical_attribute_value',    array['clinical_event']),
     ('assay_attribute_value',       array['assay']),
     ('spa_attribute_value',         array['spa'])
   ) as t(table_name, entities)
 loop
   if exists (select 1 from information_schema.tables where table_schema = current_schema() and table_name = v_def.table_name) then
     execute format('drop trigger if exists tbiu_wf_status_guard on %I', v_def.table_name);
     execute format('create trigger tbiu_wf_status_guard before insert or update on %I for each row execute procedure fct_wf_status_attribute_guard(%s)',
                    v_def.table_name,
                    (select string_agg(quote_literal(e), ', ') from unnest(v_def.entities) e));
   end if;
 end loop;
end$$;
