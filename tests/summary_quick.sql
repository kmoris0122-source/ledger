-- 3_summary.sql·4_quick_add_v2.sql 시험. 빈 시험용 Postgres에서만 돌려요 (실제 장부 서버에서 실행하지 않기):
--   createdb lt && psql -d lt -v ON_ERROR_STOP=1 -f tests/summary_quick.sql   (저장소 맨 위 폴더에서)
-- 날짜는 2026-11·12 고정이라 '이번 달' 숫자(남은 일수 등)는 보지 않고 예산·한도·결제수단만 봐요.
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create schema extensions; create extension pgcrypto schema extensions;
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
do $$ begin create role service_role; exception when others then null; end $$;
do $$ begin create publication supabase_realtime; exception when others then null; end $$;
insert into auth.users values ('11111111-1111-1111-1111-111111111111');
\ir ../supabase/1_setup.sql
\ir ../supabase/3_summary.sql
\ir ../supabase/4_quick_add_v2.sql
\set o '''11111111-1111-1111-1111-111111111111'''
insert into docs(owner,collection,id,data) values
 (:o,'settings','main','{"varBudget":1000000,"incenMonthly":300000,"m3Name":"토스"}'),
 (:o,'expenses','p1','{"month":"2026-11","date":"2026-11-05","amount":900000}'),
 (:o,'expenses','c1','{"month":"2026-12","date":"2026-12-01","amount":300000}'),
 (:o,'expenses','s1','{"month":"2026-12","date":"2026-12-01","amount":150000,"selfcare":true}');
do $t$ declare o uuid := '11111111-1111-1111-1111-111111111111'; s jsonb; qid text; begin
  -- 나를 위한 소비는 지난달 아낀 돈(10만)만큼만 뺌 → 남은 돈 65만
  s := public._ledger_summary(o, '2026-12');
  if (s->>'budget_left')::numeric <> 650000 or (s->>'selfcare_allow')::numeric <> 100000 then raise exception '나를 위한 소비: %', s; end if;
  -- 비정기 필수(세금)는 예산에서 빼고 총지출·인센 등에는 그대로, 전달 것은 아낀 돈 계산에서도 빠짐 (2026-12-22)
  insert into docs(owner,collection,id,data) values
   (o,'expenses','t1','{"month":"2026-12","date":"2026-12-01","amount":250000,"essential":true,"selfcare":true}'),
   (o,'expenses','t0','{"month":"2026-11","date":"2026-11-07","amount":200000,"essential":true}');
  s := public._ledger_summary(o, '2026-12');
  if (s->>'budget_left')::numeric <> 650000 or (s->>'essential_total')::numeric <> 250000
     or (s->>'expense_total')::numeric <> 700000 or (s->>'selfcare_total')::numeric <> 150000
     or (s->>'selfcare_allow')::numeric <> 100000 then raise exception '비정기 필수: %', s; end if;
  delete from docs where id in ('t1','t0');
  -- 지금 값은 위 칸, hist에는 바꾸기 전 값
  update docs set data = data || '{"varBudget":1200000,"hist":{"2026-12":{"varBudget":1000000}}}' where collection = 'settings';
  if (public._ledger_summary(o,'2026-12')->>'var_budget')::numeric <> 1200000 then raise exception '12월 예산'; end if;
  if (public._ledger_summary(o,'2026-11')->>'var_budget')::numeric <> 1000000 then raise exception '11월 예산'; end if;
  if (public._ledger_summary(o,'2026-12')->>'selfcare_allow')::numeric <> 100000 then raise exception '아낀 돈은 지난달 예산 기준'; end if;
  -- db.py처럼 위 칸만 바꿔도 이번 달에 반영, 지난달은 그대로
  update docs set data = data || '{"varBudget":1500000}' where collection = 'settings';
  if (public._ledger_summary(o,'2026-12')->>'var_budget')::numeric <> 1500000 then raise exception '위 칸만 바꿈'; end if;
  if (public._ledger_summary(o,'2026-11')->>'var_budget')::numeric <> 1000000 then raise exception '지난달 그대로'; end if;
  -- 빠른 기록: 지금 단축어(id 글자)로 토스 저장, 2판 JSON, 재전송 방지
  insert into public.ingest_keys values (encode(extensions.digest('test-key-0123456789-abcdefghijklmn', 'sha256'), 'hex'), o);
  qid := public.quick_add('test-key-0123456789-abcdefghijklmn', 4500, '토스', '카페', '커피');
  if qid !~ '^quick-' or (select data->>'method' from docs where docs.id = qid) <> '토스' then raise exception 'quick_add 토스: %', qid; end if;
  if (public.quick_add_json('test-key-0123456789-abcdefghijklmn', 3000, '카카오', null, null, null, null, 'c1')->>'method') <> '토스' then raise exception '카카오→토스'; end if;
  if (public.quick_add_json('test-key-0123456789-abcdefghijklmn', 1000, '신한 신용')->>'method') <> '신한신용' then raise exception '신한 신용'; end if;
  if (public.quick_add_json('test-key-0123456789-abcdefghijklmn', 1000, '신한카드')->>'method') <> '신한신용' then raise exception '신한카드→신용'; end if;
  if (public.quick_add_json('test-key-0123456789-abcdefghijklmn', 1000, '신한 체크')->>'method') <> '신한' then raise exception '신한 체크→신한'; end if;
  if not (public.quick_add_json('test-key-0123456789-abcdefghijklmn', 3000, null, null, null, null, null, 'c1')->>'duplicate')::boolean then raise exception '재전송'; end if;
  begin perform public.quick_add('wrong-key', 1000); raise exception '잘못된 열쇠 통과';
  exception when others then if sqlerrm <> 'invalid key' then raise; end if; end;
  raise notice '✔ 요약·빠른 기록 시험 통과';
end $t$;
