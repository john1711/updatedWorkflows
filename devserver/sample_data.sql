/*
 * Design doc §4 sample data for the dev database (loaded by devserver/seed.js
 * into a fresh workflow_v2_dev). Ids are explicit so they stay stable across
 * reseeds; the frontend reads them rather than repeating them:
 *
 *   role 1 Workflow Admin   admin@indx.ai
 *   role 3 Image Reviewer   rita.reviewer
 *   role 4 Analyst          ana.analyst
 *   role 5 QC Lead          quinn.lead
 *   role 6 Senior Analyst   sam.senior
 *   role 7 Lab Tech         lee.tech
 *   role 8 Consent Officer  cora.consent
 *
 * Those pairs are rows in `user_role`, which /api/v2/_dev/identities serves to
 * the studio's identity switcher.
 *
 * Studies 3, 5 and 9 carry storage images and the image_workflow_status
 * attribute; study 9 has no scan_date (isAvailable = false); only study 5 has
 * biopsy_site; study 3 also has consent_workflow_status for a second workflow
 * over the same records. Study 11 has images but no status attribute yet, for
 * the studio's "create attribute" path.
 *
 * Workflow rows are NOT created here: seed.js builds them through the API.
 */

insert into db_system_user (user_name) values ('icore');

insert into role (role_id, role_name, role_label, created_by) values
  (1, 'Workflow Admin', 'Workflow Admin', 'icore'),
  (3, 'Image Reviewer', 'Image Reviewer', 'icore'),
  (4, 'Analyst', 'Analyst', 'icore'),
  (5, 'QC Lead', 'QC Lead', 'icore'),
  (6, 'Senior Analyst', 'Senior Analyst', 'icore'),
  (7, 'Lab Tech', 'Lab Tech', 'icore'),
  (8, 'Consent Officer', 'Consent Officer', 'icore');
select setval('role_role_id_seq', 100);

insert into user_master (user_master_id, name, lname, email, user_name, created_by) values
  (1, 'Ada', 'Admin', 'admin@indx.ai', 'admin@indx.ai', 'icore'),
  (2, 'Rita', 'Reviewer', 'rita.reviewer@indx.ai', 'rita.reviewer', 'icore'),
  (3, 'Ana', 'Analyst', 'ana.analyst@indx.ai', 'ana.analyst', 'icore'),
  (4, 'Quinn', 'Lead', 'quinn.lead@indx.ai', 'quinn.lead', 'icore'),
  (5, 'Sam', 'Senior', 'sam.senior@indx.ai', 'sam.senior', 'icore'),
  (6, 'Lee', 'Tech', 'lee.tech@indx.ai', 'lee.tech', 'icore'),
  (7, 'Cora', 'Consent', 'cora.consent@indx.ai', 'cora.consent', 'icore');
select setval('user_master_user_master_id_seq', 100);

/* The (role, user) pairs the studio's dev identity switcher offers. */
insert into user_role (user_master_id, role_id, created_by) values
  (1, 1, 'icore'),
  (2, 3, 'icore'),
  (3, 4, 'icore'),
  (4, 5, 'icore'),
  (5, 6, 'icore'),
  (6, 7, 'icore'),
  (7, 8, 'icore');

insert into study (study_id, study_identifier, short_name, long_name, created_by) values
  (3, 'STUDY-003', 'Imaging Pilot', 'Imaging Pilot Study', 'icore'),
  (5, 'STUDY-005', 'Oncology Biopsy', 'Oncology Biopsy Study', 'icore'),
  (9, 'STUDY-009', 'Radiology Archive', 'Radiology Archive Study', 'icore'),
  (11, 'STUDY-011', 'Imaging Expansion', 'Imaging Expansion Study', 'icore');
select setval('study_study_id_seq', 100);

insert into attribute_master (attribute_name, data_type, description, created_by) values
  ('image_workflow_status', 'text', 'Single Image workflow status (workflow_status_id)', 'icore'),
  ('consent_workflow_status', 'text', 'Consent Review workflow status (workflow_status_id)', 'icore'),
  ('image_modality', 'text', 'Imaging modality', 'icore'),
  ('scan_date', 'date', 'Date of scan', 'icore'),
  ('tumor_stage', 'text', 'Tumor stage', 'icore'),
  ('biopsy_site', 'text', 'Biopsy site', 'icore'),
  ('assigned_reviewer', 'text', 'User assigned to review the image', 'icore'),
  ('assigned_analyst', 'text', 'User assigned to action the image', 'icore'),
  ('actioned_by', 'text', 'User who marked the image (Not) Actionable', 'icore');

insert into study_attribute (study_id, entity, attribute_name, display_name, display_order, created_by)
select s.study_id, 'storage', a.name, a.label, a.ord, 'icore'
  from (values (3), (5), (9)) s(study_id)
  cross join (values ('image_workflow_status', 'Image workflow status', 1), ('image_modality', 'Modality', 2), ('scan_date', 'Scan date', 3),
                     ('tumor_stage', 'Tumor stage', 4), ('assigned_reviewer', 'Assigned reviewer', 5),
                     ('assigned_analyst', 'Assigned analyst', 6), ('actioned_by', 'Actioned by', 7),
                     ('biopsy_site', 'Biopsy site', 8)) a(name, label, ord);
-- Every study the Single Image workflow is assigned to defines every attribute
-- its worklists read: assigning or saving otherwise is refused
-- (ATTRIBUTES_MISSING). Only study 5 holds biopsy_site values.
insert into study_attribute (study_id, entity, attribute_name, display_name, display_order, created_by) values
  (3, 'storage', 'consent_workflow_status', 'Consent workflow status', 9, 'icore'),
  (11, 'storage', 'image_modality', 'Modality', 1, 'icore'),
  (11, 'storage', 'scan_date', 'Scan date', 2, 'icore');

insert into storage_object (storage_object_id, reference_type, reference_id, file_data_type, file_path, import_id, created_by)
select v.id, 'study', v.study, 'image', v.path, gen_random_uuid(), v.who
  from (values
    (3001, 'STUDY-003', '/imaging/STUDY-003/IMG-3001.svs', 'lee.tech'),
    (3002, 'STUDY-003', '/imaging/STUDY-003/IMG-3002.svs', 'admin@indx.ai'),
    (3003, 'STUDY-003', '/imaging/STUDY-003/IMG-3003.svs', 'lee.tech'),
    (3004, 'STUDY-003', '/imaging/STUDY-003/IMG-3004.svs', 'admin@indx.ai'),
    (3005, 'STUDY-003', '/imaging/STUDY-003/IMG-3005.svs', 'admin@indx.ai'),
    (3006, 'STUDY-003', '/imaging/STUDY-003/IMG-3006.svs', 'admin@indx.ai'),
    (3007, 'STUDY-003', '/imaging/STUDY-003/IMG-3007.svs', 'lee.tech'),
    (3008, 'STUDY-003', '/imaging/STUDY-003/IMG-3008.svs', 'admin@indx.ai'),
    (5001, 'STUDY-005', '/imaging/STUDY-005/IMG-5001.svs', 'admin@indx.ai'),
    (5002, 'STUDY-005', '/imaging/STUDY-005/IMG-5002.svs', 'admin@indx.ai'),
    (5003, 'STUDY-005', '/imaging/STUDY-005/IMG-5003.svs', 'lee.tech'),
    (5004, 'STUDY-005', '/imaging/STUDY-005/IMG-5004.svs', 'admin@indx.ai'),
    (5005, 'STUDY-005', '/imaging/STUDY-005/IMG-5005.svs', 'admin@indx.ai'),
    (9001, 'STUDY-009', '/imaging/STUDY-009/IMG-9001.svs', 'admin@indx.ai'),
    (9002, 'STUDY-009', '/imaging/STUDY-009/IMG-9002.svs', 'admin@indx.ai'),
    (9003, 'STUDY-009', '/imaging/STUDY-009/IMG-9003.svs', 'admin@indx.ai'),
    (11001, 'STUDY-011', '/imaging/STUDY-011/IMG-11001.svs', 'admin@indx.ai'),
    (11002, 'STUDY-011', '/imaging/STUDY-011/IMG-11002.svs', 'admin@indx.ai')
  ) v(id, study, path, who);
select setval('storage_object_storage_object_id_seq', 20000);

insert into storage_attribute_value (storage_object_id, attribute_name, attribute_value, created_by)
select v.id, v.name, v.value, 'admin@indx.ai'
  from (values
    (3001, 'image_modality', 'MRI'), (3001, 'scan_date', '2026-01-02'), (3001, 'assigned_reviewer', 'rita.reviewer'),
    (3002, 'image_modality', 'CT'),  (3002, 'scan_date', '2026-01-05'), (3002, 'assigned_reviewer', 'rita.reviewer'),
    (3003, 'image_modality', 'MRI'), (3003, 'scan_date', '2026-01-09'), (3003, 'assigned_reviewer', 'rita.reviewer'),
    (3004, 'image_modality', 'PET'), (3004, 'scan_date', '2026-01-12'), (3004, 'assigned_reviewer', 'rita.reviewer'),
    (3004, 'assigned_analyst', 'ana.analyst'), (3004, 'tumor_stage', 'II'),
    (3005, 'image_modality', 'CT'),  (3005, 'scan_date', '2026-01-15'), (3005, 'assigned_reviewer', 'rita.reviewer'),
    (3005, 'assigned_analyst', 'ana.analyst'), (3005, 'tumor_stage', 'III'),
    (3006, 'image_modality', 'MRI'), (3006, 'scan_date', '2026-01-20'), (3006, 'assigned_reviewer', 'rita.reviewer'),
    (3006, 'tumor_stage', 'I'),
    (3007, 'image_modality', 'CT'),  (3007, 'scan_date', '2026-02-01'),
    (3008, 'image_modality', 'MRI'), (3008, 'scan_date', '2026-02-03'),
    (5001, 'image_modality', 'MRI'), (5001, 'scan_date', '2026-03-01'), (5001, 'assigned_reviewer', 'rita.reviewer'),
    (5002, 'image_modality', 'CT'),  (5002, 'scan_date', '2026-03-04'), (5002, 'assigned_reviewer', 'rita.reviewer'),
    (5002, 'assigned_analyst', 'ana.analyst'), (5002, 'tumor_stage', 'IV'), (5002, 'biopsy_site', 'Liver'),
    (5003, 'image_modality', 'PET'), (5003, 'scan_date', '2026-03-08'),
    (5004, 'image_modality', 'MRI'), (5004, 'scan_date', '2026-03-10'),
    (5005, 'image_modality', 'CT'),  (5005, 'scan_date', '2026-03-12'), (5005, 'assigned_reviewer', 'rita.reviewer'),
    (5005, 'assigned_analyst', 'sam.senior'), (5005, 'tumor_stage', 'II'), (5005, 'biopsy_site', 'Lung'),
    (9001, 'image_modality', 'MRI'), (9001, 'assigned_reviewer', 'rita.reviewer'),
    (9002, 'image_modality', 'CT'),
    (9003, 'image_modality', 'PET'), (9003, 'assigned_reviewer', 'rita.reviewer'), (9003, 'assigned_analyst', 'ana.analyst'),
    (9003, 'tumor_stage', 'I'),
    (11001, 'image_modality', 'MRI'), (11001, 'scan_date', '2026-04-01'),
    (11002, 'image_modality', 'CT'),  (11002, 'scan_date', '2026-04-02')
  ) v(id, name, value);
