-- docs_merge 시험. 빈 시험용 Postgres에서만 돌려요 (실제 장부 서버에서 실행하지 않기):
--   psql -v ON_ERROR_STOP=1 -f tests/docs_merge.sql   (저장소 맨 위 폴더에서)
create role anon; create role authenticated;
create schema auth; grant usage on schema auth to public;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create table public.docs(owner uuid not null default auth.uid(), collection text, id text, data jsonb not null default '{}',
  version int not null default 1, updated_at timestamptz default now(), primary key(owner,collection,id));
create function public.docs_touch() returns trigger language plpgsql as $$ begin if tg_op='UPDATE' then new.version:=old.version+1; end if; return new; end $$;
create trigger docs_touch before insert or update on public.docs for each row execute function public.docs_touch();
alter table public.docs enable row level security;
create policy "own docs" on public.docs for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
grant select, insert, update, delete on public.docs to authenticated;
\ir ../supabase/6_docs_merge.sql
\set me '''00000000-0000-0000-0000-000000000001'''
\set friend '''00000000-0000-0000-0000-000000000002'''
insert into public.docs(owner,collection,id,data) values (:me,'c','x','{"a":1,"b":1}'),(:friend,'c','x','{"a":100}'),(:friend,'c','y','{"a":100}');
select set_config('test.uid', :me, false);
set role authenticated;
do $$ declare r jsonb; begin
  r := public.docs_merge('c','x','{"a":2}');      assert r = '{"status":"ok","version":2,"data":{"a":2,"b":1}}', r::text;
  r := public.docs_merge('c','x','{"b":3}',2);    assert r->>'status'='ok' and r->'data'='{"a":2,"b":3}', r::text;
  r := public.docs_merge('c','x','{"b":9}',2);    assert r = '{"status":"conflict","version":3,"data":{"a":2,"b":3}}', r::text;
  r := public.docs_merge('c','y','{"a":0}');      assert r = '{"status":"not_found"}', '친구 기록에 닿음 '||r::text;
  begin perform public.docs_merge('c','x','[1]'); assert false, '배열을 받음'; exception when raise_exception then null; end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.docs where owner='00000000-0000-0000-0000-000000000002' and data='{"a":100}' and version=1)=2, '친구 기록이 바뀜';
  assert not has_function_privilege('anon','public.docs_merge(text,text,jsonb,int)','execute'), '로그인 없이 실행 가능';
end $$;
\echo docs_merge 시험 통과
