/*==============================================================*/
/* SEED VALUES: WORKFLOW                                        */
/*==============================================================*/
/*
 * Seeds Draft workflow definitions only: statuses and transitions. No
 * assignments, worklists or roles - those are study- and environment-specific
 * and are made in the studio (or arrive by POST /api/v2/workflows/import).
 * Every workflow names its anchor entity (workflow.entity_name).
 */
\echo '==========================================='
\echo 'Create Seed functions for workflow tables'
\echo '==========================================='
CREATE OR REPLACE FUNCTION seed_workflow(
	i_workflow_name text,
	i_entity_name text,
	i_description text,
	i_user text,
	i_change_reason_detail text)
    RETURNS void LANGUAGE 'plpgsql'
 AS $BODY$
BEGIN
  INSERT INTO workflows (workflow_name, entity_name, description, workflow_state, created_by, change_reason_detail)
	values (i_workflow_name, i_entity_name, i_description, 'Draft', i_user, i_change_reason_detail)
	on conflict (workflow_name,is_deleted) do nothing;
end;
$BODY$;

CREATE OR REPLACE FUNCTION seed_workflow_status(
	i_workflow_name text,
	i_status_name text,
	i_sequence_order int,
	i_is_initial boolean,
	i_is_final boolean,
	i_user text,
	i_change_reason_detail text)
    RETURNS void LANGUAGE 'plpgsql'
 AS $BODY$
BEGIN
  INSERT INTO workflow_status (workflow_id, status_name, sequence_order, is_initial, is_final, created_by, change_reason_detail)
	select w.workflow_id, i_status_name, i_sequence_order, i_is_initial, i_is_final, i_user, i_change_reason_detail
	  from workflows w where w.workflow_name = i_workflow_name and w.is_deleted = 0
	on conflict do nothing;
end;
$BODY$;

-- i_from_status NULL = entry transition
CREATE OR REPLACE FUNCTION seed_workflow_transition(
	i_workflow_name text,
	i_transition_name text,
	i_from_status text,
	i_to_status text,
	i_requires_approval boolean,
	i_user text,
	i_change_reason_detail text)
    RETURNS void LANGUAGE 'plpgsql'
 AS $BODY$
BEGIN
  INSERT INTO workflow_transition (workflow_id, from_status_id, to_status_id, transition_name, requires_approval, created_by, change_reason_detail)
	select w.workflow_id, fs.workflow_status_id, ts.workflow_status_id, i_transition_name, i_requires_approval, i_user, i_change_reason_detail
	  from workflows w
	  join workflow_status ts on ts.workflow_id = w.workflow_id and ts.status_name = i_to_status and ts.is_deleted = 0
	  left join workflow_status fs on fs.workflow_id = w.workflow_id and fs.status_name = i_from_status and fs.is_deleted = 0
	 where w.workflow_name = i_workflow_name and w.is_deleted = 0
	   and (i_from_status is null or fs.workflow_status_id is not null)
	on conflict do nothing;
end;
$BODY$;

\echo '======================================'
\echo 'Seed values into workflows tables'
\echo '======================================'
DO $$
BEGIN
    PERFORM seed_workflow('Workflow Single','storage','Seeded Description','icore','Seeded by icore');
    PERFORM seed_workflow('Workflow Dual','storage','Seeded Description','icore','Seeded by icore');
    PERFORM seed_workflow('ICARE_WORKFLOW','case_sample','iCare Report Workflow','icore','Seeded by icore');

    PERFORM seed_workflow_status('Workflow Single','Selected',1,true,false,'icore','Seeded by icore');
    PERFORM seed_workflow_status('Workflow Single','QC Passed',2,false,false,'icore','Seeded by icore');
    PERFORM seed_workflow_status('Workflow Single','QC Failed',3,false,false,'icore','Seeded by icore');
    PERFORM seed_workflow_status('Workflow Single','Actionable',4,false,false,'icore','Seeded by icore');
    PERFORM seed_workflow_status('Workflow Single','Not Actionable',5,false,false,'icore','Seeded by icore');
    PERFORM seed_workflow_status('Workflow Single','Completed',6,false,true,'icore','Seeded by icore');

    PERFORM seed_workflow_transition('Workflow Single','Enter workflow',null,'Selected',false,'icore','Seeded by icore');
    PERFORM seed_workflow_transition('Workflow Single','Selected -> QC Pass','Selected','QC Passed',false,'icore','Seeded by icore');
    PERFORM seed_workflow_transition('Workflow Single','Selected -> QC Fail','Selected','QC Failed',false,'icore','Seeded by icore');
    PERFORM seed_workflow_transition('Workflow Single','QC Fail -> Reselect','QC Failed','Selected',false,'icore','Seeded by icore');
    PERFORM seed_workflow_transition('Workflow Single','QC Pass -> Actionable','QC Passed','Actionable',false,'icore','Seeded by icore');
    PERFORM seed_workflow_transition('Workflow Single','QC Pass -> Not Actionable','QC Passed','Not Actionable',false,'icore','Seeded by icore');
    PERFORM seed_workflow_transition('Workflow Single','Actionable -> Complete','Actionable','Completed',true,'icore','Seeded by icore');
    PERFORM seed_workflow_transition('Workflow Single','Not Actionable -> Complete','Not Actionable','Completed',false,'icore','Seeded by icore');
END $$;


\echo '==========================='
\echo 'DROP Seed functions for workflow tables'
\echo '==========================='
DROP FUNCTION seed_workflow(text, text, text, text, text);
DROP FUNCTION seed_workflow_status(text, text, int, boolean, boolean, text, text);
DROP FUNCTION seed_workflow_transition(text, text, text, text, boolean, text, text);
