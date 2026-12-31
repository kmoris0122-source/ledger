-- 9_auto_notify.sql — 자동 기록이 들어오면 Claude 예약 작업을 바로 깨움 (선택)
-- 8_card_ingest.sql 다음에 실행. pg_net · pg_cron · supabase_vault 확장이 필요해요. 여러 번 실행해도 돼요.
--
-- 흐름: 새 자동 지출/확인할 것 저장 → notify_queue에 1분 뒤로 예약(그사이 온 것은 한 번에) → 1분마다 _notify_tick이 Fire URL 호출
-- 밖으로 보내는 글은 "새 자동 기록이 있어요"뿐이에요. 금액·가게는 보내지 않아요. 토큰은 Vault에 암호화해 둬요.
--
-- 연결(한 번, SQL Editor에서): select public.notify_setup('<Fire URL>', '<토큰>');
-- 끄기: update public.notify_targets set enabled = false;

create table if not exists public.notify_targets (
  owner uuid primary key references auth.users(id) on delete cascade,
  url text not null,
  secret_id uuid not null,
  enabled boolean not null default true
);
create table if not exists public.notify_queue (
  owner uuid primary key references auth.users(id) on delete cascade,
  due_at timestamptz,          -- null = 보낼 것 없음
  request_id bigint,           -- 마지막으로 보낸 요청 (결과를 다음 번에 확인)
  tries int not null default 0,
  last_status int,
  last_sent timestamptz
);
-- 정책 없음 = 앱/외부에서 접근 불가
alter table public.notify_targets enable row level security;
alter table public.notify_queue enable row level security;
revoke all on public.notify_targets, public.notify_queue from anon, authenticated;

create or replace function public._notify_mark()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from notify_targets t where t.owner = new.owner and t.enabled) then
    insert into notify_queue(owner, due_at) values (new.owner, now() + interval '1 minute')
    on conflict (owner) do update set due_at = coalesce(notify_queue.due_at, excluded.due_at), tries = 0;
  end if;
  return null;
exception when others then
  return null;  -- 알림이 안 되더라도 기록은 남아야 함
end $$;

drop trigger if exists docs_auto_notify on public.docs;
create trigger docs_auto_notify after insert on public.docs for each row
  when (new.collection = 'autoBox'
        or (new.collection = 'expenses' and new.data->>'source' = 'auto' and new.data->>'reviewed' = 'false'))
  execute function public._notify_mark();

create or replace function public._notify_tick()
returns void language plpgsql security definer set search_path = public as $$
declare q record; tok text; st int; failed boolean;
begin
  -- 지난번 요청이 실패했으면 2분 뒤 다시 (3번까지)
  for q in select * from notify_queue where request_id is not null for update skip locked loop
    select r.status_code, (r.timed_out or r.error_msg is not null or r.status_code = 429 or r.status_code >= 500)
      into st, failed from net._http_response r where r.id = q.request_id;
    if not found then
      if q.last_sent < now() - interval '10 minutes' then update notify_queue set request_id = null where owner = q.owner; end if;
      continue;
    end if;
    update notify_queue set request_id = null, last_status = st,
      due_at = case when coalesce(failed, false) and tries < 3 then coalesce(due_at, now() + interval '2 minutes') else due_at end
      where owner = q.owner;
  end loop;

  for q in select n.owner, t.url, t.secret_id from notify_queue n join notify_targets t on t.owner = n.owner and t.enabled
           where n.due_at <= now() and n.request_id is null for update of n skip locked loop
    select decrypted_secret into tok from vault.decrypted_secrets where id = q.secret_id;
    continue when tok is null;
    update notify_queue set due_at = null, tries = tries + 1, last_sent = now(),
      request_id = net.http_post(
        url := q.url,
        headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json',
          'anthropic-version', '2023-06-01', 'anthropic-beta', 'experimental-cc-routine-2026-04-01'),
        body := jsonb_build_object('text', '장부에 새 자동 기록이 있어요.'),
        timeout_milliseconds := 20000)
      where owner = q.owner;
  end loop;
end $$;

create or replace function public.notify_setup(fire_url text, token text)
returns text language plpgsql security definer set search_path = public as $$
declare o uuid; sid uuid;
begin
  if fire_url !~ '^https://api\.anthropic\.com/v1/claude_code/routines/[A-Za-z0-9_]+/fire$' then raise exception 'Fire URL을 확인해 주세요'; end if;
  if token !~ '^sk-ant-[A-Za-z0-9_-]{20,}$' then raise exception '토큰을 확인해 주세요'; end if;
  if (select count(distinct owner) from ingest_keys) <> 1 then raise exception '빠른 기록 열쇠의 주인이 한 명일 때만 쓸 수 있어요'; end if;
  select owner into o from ingest_keys limit 1;
  select secret_id into sid from notify_targets where owner = o;
  if sid is null then sid := vault.create_secret(token, 'ledger_notify_' || o::text);
  else perform vault.update_secret(sid, token); end if;
  insert into notify_targets(owner, url, secret_id) values (o, fire_url, sid)
    on conflict (owner) do update set url = excluded.url, enabled = true;
  -- 연결 시험: 바로 한 번 깨움
  insert into notify_queue(owner, due_at) values (o, now())
    on conflict (owner) do update set due_at = now(), request_id = null, tries = 0;
  return '연결 완료';
end $$;

revoke all on function public._notify_mark(), public._notify_tick(), public.notify_setup(text, text) from public, anon, authenticated;

select cron.schedule('ledger-auto-notify', '* * * * *', 'select public._notify_tick()');
