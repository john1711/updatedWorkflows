/*==============================================================*/
/* WORKFLOW V2: TRIGGERS                                        */
/* Generated for the workflow v2 redesign; mirrors the     */
/* conventions of icore_*.sql so it can be merged into them. */
/*==============================================================*/

drop trigger  if exists tbd_workflows on workflows cascade;

drop trigger  if exists taiu_workflows on workflows cascade;

drop trigger  if exists tbi_workflows on workflows cascade;

drop trigger  if exists tbu_workflows on workflows cascade;

drop trigger  if exists tbd_workflow_status on workflow_status cascade;

drop trigger  if exists taiu_workflow_status on workflow_status cascade;

drop trigger  if exists tbi_workflow_status on workflow_status cascade;

drop trigger  if exists tbu_workflow_status on workflow_status cascade;

drop trigger  if exists tbd_workflow_transition on workflow_transition cascade;

drop trigger  if exists taiu_workflow_transition on workflow_transition cascade;

drop trigger  if exists tbi_workflow_transition on workflow_transition cascade;

drop trigger  if exists tbu_workflow_transition on workflow_transition cascade;

drop trigger  if exists tbd_transition_role on transition_role cascade;

drop trigger  if exists taiu_transition_role on transition_role cascade;

drop trigger  if exists tbi_transition_role on transition_role cascade;

drop trigger  if exists tbu_transition_role on transition_role cascade;

drop trigger  if exists tbd_workflow_assignment on workflow_assignment cascade;

drop trigger  if exists taiu_workflow_assignment on workflow_assignment cascade;

drop trigger  if exists tbi_workflow_assignment on workflow_assignment cascade;

drop trigger  if exists tbu_workflow_assignment on workflow_assignment cascade;

drop trigger  if exists tbd_worklist on worklist cascade;

drop trigger  if exists taiu_worklist on worklist cascade;

drop trigger  if exists tbi_worklist on worklist cascade;

drop trigger  if exists tbu_worklist on worklist cascade;

drop trigger  if exists tbd_worklist_status on worklist_status cascade;

drop trigger  if exists taiu_worklist_status on worklist_status cascade;

drop trigger  if exists tbi_worklist_status on worklist_status cascade;

drop trigger  if exists tbu_worklist_status on worklist_status cascade;

drop trigger  if exists tbd_worklist_role on worklist_role cascade;

drop trigger  if exists taiu_worklist_role on worklist_role cascade;

drop trigger  if exists tbi_worklist_role on worklist_role cascade;

drop trigger  if exists tbu_worklist_role on worklist_role cascade;

drop trigger  if exists tbd_worklist_filter on worklist_filter cascade;

drop trigger  if exists taiu_worklist_filter on worklist_filter cascade;

drop trigger  if exists tbi_worklist_filter on worklist_filter cascade;

drop trigger  if exists tbu_worklist_filter on worklist_filter cascade;

drop trigger  if exists tbd_worklist_field on worklist_field cascade;

drop trigger  if exists taiu_worklist_field on worklist_field cascade;

drop trigger  if exists tbi_worklist_field on worklist_field cascade;

drop trigger  if exists tbu_worklist_field on worklist_field cascade;


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: workflows'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_workflows()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_workflows
before delete on workflows
for each row execute procedure fct_tbd_workflows();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: workflows'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_workflows()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_workflows
after insert or update on workflows
for each row execute procedure fct_taiu_workflows();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: workflows'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_workflows()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_workflows
before insert on workflows
for each row execute procedure fct_tbi_workflows();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: workflows'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_workflows()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_workflows
before update on workflows
for each row execute procedure fct_tbu_workflows();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: workflow_status'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_workflow_status()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_workflow_status
before delete on workflow_status
for each row execute procedure fct_tbd_workflow_status();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: workflow_status'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_workflow_status()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_workflow_status
after insert or update on workflow_status
for each row execute procedure fct_taiu_workflow_status();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: workflow_status'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_workflow_status()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_workflow_status
before insert on workflow_status
for each row execute procedure fct_tbi_workflow_status();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: workflow_status'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_workflow_status()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_workflow_status
before update on workflow_status
for each row execute procedure fct_tbu_workflow_status();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: workflow_transition'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_workflow_transition()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_workflow_transition
before delete on workflow_transition
for each row execute procedure fct_tbd_workflow_transition();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: workflow_transition'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_workflow_transition()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_workflow_transition
after insert or update on workflow_transition
for each row execute procedure fct_taiu_workflow_transition();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: workflow_transition'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_workflow_transition()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_workflow_transition
before insert on workflow_transition
for each row execute procedure fct_tbi_workflow_transition();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: workflow_transition'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_workflow_transition()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_workflow_transition
before update on workflow_transition
for each row execute procedure fct_tbu_workflow_transition();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: transition_role'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_transition_role()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_transition_role
before delete on transition_role
for each row execute procedure fct_tbd_transition_role();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: transition_role'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_transition_role()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_transition_role
after insert or update on transition_role
for each row execute procedure fct_taiu_transition_role();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: transition_role'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_transition_role()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_transition_role
before insert on transition_role
for each row execute procedure fct_tbi_transition_role();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: transition_role'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_transition_role()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_transition_role
before update on transition_role
for each row execute procedure fct_tbu_transition_role();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: workflow_assignment'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_workflow_assignment()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_workflow_assignment
before delete on workflow_assignment
for each row execute procedure fct_tbd_workflow_assignment();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: workflow_assignment'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_workflow_assignment()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_workflow_assignment
after insert or update on workflow_assignment
for each row execute procedure fct_taiu_workflow_assignment();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: workflow_assignment'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_workflow_assignment()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_workflow_assignment
before insert on workflow_assignment
for each row execute procedure fct_tbi_workflow_assignment();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: workflow_assignment'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_workflow_assignment()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_workflow_assignment
before update on workflow_assignment
for each row execute procedure fct_tbu_workflow_assignment();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: worklist'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_worklist()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_worklist
before delete on worklist
for each row execute procedure fct_tbd_worklist();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: worklist'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_worklist()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_worklist
after insert or update on worklist
for each row execute procedure fct_taiu_worklist();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: worklist'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_worklist()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_worklist
before insert on worklist
for each row execute procedure fct_tbi_worklist();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: worklist'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_worklist()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_worklist
before update on worklist
for each row execute procedure fct_tbu_worklist();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: worklist_status'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_worklist_status()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_worklist_status
before delete on worklist_status
for each row execute procedure fct_tbd_worklist_status();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: worklist_status'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_worklist_status()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_worklist_status
after insert or update on worklist_status
for each row execute procedure fct_taiu_worklist_status();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: worklist_status'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_worklist_status()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_worklist_status
before insert on worklist_status
for each row execute procedure fct_tbi_worklist_status();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: worklist_status'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_worklist_status()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_worklist_status
before update on worklist_status
for each row execute procedure fct_tbu_worklist_status();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: worklist_role'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_worklist_role()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_worklist_role
before delete on worklist_role
for each row execute procedure fct_tbd_worklist_role();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: worklist_role'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_worklist_role()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_worklist_role
after insert or update on worklist_role
for each row execute procedure fct_taiu_worklist_role();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: worklist_role'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_worklist_role()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_worklist_role
before insert on worklist_role
for each row execute procedure fct_tbi_worklist_role();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: worklist_role'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_worklist_role()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_worklist_role
before update on worklist_role
for each row execute procedure fct_tbu_worklist_role();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: worklist_filter'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_worklist_filter()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_worklist_filter
before delete on worklist_filter
for each row execute procedure fct_tbd_worklist_filter();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: worklist_filter'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_worklist_filter()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_worklist_filter
after insert or update on worklist_filter
for each row execute procedure fct_taiu_worklist_filter();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: worklist_filter'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_worklist_filter()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_worklist_filter
before insert on worklist_filter
for each row execute procedure fct_tbi_worklist_filter();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: worklist_filter'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_worklist_filter()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_worklist_filter
before update on worklist_filter
for each row execute procedure fct_tbu_worklist_filter();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBD TRIGGERS: worklist_field'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbd_worklist_field()
returns trigger
as $$
	begin
		return old;
	end;
$$
language 'plpgsql';

create trigger tbd_worklist_field
before delete on worklist_field
for each row execute procedure fct_tbd_worklist_field();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TAIU TRIGGERS: worklist_field'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_taiu_worklist_field()
returns trigger
as $$
	begin
		return null;
	end;
$$
language 'plpgsql';

create trigger taiu_worklist_field
after insert or update on worklist_field
for each row execute procedure fct_taiu_worklist_field();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBI TRIGGERS: worklist_field'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbi_worklist_field()
returns trigger
as $$
	begin
		new.date_created := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbi_worklist_field
before insert on worklist_field
for each row execute procedure fct_tbi_worklist_field();


\qecho '------------------------------------------------------------------------------------------------------'
\qecho 'CREATE TBU TRIGGERS: worklist_field'
\qecho '------------------------------------------------------------------------------------------------------'
create or replace function fct_tbu_worklist_field()
returns trigger
as $$
	begin
		if validate_user(new.modified_by)=false then
			raise exception 'Invalid User';
		end if;
		new.date_modified := current_timestamp(0);
		return new;
	end;
$$
language 'plpgsql';

create trigger tbu_worklist_field
before update on worklist_field
for each row execute procedure fct_tbu_worklist_field();

