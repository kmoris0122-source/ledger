-- 7_backup.sql 시험. 빈 시험용 Postgres에서만 (실제 장부 서버에서 실행하지 않기):
--   psql -v ON_ERROR_STOP=1 -f tests/backup.sql
create role anon; create role authenticated;
create schema auth; grant usage on schema auth to public; create schema cron;
create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create table public.docs(owner uuid not null default auth.uid(), collection text, id text, data jsonb not null default '{}',
  version int not null default 1, updated_at timestamptz default now(), primary key(owner,collection,id));
create function public.docs_touch() returns trigger language plpgsql as $$ begin if tg_op='UPDATE' then new.version:=old.version+1; end if; return new; end $$;
create trigger docs_touch before insert or update on public.docs for each row execute function public.docs_touch();
alter table public.docs enable row level security;
create policy "own docs" on public.docs for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
grant select, insert, update, delete on public.docs to authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
\ir ../supabase/7_backup.sql
\ir ../supabase/7_backup.sql
\set me '''00000000-0000-0000-0000-000000000001'''
\set friend '''00000000-0000-0000-0000-000000000002'''
insert into auth.users values (:me),(:friend);
insert into public.docs(owner,collection,id,data) select :me,'expenses','e'||g,jsonb_build_object('amount',g) from generate_series(1,1500) g;
insert into public.docs(owner,collection,id,data) values (:friend,'expenses','e1','{"amount":777}'),(:friend,'expenses','f','{"amount":1}');
select public.docs_backup_daily(); select public.docs_backup_daily();
do $$ begin assert (select count(*) from public.docs_backups)=2, '하루에 계정마다 하나'; assert (select max(n) from public.docs_backups)=1500, '1,000건 넘게 모두'; end $$;
create table t(k text, v bigint); insert into t select owner::text, id from public.docs_backups; grant select on t to authenticated;
select set_config('test.uid', :me, false); set role authenticated;
delete from public.docs where id in ('e1','e2'); update public.docs set data='{"amount":0}' where id='e3'; insert into public.docs(collection,id,data) values('expenses','new','{"amount":5}');
do $$ declare b bigint := (select v from t where k like '%1'); f bigint := (select v from t where k like '%2'); r jsonb; begin
  assert (select count(*) from public.docs_backups)=1, '남의 백업이 보임';
  r := public.docs_restore(b); assert jsonb_array_length(r->'missing')=2 and jsonb_array_length(r->'changed')=1, r::text;
  assert (select count(*) from public.docs)=1499, '미리보기가 기록을 바꿈';
  begin perform public.docs_restore(f,null,false,true); assert false,'남의 백업으로 복원됨'; exception when raise_exception then null; end;
  begin insert into public.docs_backups(owner,kind,n,data) values(auth.uid(),'daily',0,'[]'); assert false,'직접 쓰기 됨'; exception when insufficient_privilege then null; end;
  begin perform public.docs_backup_daily(); assert false; exception when insufficient_privilege then null; end;
  begin perform public._docs_backup_take(auth.uid(),'daily'); assert false; exception when insufficient_privilege then null; end;
  -- 잘못된 줄이 하나라도 있으면 아무것도 바꾸지 않음
  begin perform public.docs_restore(null,'[{"collection":"expenses","id":"e1","data":{}},{"collection":"expenses","id":"e2"}]',false,true); assert false; exception when raise_exception then null; end;
  assert not exists(select 1 from public.docs where id='e1');
  r := public.docs_restore(b,null,false,true); assert r='{"added":2,"changed":0}', r::text;
  assert (select data->>'amount' from public.docs where id='e3')='0' and exists(select 1 from public.docs where id='new');
  r := public.docs_restore(b,null,true,true); assert r='{"added":0,"changed":1}', r::text;
  assert (select data->>'amount' from public.docs where id='e3')='3' and exists(select 1 from public.docs where id='new');
  assert (select count(*) from public.docs_backups where kind='before_restore')=2, '복원 직전 보관';
  -- 파일의 rows: 적힌 계정과 상관없이 내 기록으로만 들어감
  r := public.docs_restore(null,'[{"collection":"expenses","id":"z","data":{"amount":9}}]',false,true); assert r='{"added":1,"changed":0}';
end $$;
-- 적용 도중 서버 오류: 보관·되살린 것까지 전부 취소
reset role;
create function boom() returns trigger language plpgsql as $$ begin if new.id='e1400' then raise exception 'boom'; end if; return new; end $$;
create trigger boom before insert on public.docs for each row execute function boom();
delete from public.docs where owner=:me; 
set role authenticated;
do $$ declare b bigint := (select v from t where k like '%1'); n int := (select count(*) from public.docs_backups); begin
  begin perform public.docs_restore(b,null,false,true); assert false; exception when raise_exception then null; end;
  assert (select count(*) from public.docs)=0 and (select count(*) from public.docs_backups)=n, '일부만 복원됨';
end $$;
reset role;
do $$ begin
  assert (select data->>'amount' from public.docs where owner::text like '%2' and id='e1')='777' and (select count(*) from public.docs where owner::text like '%2')=2, '친구 기록이 바뀜';
  assert not has_function_privilege('anon','public.docs_restore(bigint,jsonb,boolean,boolean)','execute') and not has_table_privilege('anon','public.docs_backups','select');
  update public.docs_backups set taken_at = now()-interval '40 days'; perform public.docs_backup_daily();
  assert (select count(*) from public.docs_backups where owner::text like '%1')=1, '기록이 사라진 계정의 마지막 백업은 남김';
  assert (select count(*) from public.docs_backups where owner::text like '%2')=1 and (select max(taken_at) from public.docs_backups)>now()-interval '1 day', '오래된 것은 지움';
end $$;
\echo 백업 시험 통과
