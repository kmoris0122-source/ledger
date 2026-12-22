-- 전체 백업·복원. 여러 번 실행해도 괜찮아요. (pg_cron 확장이 켜져 있어야 해요)
-- · 매일 새벽 4:07(한국 시각)에 계정마다 기록 전체를 docs_backups에 한 줄로 보관, 30일 지난 것은 지움
-- · 복원은 docs_restore로만: 미리보기(p_apply=false) → 적용(p_apply=true). 한 트랜잭션이라 중간에 실패하면 전부 취소
-- · 백업 뒤에 새로 쓴 기록은 어떤 경우에도 지우지 않음
-- 한계: 같은 프로젝트 안에 있어서 프로젝트가 사라지면 같이 없어져요. 앱에서 파일로도 받아 두세요.
create table if not exists public.docs_backups (
  id bigint generated always as identity primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('daily','before_restore')),
  taken_at timestamptz not null default now(),
  n int not null,
  data jsonb not null   -- [{collection,id,data}, …]
);
create index if not exists docs_backups_owner on public.docs_backups(owner, taken_at desc);
alter table public.docs_backups enable row level security;
drop policy if exists "own backups" on public.docs_backups;
create policy "own backups" on public.docs_backups for select to authenticated using (owner = (select auth.uid()));
revoke all on public.docs_backups from anon, authenticated;
grant select on public.docs_backups to authenticated;   -- 읽기만. 쓰기는 아래 함수로만

create or replace function public._docs_backup_take(p_owner uuid, p_kind text) returns void
language sql security invoker set search_path = '' as $$
  insert into public.docs_backups(owner, kind, n, data)
  select p_owner, p_kind, count(*), jsonb_agg(jsonb_build_object('collection',d.collection,'id',d.id,'data',d.data) order by d.collection, d.id)
    from public.docs d where d.owner = p_owner having count(*) > 0;
$$;
revoke all on function public._docs_backup_take(uuid, text) from public, anon, authenticated;

create or replace function public.docs_backup_daily() returns void
language plpgsql security invoker set search_path = '' as $$
declare o uuid; day0 timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  for o in select distinct d.owner from public.docs d loop
    if not exists (select 1 from public.docs_backups b where b.owner = o and b.kind = 'daily' and b.taken_at >= day0) then
      perform public._docs_backup_take(o, 'daily');
    end if;
  end loop;
  -- 30일 지난 것은 지우되, 더 새 백업이 없는 마지막 하나는 남김 (기록이 통째로 사라진 계정도 되살릴 수 있게)
  delete from public.docs_backups b where b.taken_at < now() - interval '30 days'
    and exists (select 1 from public.docs_backups x where x.owner = b.owner and (x.taken_at, x.id) > (b.taken_at, b.id));
end $$;
revoke all on function public.docs_backup_daily() from public, anon, authenticated;

-- p_backup(자동 보관 번호) 또는 p_rows(내려받은 파일의 rows) 중 하나.
-- p_overwrite=false: 사라진 기록만 되살림 / true: 달라진 기록도 백업 때 값으로
create or replace function public.docs_restore(
  p_backup bigint default null, p_rows jsonb default null, p_overwrite boolean default false, p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); src jsonb; miss jsonb; diff jsonb; added int := 0; changed int := 0;
begin
  if me is null then raise exception 'login required'; end if;
  if p_backup is not null then
    select b.data into src from public.docs_backups b where b.id = p_backup and b.owner = me;
    if not found then raise exception 'backup not found'; end if;
  else src := p_rows; end if;
  if src is null or jsonb_typeof(src) <> 'array' then raise exception 'bad backup'; end if;
  if exists (select 1 from jsonb_array_elements(src) e where jsonb_typeof(e) <> 'object'
      or coalesce(jsonb_typeof(e->'collection'),'') <> 'string' or coalesce(e->>'collection','') = ''
      or coalesce(jsonb_typeof(e->'id'),'') <> 'string' or coalesce(e->>'id','') = ''
      or coalesce(jsonb_typeof(e->'data'),'') <> 'object') then raise exception 'bad backup'; end if;

  if not p_apply then
    with s as (select distinct on (e->>'collection', e->>'id') e->>'collection' c, e->>'id' i, e->'data' v from jsonb_array_elements(src) e),
         j as (select s.*, d.data cur, d.id is null as gone from s left join public.docs d on d.owner = me and d.collection = s.c and d.id = s.i)
    select coalesce(jsonb_agg(jsonb_build_object('collection',c,'id',i,'data',v) order by c, i) filter (where gone), '[]'),
           coalesce(jsonb_agg(jsonb_build_object('collection',c,'id',i,'data',v,'now',cur) order by c, i) filter (where not gone and cur is distinct from v), '[]')
      into miss, diff from j;
    return jsonb_build_object('missing', miss, 'changed', diff);
  end if;

  perform public._docs_backup_take(me, 'before_restore');
  if p_overwrite then
    update public.docs d set data = s.v
      from (select distinct on (e->>'collection', e->>'id') e->>'collection' c, e->>'id' i, e->'data' v from jsonb_array_elements(src) e) s
     where d.owner = me and d.collection = s.c and d.id = s.i and d.data is distinct from s.v;
    get diagnostics changed = row_count;
  end if;
  insert into public.docs(owner, collection, id, data)
    select distinct on (e->>'collection', e->>'id') me, e->>'collection', e->>'id', e->'data' from jsonb_array_elements(src) e
  on conflict (owner, collection, id) do nothing;
  get diagnostics added = row_count;
  return jsonb_build_object('added', added, 'changed', changed);
end $$;
revoke all on function public.docs_restore(bigint, jsonb, boolean, boolean) from public, anon;
grant execute on function public.docs_restore(bigint, jsonb, boolean, boolean) to authenticated;

-- 새벽 4:07(한국) = 19:07(UTC). 같은 이름이면 바꿔 씀
select cron.schedule('ledger-daily-backup', '7 19 * * *', 'select public.docs_backup_daily()');
