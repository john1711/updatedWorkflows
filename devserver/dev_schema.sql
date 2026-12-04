/*
 * Platform stand-in for a standalone dev database (devserver/setup-db.js).
 *
 * NOT part of the icoreDB deliverable. In icorev5 every object below already
 * exists; this file recreates just enough of it — same table and column names,
 * same helper functions, a real audit trigger on storage_attribute_value — for
 * the workflow DDL and the API to run against an otherwise empty database.
 *
 * Only `storage` records exist here. The other supported entities have no
 * tables, so a workflow on them can be authored (Draft) but not assigned.
 */

/* ---------------- platform helpers (icore_functions.sql) ---------------- */

create table if not exists db_system_user (
   db_system_user_id   bigserial primary key,
   user_name           varchar(100) not null,
   is_deleted          int not null default 0
);

create table if not exists audit_table_list (
   audit_table_list_id bigserial primary key,
   owner               text,
   table_name          text,
   synonym_name        text,
   audit_table_name    text,
   sequence_name       text,
   tbi_name            text,
   tbd_name            text,
   taiu_name           text,
   audit_status        int,
   trigger_status      int,
   created_by          varchar(100),
   modified_by         varchar(100),
   date_created        timestamp default current_timestamp(0)
);

/* Skips a constraint/index that already exists by name, as icorev5's do. */
create or replace function create_constraint(i_constraint_name text, i_create_constraint_cmd text)
returns void language plpgsql as $$
begin
  if exists (select 1 from pg_constraint where lower(conname) = lower(i_constraint_name)) then
    return;
  end if;
  execute i_create_constraint_cmd;
end;
$$;

create or replace function create_index(i_index_name text, i_create_index_cmd text)
returns void language plpgsql as $$
begin
  if exists (select 1 from pg_class where relkind = 'i' and lower(relname) = lower(i_index_name)) then
    return;
  end if;
  execute i_create_index_cmd;
end;
$$;

/* ---------------- reference tables ---------------- */

create table if not exists role (
   role_id              bigserial primary key,
   role_name            text not null,
   role_label           text,
   active               boolean default true,
   is_deleted           int not null default 0,
   change_reason_detail text,
   date_created         timestamp default current_timestamp(0) not null,
   created_by           varchar(100) not null,
   date_modified        timestamp,
   modified_by          varchar(100),
   subdomain            varchar(30)
);

create table if not exists user_master (
   user_master_id       bigserial primary key,
   title                text,
   name                 text,
   mname                text,
   lname                text,
   email                text,
   user_name            text not null,
   active               boolean default true,
   is_deleted           int not null default 0,
   change_reason_detail text,
   date_created         timestamp default current_timestamp(0) not null,
   created_by           varchar(100) not null,
   date_modified        timestamp,
   modified_by          varchar(100),
   subdomain            varchar(30)
);

/*
 * Which roles a user holds. icorev5 derives the caller's role from the JWT and
 * its own user/role tables; the dev server takes it from `x-role-id`, so this
 * exists only so /api/v2/_dev/identities can list the pairs the sample data
 * sets up instead of the frontend hard-coding them.
 */
create table if not exists user_role (
   user_role_id         bigserial primary key,
   user_master_id       bigint not null references user_master (user_master_id),
   role_id              bigint not null references role (role_id),
   is_deleted           int not null default 0,
   date_created         timestamp default current_timestamp(0) not null,
   created_by           varchar(100) not null,
   date_modified        timestamp,
   modified_by          varchar(100)
);

create or replace function validate_user(i_user_name character varying)
returns boolean language sql as $$
  select exists (select 1 from (select user_name as val from user_master where (is_deleted = 0 or is_deleted = user_master_id)
                                union all
                                select user_name as val from db_system_user where is_deleted = 0) a
                  where val = $1);
$$;

create table if not exists study (
   study_id             bigserial primary key,
   study_identifier     text not null,
   short_name           text,
   long_name            text,
   description          text,
   study_title          text,
   study_status         text,
   study_type           text,
   is_deleted           int not null default 0,
   change_reason_detail text,
   date_created         timestamp default current_timestamp(0) not null,
   created_by           varchar(100) not null,
   date_modified        timestamp,
   modified_by          varchar(100),
   subdomain            varchar(30)
);

create table if not exists attribute_master (
   attribute_master_id  bigserial primary key,
   attribute_name       text not null,
   description          text,
   data_type            text,
   is_deleted           int not null default 0,
   change_reason_detail text,
   date_created         timestamp default current_timestamp(0) not null,
   created_by           varchar(100) not null,
   date_modified        timestamp,
   modified_by          varchar(100),
   subdomain            varchar(30),
   constraint uk_am_attribute_name unique (attribute_name, is_deleted)
);

create table if not exists study_attribute (
   study_attribute_id   bigserial primary key,
   -- Nullable, as in icorev5: a row with no study declares the attribute for
   -- the entity in every study.
   study_id             bigint references study (study_id),
   entity               text not null,
   attribute_name       text not null,
   display_name         text,
   display_order        int,
   value                text,
   default_value        text,
   is_required          boolean default false,
   is_deleted           int not null default 0,
   change_reason_detail text,
   date_created         timestamp default current_timestamp(0) not null,
   created_by           varchar(100) not null,
   date_modified        timestamp,
   modified_by          varchar(100),
   subdomain            varchar(30),
   constraint uk_sa_study_id_entity_attribute_name unique (study_id, entity, attribute_name, is_deleted)
);

/* ---------------- the storage entity ---------------- */

/* Scoped to a study by reference_type = 'study' and reference_id = study_identifier (helperFunction.js). */
create table if not exists storage_object (
   storage_object_id    bigserial primary key,
   reference_type       text,
   reference_id         text,
   file_data_type       text,
   file_path            text,
   file_status          text,
   version              int,
   import_id            uuid,
   is_deleted           int not null default 0,
   change_reason_detail text,
   date_created         timestamp default current_timestamp(0) not null,
   created_by           varchar(100) not null,
   date_modified        timestamp,
   modified_by          varchar(100),
   subdomain            varchar(30)
);

create table if not exists storage_attribute_value (
   storage_attribute_value_id bigserial primary key,
   storage_object_id    bigint not null references storage_object (storage_object_id),
   attribute_name       text not null,
   attribute_value      text,
   is_deleted           int not null default 0,
   change_reason_detail text,
   date_created         timestamp default current_timestamp(0) not null,
   created_by           varchar(100) not null,
   date_modified        timestamp,
   modified_by          varchar(100),
   subdomain            varchar(30)
);

create table if not exists aud_storage_attribute_value (
   audit_id             bigserial primary key,
   storage_attribute_value_id bigint,
   storage_object_id    bigint,
   attribute_name       text,
   attribute_value      text,
   is_deleted           int,
   change_reason_detail text,
   date_created         timestamp,
   created_by           varchar(100),
   date_modified        timestamp,
   modified_by          varchar(100),
   subdomain            varchar(30),
   changed_by           varchar(100) not null,
   date_changed         timestamp default current_timestamp(0) not null,
   change_reason        varchar(3) not null
);

/* The index the queue query needs (design doc 8, DB-team hand-off). */
create index if not exists idx_sav_attr_name_value on storage_attribute_value (attribute_name, attribute_value) where is_deleted = 0;
create index if not exists idx_sav_storage_object_id on storage_attribute_value (storage_object_id);

/* Same contract as icorev5's generated taiu_* trigger: ADD / MOD / DEL audit rows, valid users only. */
create or replace function fct_taiu_storage_attribute_value()
returns trigger language plpgsql as $$
declare
  v_user varchar(100) := case when tg_op = 'INSERT' then new.created_by else new.modified_by end;
begin
  if v_user is null then
    raise exception 'USER_NAME not provided';
  end if;
  if validate_user(v_user) = false then
    raise exception 'Not a valid User';
  end if;
  insert into aud_storage_attribute_value (storage_attribute_value_id, storage_object_id, attribute_name, attribute_value, is_deleted,
                                           change_reason_detail, date_created, created_by, date_modified, modified_by, subdomain,
                                           changed_by, change_reason)
  values (new.storage_attribute_value_id, new.storage_object_id, new.attribute_name, new.attribute_value, new.is_deleted,
          new.change_reason_detail, new.date_created, new.created_by, new.date_modified, new.modified_by, new.subdomain,
          v_user, case when tg_op = 'INSERT' then 'ADD' when new.is_deleted = 0 then 'MOD' else 'DEL' end);
  return null;
end;
$$;

drop trigger if exists taiu_storage_attribute_value on storage_attribute_value;
create trigger taiu_storage_attribute_value after insert or update on storage_attribute_value
for each row execute procedure fct_taiu_storage_attribute_value();
