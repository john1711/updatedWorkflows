/*==============================================================*/
/* WORKFLOW V2: CONSTRAINTS                                     */
/* Generated for the workflow v2 redesign; mirrors the     */
/* conventions of icore_*.sql so it can be merged into them. */
/*==============================================================*/


\qecho '======================================================='
\qecho 'Create Primary Constraints for workflows'
\qecho  '======================================================='
select create_constraint('pk_workflows_id','alter table workflows add constraint pk_workflows_id  primary key (workflow_id)');
select create_constraint('pk_aud_workflows_id','alter table aud_workflows add constraint pk_aud_workflows_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Unique Key Columns  workflows'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('uk_wfs_name','alter table if exists workflows add constraint uk_wfs_name unique (workflow_name, is_deleted)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Check Constraints  workflows'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('ck_wf_state','alter table if exists workflows add constraint ck_wf_state check (workflow_state in (''Draft'', ''Active'', ''Inactive'', ''Retired''))');

\qecho '======================================================='
\qecho 'Create Primary Constraints for workflow_status'
\qecho  '======================================================='
select create_constraint('pk_workflow_status_id','alter table workflow_status add constraint pk_workflow_status_id  primary key (workflow_status_id)');
select create_constraint('pk_aud_workflow_status_id','alter table aud_workflow_status add constraint pk_aud_workflow_status_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Unique Key Columns  workflow_status'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('uk_ws_wf_status_name','alter table if exists workflow_status add constraint uk_ws_wf_status_name unique (workflow_id, status_name, is_deleted)');

\qecho '======================================================='
\qecho 'Create Primary Constraints for workflow_transition'
\qecho  '======================================================='
select create_constraint('pk_workflow_transition_id','alter table workflow_transition add constraint pk_workflow_transition_id  primary key (workflow_transition_id)');
select create_constraint('pk_aud_workflow_transition_id','alter table aud_workflow_transition add constraint pk_aud_workflow_transition_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Unique Key Columns  workflow_transition'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('uk_wft_name','alter table if exists workflow_transition add constraint uk_wft_name unique (workflow_id, transition_name, is_deleted)');

\qecho '======================================================='
\qecho 'Create Primary Constraints for transition_role'
\qecho  '======================================================='
select create_constraint('pk_transition_role_id','alter table transition_role add constraint pk_transition_role_id  primary key (transition_role_id)');
select create_constraint('pk_aud_transition_role_id','alter table aud_transition_role add constraint pk_aud_transition_role_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Unique Key Columns  transition_role'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('uk_trr_role','alter table if exists transition_role add constraint uk_trr_role unique (workflow_transition_id, role_id, is_deleted)');

\qecho '======================================================='
\qecho 'Create Primary Constraints for workflow_assignment'
\qecho  '======================================================='
select create_constraint('pk_workflow_assignment_id','alter table workflow_assignment add constraint pk_workflow_assignment_id  primary key (workflow_assignment_id)');
select create_constraint('pk_aud_workflow_assignment_id','alter table aud_workflow_assignment add constraint pk_aud_workflow_assignment_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Unique Key Columns  workflow_assignment'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('uk_wfa_workflow_study','alter table if exists workflow_assignment add constraint uk_wfa_workflow_study unique (workflow_id, study_id, is_deleted)');

\qecho '======================================================='
\qecho 'Create Primary Constraints for worklist'
\qecho  '======================================================='
select create_constraint('pk_worklist_id','alter table worklist add constraint pk_worklist_id  primary key (worklist_id)');
select create_constraint('pk_aud_worklist_id','alter table aud_worklist add constraint pk_aud_worklist_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Unique Key Columns  worklist'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('uk_wkl_name','alter table if exists worklist add constraint uk_wkl_name unique (workflow_id, worklist_name, is_deleted)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Check Constraints  worklist'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('ck_wkl_type_handler','alter table if exists worklist add constraint ck_wkl_type_handler check (worklist_type = ''CUSTOM'' or (worklist_type = ''SYSTEM'' and handler_name is null))');

\qecho '======================================================='
\qecho 'Create Primary Constraints for worklist_status'
\qecho  '======================================================='
select create_constraint('pk_worklist_status_id','alter table worklist_status add constraint pk_worklist_status_id  primary key (worklist_status_id)');
select create_constraint('pk_aud_worklist_status_id','alter table aud_worklist_status add constraint pk_aud_worklist_status_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Unique Key Columns  worklist_status'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('uk_wkls_status','alter table if exists worklist_status add constraint uk_wkls_status unique (worklist_id, workflow_status_id, is_deleted)');

\qecho '======================================================='
\qecho 'Create Primary Constraints for worklist_role'
\qecho  '======================================================='
select create_constraint('pk_worklist_role_id','alter table worklist_role add constraint pk_worklist_role_id  primary key (worklist_role_id)');
select create_constraint('pk_aud_worklist_role_id','alter table aud_worklist_role add constraint pk_aud_worklist_role_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Unique Key Columns  worklist_role'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('uk_wklr_role','alter table if exists worklist_role add constraint uk_wklr_role unique (worklist_id, role_id, is_deleted)');

\qecho '======================================================='
\qecho 'Create Primary Constraints for worklist_filter'
\qecho  '======================================================='
select create_constraint('pk_worklist_filter_id','alter table worklist_filter add constraint pk_worklist_filter_id  primary key (worklist_filter_id)');
select create_constraint('pk_aud_worklist_filter_id','alter table aud_worklist_filter add constraint pk_aud_worklist_filter_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Check Constraints  worklist_filter'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('ck_wklx_field_source','alter table if exists worklist_filter add constraint ck_wklx_field_source check (field_source in (''ENTITY_COLUMN'', ''ENTITY_ATTRIBUTE''))');
select create_constraint('ck_wklx_operator','alter table if exists worklist_filter add constraint ck_wklx_operator check (operator in (''EQ'', ''NOT_EQ'', ''IN'', ''IS_NOT_EMPTY''))');
select create_constraint('ck_wklx_value_source','alter table if exists worklist_filter add constraint ck_wklx_value_source check ((operator = ''IS_NOT_EMPTY'' and value_source is null) or (operator <> ''IS_NOT_EMPTY'' and value_source in (''CURRENT_USER_NAME'', ''CURRENT_USER_ID'', ''CURRENT_USER_FULLNAME'', ''LITERAL'')))');
select create_constraint('ck_wklx_value_literal','alter table if exists worklist_filter add constraint ck_wklx_value_literal check ((value_source = ''LITERAL'' and value_literal is not null and btrim(value_literal) <> '''') or (value_source is distinct from ''LITERAL'' and value_literal is null))');
select create_constraint('ck_worklist_filter_not_eq_all_roles','alter table if exists worklist_filter add constraint ck_worklist_filter_not_eq_all_roles check (operator <> ''NOT_EQ'' or role_id is null)');

\qecho '======================================================='
\qecho 'Create Primary Constraints for worklist_field'
\qecho  '======================================================='
select create_constraint('pk_worklist_field_id','alter table worklist_field add constraint pk_worklist_field_id  primary key (worklist_field_id)');
select create_constraint('pk_aud_worklist_field_id','alter table aud_worklist_field add constraint pk_aud_worklist_field_id  primary key (AUDIT_ID)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Unique Key Columns  worklist_field'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('uk_wklf_field','alter table if exists worklist_field add constraint uk_wklf_field unique (worklist_id, field_source, field_name, is_deleted)');

\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'Create Check Constraints  worklist_field'
\qecho '------------------------------------------------------------------------------------------------------'

select create_constraint('ck_wklf_field_source','alter table if exists worklist_field add constraint ck_wklf_field_source check (field_source in (''ENTITY_COLUMN'', ''ENTITY_ATTRIBUTE''))');
select create_constraint('ck_wklf_filter_type','alter table if exists worklist_field add constraint ck_wklf_filter_type check (filter_type is null or filter_type in (''text'', ''number'', ''date''))');

\qecho '================================'
\qecho 'ForeignKeys workflow_status'
\qecho '================================'

select create_constraint('fk_wfs_workflow_id','alter table workflow_status add constraint fk_wfs_workflow_id foreign key (workflow_id) references workflows (workflow_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys workflow_transition'
\qecho '================================'

select create_constraint('fk_wft_workflow_id','alter table workflow_transition add constraint fk_wft_workflow_id foreign key (workflow_id) references workflows (workflow_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys workflow_transition'
\qecho '================================'

select create_constraint('fk_wft_from_status_id','alter table workflow_transition add constraint fk_wft_from_status_id foreign key (from_status_id) references workflow_status (workflow_status_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys workflow_transition'
\qecho '================================'

select create_constraint('fk_wft_to_status_id','alter table workflow_transition add constraint fk_wft_to_status_id foreign key (to_status_id) references workflow_status (workflow_status_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys transition_role'
\qecho '================================'

select create_constraint('fk_trr_workflow_transition_id','alter table transition_role add constraint fk_trr_workflow_transition_id foreign key (workflow_transition_id) references workflow_transition (workflow_transition_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys transition_role'
\qecho '================================'

select create_constraint('fk_trr_role_id','alter table transition_role add constraint fk_trr_role_id foreign key (role_id) references role (role_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys workflow_assignment'
\qecho '================================'

select create_constraint('fk_wfa_workflow_id','alter table workflow_assignment add constraint fk_wfa_workflow_id foreign key (workflow_id) references workflows (workflow_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys workflow_assignment'
\qecho '================================'

select create_constraint('fk_wfa_study_id','alter table workflow_assignment add constraint fk_wfa_study_id foreign key (study_id) references study (study_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys worklist'
\qecho '================================'

select create_constraint('fk_wkl_workflow_id','alter table worklist add constraint fk_wkl_workflow_id foreign key (workflow_id) references workflows (workflow_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys worklist_status'
\qecho '================================'

select create_constraint('fk_wkls_worklist_id','alter table worklist_status add constraint fk_wkls_worklist_id foreign key (worklist_id) references worklist (worklist_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys worklist_status'
\qecho '================================'

select create_constraint('fk_wkls_workflow_status_id','alter table worklist_status add constraint fk_wkls_workflow_status_id foreign key (workflow_status_id) references workflow_status (workflow_status_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys worklist_role'
\qecho '================================'

select create_constraint('fk_wklr_worklist_id','alter table worklist_role add constraint fk_wklr_worklist_id foreign key (worklist_id) references worklist (worklist_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys worklist_role'
\qecho '================================'

select create_constraint('fk_wklr_role_id','alter table worklist_role add constraint fk_wklr_role_id foreign key (role_id) references role (role_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys worklist_filter'
\qecho '================================'

select create_constraint('fk_wklx_worklist_id','alter table worklist_filter add constraint fk_wklx_worklist_id foreign key (worklist_id) references worklist (worklist_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys worklist_filter'
\qecho '================================'

select create_constraint('fk_wklx_role_id','alter table worklist_filter add constraint fk_wklx_role_id foreign key (role_id) references role (role_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys worklist_field'
\qecho '================================'

select create_constraint('fk_wklf_worklist_id','alter table worklist_field add constraint fk_wklf_worklist_id foreign key (worklist_id) references worklist (worklist_id)  on delete restrict on update restrict');

\qecho '================================'
\qecho 'ForeignKeys worklist_field'
\qecho '================================'

select create_constraint('fk_wklf_attribute_master_id','alter table worklist_field add constraint fk_wklf_attribute_master_id foreign key (attribute_master_id) references attribute_master (attribute_master_id)  on delete restrict on update restrict');
