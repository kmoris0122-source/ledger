-- 9_auto_notify.sql 시험. 빈 시험용 Postgres에서만 (바깥 호출·Vault·cron은 가짜).
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create schema extensions; create extension pgcrypto schema extensions;
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
do $$ begin create role service_role; exception when others then null; end $$;
do $$ begin create publication supabase_realtime; exception when others then null; end $$;
insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');

create schema net; create schema vault; create schema cron;
create table net.sent(id bigserial, url text, headers jsonb, body jsonb);
create table net._http_response(id bigint, status_code int, timed_out boolean, error_msg text);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as
  $$ insert into net.sent(url, headers, body) values (url, headers, body) returning id $$;
create table vault.decrypted_secrets(id uuid primary key default gen_random_uuid(), name text unique, decrypted_secret text);
create function vault.create_secret(s text, n text) returns uuid language sql as $$ insert into vault.decrypted_secrets(name, decrypted_secret) values (n, s) returning id $$;
create function vault.update_secret(i uuid, s text) returns void language sql as $$ update vault.decrypted_secrets set decrypted_secret = s where id = i $$;
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;

\ir ../supabase/1_setup.sql
\ir ../supabase/3_summary.sql
\ir ../supabase/4_quick_add_v2.sql
\ir ../supabase/8_card_ingest.sql
\ir ../supabase/9_auto_notify.sql
\ir ../supabase/9_auto_notify.sql
insert into public.ingest_keys values (encode(extensions.digest('test-key', 'sha256'), 'hex'), '11111111-1111-1111-1111-111111111111');

create function pg_temp.ok(name text, v boolean) returns void language plpgsql as $$ begin if v is not true then raise exception '실패: %', name; end if; end $$;
create function pg_temp.n() returns bigint language sql as $$ select count(*) from net.sent $$;
create function pg_temp.due() returns void language sql as $$ update public.notify_queue set due_at = now() - interval '1 second' where due_at is not null $$;

-- 연결 전: 기록은 되고 알림은 없음
do $$ begin perform public.card_ingest('test-key', '[신한체크승인] 홍*동(1234) 12/20 08:52 (금액)2,000원 가나커피'); end $$;
select pg_temp.ok('연결 전 줄 없음', (select count(*) from public.notify_queue) = 0);
select pg_temp.ok('연결 전 기록됨', (select count(*) from public.docs where collection = 'expenses') = 1);

-- 잘못된 주소·토큰은 거절
do $$ begin perform public.notify_setup('https://example.com/fire', 'sk-ant-oat01-aaaaaaaaaaaaaaaaaaaaaaaa'); raise exception 'x'; exception when others then
  if sqlerrm not like 'Fire URL%' then raise; end if; end $$;
select pg_temp.ok('연결', public.notify_setup('https://api.anthropic.com/v1/claude_code/routines/trig_test/fire', 'sk-ant-oat01-aaaaaaaaaaaaaaaaaaaaaaaa') = '연결 완료');
select public._notify_tick();
select pg_temp.ok('연결 시험 1번', pg_temp.n() = 1);
select pg_temp.ok('토큰 헤더', (select headers->>'Authorization' from net.sent) = 'Bearer sk-ant-oat01-aaaaaaaaaaaaaaaaaaaaaaaa');
insert into net._http_response values (1, 200, false, null);
select public._notify_tick();
select pg_temp.ok('성공하면 다시 안 보냄', pg_temp.n() = 1 and (select due_at is null and last_status = 200 from public.notify_queue));

-- 잇달아 온 두 건은 한 번에, 1분 전에는 안 보냄, 내용은 안 나감
do $$ begin perform public.card_ingest('test-key', '[신한체크승인] 홍*동(1234) 12/21 08:52 (금액)3,100원 다라커피'); perform public.card_ingest('test-key', '[신한체크승인] 홍*동(1234) 12/21 09:52 (금액)4,200원 마바식당'); end $$;
select public._notify_tick();
select pg_temp.ok('1분 기다림', pg_temp.n() = 1);
select pg_temp.due(); select public._notify_tick(); select public._notify_tick();
select pg_temp.ok('두 건을 한 번에', pg_temp.n() = 2);
select pg_temp.ok('내용 안 나감', (select body from net.sent where id = 2) = '{"text":"장부에 새 자동 기록이 있어요."}');

-- 서버 오류면 3번까지만, 401이면 다시 안 함
insert into net._http_response values (2, 500, false, null);
select public._notify_tick(); select pg_temp.due(); select public._notify_tick();
insert into net._http_response values (3, 500, false, null);
select public._notify_tick(); select pg_temp.due(); select public._notify_tick();
insert into net._http_response values (4, 500, false, null);
select public._notify_tick(); select pg_temp.due(); select public._notify_tick();
select pg_temp.ok('3번까지', pg_temp.n() = 4);

-- 손으로 적은 지출·앱에서 확인하고 넣은 지출·다른 사람 기록은 깨우지 않음
insert into public.docs(owner, collection, id, data) values
  ('11111111-1111-1111-1111-111111111111', 'expenses', 'm1', '{"amount":1}'),
  ('11111111-1111-1111-1111-111111111111', 'expenses', 'm2', '{"source":"auto","reviewed":true}'),
  ('22222222-2222-2222-2222-222222222222', 'expenses', 'm3', '{"source":"auto","reviewed":false}');
select pg_temp.ok('안 깨움', (select count(*) from public.notify_queue) = 1 and (select due_at is null from public.notify_queue));
insert into public.docs(owner, collection, id, data) values ('11111111-1111-1111-1111-111111111111', 'autoBox', 'b1', '{"kind":"dup"}');
select pg_temp.ok('확인할 것도 깨움', (select due_at is not null from public.notify_queue));

-- 밖에서 못 부름
select pg_temp.ok('권한', not has_function_privilege('anon', 'public.notify_setup(text,text)', 'execute') and not has_function_privilege('authenticated', 'public._notify_tick()', 'execute')
  and not has_table_privilege('authenticated', 'public.notify_targets', 'select'));
\echo '✔ auto_notify'
