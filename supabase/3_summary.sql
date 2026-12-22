-- 생활 장부: 한 달 요약 함수 (계산을 한 곳에 모음)
-- 1_setup.sql 다음에 SQL Editor에서 한 번 실행. 여러 번 실행해도 안전해요(create or replace).
--
-- ■ 누가 무엇을 부르나요
--   - 앱·로그인한 사용자(authenticated):  select public.ledger_month_summary();            -- 이번 달
--                                         select public.ledger_month_summary('2026-11');   -- 지정한 달
--     (JS: sb.rpc('ledger_month_summary', {p_month: 'YYYY-MM'}))  보안: SECURITY INVOKER, 본인 행만(RLS)
--   - 비서 허브·예약 작업(Supabase MCP execute_sql)·tools/snapshot.py(비밀 키 REST):
--       select public.ledger_month_summary_for('<내 사용자 UUID>', 'YYYY-MM');
--       POST /rest/v1/rpc/ledger_month_summary_for  {"p_owner": "<UUID>", "p_month": "YYYY-MM"}
--     이 쪽은 로그인 정보(auth.uid())가 없어서 소유자를 직접 넘겨요. SECURITY DEFINER이고
--     service_role(과 DB 관리자)만 실행할 수 있어요. anon·authenticated는 못 불러요.
--   - 빠른 기록(4_quick_add_v2.sql)은 내부 함수 _ledger_summary를 직접 써요.
--   - 허브 회고가 지금 쓰는 SQL(amount − reimb 합)은 내 몫을 0 아래로 자르지 않고 month 키만 봐서,
--     정산이 금액보다 큰 행이나 month 없는 행이 있으면 이 함수의 expense_total과 조금 달라요.
--     허브·예약 작업이 이 함수로 바꾸면 같은 숫자가 돼요.
--
-- ■ 필드와 공식 (앱 index.html의 calc()·planCalc()·vHome·vIncen을 그대로 옮김)
--   기준: 그 달 지출 = expenses 중 month 값이 그 달인 행. month가 없으면 date 앞 7자리로 판단
--         (앱은 month가 없으면 어느 달에도 안 보여요 — 이 함수는 허브·수동 입력 행을 살리려고 date로 보충)
--   내 몫(own)        = max(0, amount − reimb)                    (숫자가 아니면 0)
--   결제수단(methodOf) = method 값, 없으면 memo가 '[인센]'으로 시작하면 '인센', 아니면 '신한'
--   분류              = 앱 분류 10개로 정규화. 공백·쉼표·가운뎃점·마침표·슬래시를 뺀 글자가 같으면 그 분류,
--                       허브 옛 값 '카페'·'간식'→카페·간식, '약속'·'모임'→약속·모임, '의료'·'건강'→의료·건강,
--                       그 밖(빈 값 포함)→기타   (앱은 모르는 분류를 따로 보여 줘요 — 여기서만 기타로 묶음)
--
--   month            그 달 'YYYY-MM' (기본: 한국 시각 오늘의 달)
--   expense_total    Σ 내 몫 (모든 지출, 나를 위한 소비 포함)                    = 앱 c.varT
--   essential_total  Σ 내 몫 — 비정기 필수(essential: 세금·보험료·의무 교육 등). 예산 밖 (2026-12-22)
--                    expense_total·incen_used·by_category·by_method에는 그대로 들어가고, 예산·속도 값에서만 빠짐
--                    비정기 필수이면서 나를 위한 소비로도 표시된 행은 비정기 필수로만 봄 (앱 isEss)
--   selfcare_allow   나를 위한 소비에 쓸 수 있는 돈 = max(0, 지난달 예산 − 지난달 내 몫(나를 위한 소비·비정기 필수 제외))
--                    (예산이 없거나, 지난달 지출이 없거나, 지난달이 2026-11 전이면 0 — 앱 selfCareStats)
--   selfcare_cover   나를 위한 소비 중 아낀 돈으로 덮이는 몫 = min(selfcare_total, selfcare_allow)
--   budget_used      Σ 내 몫 − essential_total − selfcare_cover — 예산 카드·속도·하루 금액에 쓰는 값
--                    (나를 위한 소비는 아낀 돈만큼만 빼고, 넘는 몫은 예산에 넣음 — 앱 varPace, 2026-12-22 맞춤)
--   var_budget       그 달의 varBudget (그 달보다 뒤에 바꿨으면 settings.hist의 바꾸기 전 값, 아니면 지금 값, 없으면 0)
--   budget_left      var_budget − budget_used (음수 가능 = 초과)
--   days_left        이번 달이면 말일 − 오늘 + 1, 지난달이면 0, 다음 달 이후면 그 달 일수 (한국 시각)
--   그 달 일정       날짜 없는 일정은 month가 그 달인 것, 있으면 기간(date~endDate)이 그 달과 겹치는 것
--                    (두 달에 걸친 여행은 양쪽 달에 모두 들어감. endDate가 시작일보다 앞이면 하루짜리로 봄)
--   plan_total       Σ 일정 예산 × (이 달에 걸친 일수 ÷ 일정 전체 일수)   = 앱 planT
--   upcoming_plan_left  (endDate, 없으면 date)가 오늘 이후인 그 달 일정마다
--                       max(일정 예산 전체 − 그 일정에 연결된 지출 내 몫, 0)의 합
--                       연결 지출은 그 달 + 최근 3개월(오늘 기준) 지출, 나를 위한 소비 포함 (앱 allExp·byPlan)
--   per_day_left     days_left > 0 이고 budget_left > 0 일 때
--                       round(max(budget_left − upcoming_plan_left, 0) ÷ days_left), 아니면 0
--                       (앱 예산 카드 "남은 일정 ○ 빼고 하루 ○원"과 같은 숫자)
--   plan_to_date     오늘까지 계획선 누적 = max(예산 − plan_total, 0) × 오늘/일수
--                       + 각 일정의 이 달 몫 × (오늘까지 지난 이 달 일정 일수 ÷ 이 달 일정 일수)
--   actual_to_date   오늘까지 실제 누적 = Σ 내 몫(날짜 ≤ 오늘, 비정기 필수 제외) − min(그중 나를 위한 소비, selfcare_allow)
--   pace_diff        actual_to_date − plan_to_date (+면 계획보다 빠름). 다음 달 이후는 0
--   incen_limit      settings/main.incenMonthly (없거나 빈 값이면 0 = 인센 카드 안 씀)
--   incen_enabled    incen_limit > 0
--   incen_used       Σ amount (결제 총액, 정산 빼지 않음, 나를 위한 소비 포함) — 결제수단이 '인센'인 지출
--   incen_left       incen_limit − incen_used (앱과 같이 음수 가능. 한도 0이면 의미 없음 → incen_enabled 확인)
--   incen_per_day_left  이번 달이고 days_left > 0, incen_left > 0 이면 round(incen_left ÷ days_left), 아니면 0
--   by_category      [{category, amount(내 몫)}] 금액 큰 순(같으면 이름순). 0원 분류도 포함(앱 byCat과 같음)
--   by_method        {결제수단: Σ amount(결제 총액)}
--   unplanned_total  Σ 내 몫 — 계획 외(unplanned)이면서 일정(plan)에 연결 안 된 지출 (앱 unplannedStats)
--   unplanned_count  그 건수
--   selfcare_total   Σ 내 몫 — 나를 위한 소비(selfcare, 비정기 필수 제외)
--   reimb_pending    Σ reimb — reimb > 0 이고 reimbDone이 아닌 지출 (정산 받을 돈)
--   count            그 달 지출 건수
--   income_total     Σ amount — 그 달 수입(income)
--   last_updated     그 달 지출·수입·일정과 설정 중 가장 최근 수정 시각 (한국 시각 'YYYY-MM-DD HH24:MI')
--   as_of            계산한 시각 (한국 시각)
--
-- ■ 값 읽기 규칙 (앱 자바스크립트와 같게)
--   숫자: JSON 숫자 또는 숫자 모양 글자만, 그 밖은 0 (JS Number(x)||0)
--   참/거짓(selfcare·essential·unplanned·reimbDone): JS처럼 true, 0이 아닌 숫자, 빈 칸이 아닌 글자면 참.
--     허브 행처럼 키가 없으면 거짓.
--
-- 공개 저장소: 이 파일에는 사용자 UUID·금액·열쇠를 적지 않아요.

-- 숫자 읽기 (JS Number(x)||0)
create or replace function public._ledger_num(v jsonb) returns numeric
language sql immutable set search_path = '' as $$
  select case jsonb_typeof(v)
    when 'number' then (v #>> '{}')::numeric
    when 'string' then case when btrim(v #>> '{}') ~ '^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$'
                            then btrim(v #>> '{}')::numeric else 0 end
    when 'boolean' then case when (v #>> '{}')::boolean then 1 else 0 end
    else 0 end
$$;

-- 참/거짓 읽기 (JS 참 값)
create or replace function public._ledger_truthy(v jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case jsonb_typeof(v)
    when 'boolean' then (v #>> '{}')::boolean
    when 'number'  then (v #>> '{}')::numeric <> 0
    when 'string'  then (v #>> '{}') <> ''
    when 'object'  then true
    when 'array'   then true
    else false end
$$;

-- 분류 정규화 (앱 normCat + 허브 옛 분류 보정, 모르는 값 → 기타)
create or replace function public.ledger_norm_cat(c text) returns text
language sql immutable set search_path = '' as $$
  with k as (select regexp_replace(coalesce(c, ''), '[[:space:],·.ㆍ・/]', '', 'g') as key)
  select case
    when key = '' then '기타'
    when key in ('식비')                         then '식비'
    when key in ('카페간식', '카페', '간식')       then '카페·간식'
    when key in ('교통')                         then '교통'
    when key in ('약속모임', '약속', '모임')       then '약속·모임'
    when key in ('쇼핑')                         then '쇼핑'
    when key in ('생활용품')                     then '생활용품'
    when key in ('의료건강', '의료', '건강')       then '의료·건강'
    when key in ('자기계발')                     then '자기계발'
    when key in ('경조사')                       then '경조사'
    else '기타' end
  from k
$$;

-- 결제수단 (앱 methodOf)
create or replace function public._ledger_method(d jsonb) returns text
language sql immutable set search_path = '' as $$
  select case
    when public._ledger_truthy(d->'method') then d->>'method'
    when coalesce(d->>'memo', '') ~ '^\s*\[인센\]' then '인센'
    else '신한' end
$$;

-- 행이 속한 달 (month, 없으면 date 앞 7자리)
create or replace function public._ledger_month_of(d jsonb) returns text
language sql immutable set search_path = '' as $$
  select coalesce(nullif(d->>'month', ''), nullif(left(coalesce(d->>'date', ''), 7), ''))
$$;

-- 'YYYY-MM-DD' 글자 → 날짜 (이상하면 null)
create or replace function public._ledger_date(s text) returns date
language plpgsql immutable set search_path = '' as $$
begin
  if s !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return null; end if;
  return s::date;
exception when others then return null;
end $$;

-- 그 달 안에서 날짜의 '일' (앱 dayIn: 없으면 1, 앞 달이면 1, 뒤 달이면 말일)
create or replace function public._ledger_day_in(dt text, m text, dim int) returns int
language sql immutable set search_path = '' as $$
  select case
    when coalesce(dt, '') = '' then 1
    when left(dt, 7) < m then 1
    when left(dt, 7) > m then dim
    else coalesce(nullif(case when substr(dt, 9, 2) ~ '^[0-9]+$' then substr(dt, 9, 2)::int end, 0), 1) end
$$;

-- 그 달의 설정 (앱 setAt). 지금 값은 언제나 위 칸(varBudget·incenMonthly)에 있고,
-- settings.hist = {"바꾼 달": {바꾸기 전 값}}에는 지난 값만. 그 달보다 뒤에 바꾼 기록 중 가장 이른 것의 '바꾸기 전 값', 없으면 지금 값.
-- (db.py·대화가 위 칸만 바꿔도 이번 달부터 바로 반영)
create or replace function public._ledger_set_at(st jsonb, m text) returns jsonb
language sql immutable set search_path = '' as $$
  with h as (select h.key, h.value from jsonb_each(case when jsonb_typeof(st->'hist') = 'object' then st->'hist' else '{}'::jsonb end) h
              where h.key > m and jsonb_typeof(h.value) = 'object')
  select coalesce(st, '{}'::jsonb)
         || coalesce((select jsonb_build_object('varBudget', h.value->'varBudget') from h where h.value ? 'varBudget' order by h.key limit 1), '{}'::jsonb)
         || coalesce((select jsonb_build_object('incenMonthly', h.value->'incenMonthly') from h where h.value ? 'incenMonthly' order by h.key limit 1), '{}'::jsonb)
$$;

-- 계산 본체. SECURITY INVOKER: 로그인 사용자가 부르면 RLS로 본인 행만 보여요.
-- 로그인 사용자가 다른 소유자를 넘기면 거절해요(이중 안전장치).
create or replace function public._ledger_summary(p_owner uuid, p_month text default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  now_kst  timestamp := now() at time zone 'Asia/Seoul';
  today    date := (now() at time zone 'Asia/Seoul')::date;
  cur_m    text := to_char((now() at time zone 'Asia/Seoul'), 'YYYY-MM');
  m        text := coalesce(nullif(btrim(p_month), ''), to_char((now() at time zone 'Asia/Seoul'), 'YYYY-MM'));
  dim      int;
  day_now  int;
  days_left int;
  st       jsonb;
  var_budget numeric; incen_limit numeric;
  prev_m   text; prev_cnt int; prev_var numeric; prev_budget numeric; self_allow numeric := 0;
  last_upd timestamptz;
  recent_from text := to_char(date_trunc('month', (now() at time zone 'Asia/Seoul')) - interval '2 months', 'YYYY-MM');
begin
  if p_owner is null then raise exception 'owner required'; end if;
  if auth.uid() is not null and p_owner is distinct from auth.uid() then
    raise exception 'not allowed';
  end if;
  if m !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'bad month (YYYY-MM)'; end if;

  dim := extract(day from (to_date(m || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day'))::int;
  day_now   := case when m = cur_m then extract(day from today)::int when m < cur_m then dim else 0 end;
  days_left := case when m = cur_m then dim - day_now + 1 when m > cur_m then dim else 0 end;

  select data, updated_at into st, last_upd from docs
   where owner = p_owner and collection = 'settings' and id = 'main';
  st := coalesce(st, '{}'::jsonb);
  -- 나를 위한 소비 한도는 지난달 예산 기준이라 달을 바꾸기 전 설정으로
  prev_m := to_char(to_date(m || '-01', 'YYYY-MM-DD') - interval '1 month', 'YYYY-MM');
  prev_budget := public._ledger_num(public._ledger_set_at(st, prev_m)->'varBudget');
  st := public._ledger_set_at(st, m);   -- 예산·인센 한도는 그 달에 쓰던 값 (2026-12-22 점검 5번)
  var_budget := public._ledger_num(st->'varBudget');
  -- 나를 위한 소비 한도 (앱 selfCareStats: 지난달에 아낀 돈)
  if prev_budget > 0 and prev_m >= '2026-11' then
    select count(*), coalesce(sum(greatest(0, public._ledger_num(pe.data->'amount') - public._ledger_num(pe.data->'reimb')))
                              filter (where not public._ledger_truthy(pe.data->'selfcare')
                                       and not public._ledger_truthy(pe.data->'essential')), 0)
      into prev_cnt, prev_var
      from docs pe where pe.owner = p_owner and pe.collection = 'expenses' and pe.data->>'month' = prev_m;
    if prev_cnt > 0 then self_allow := greatest(0, prev_budget - prev_var); end if;
  end if;
  -- 앱 incenLimit(): 키가 없거나 null·빈 글자면 0, 아니면 Number(v)||0
  incen_limit := case when st->'incenMonthly' is null or jsonb_typeof(st->'incenMonthly') = 'null'
                           or st->>'incenMonthly' = '' then 0
                      else public._ledger_num(st->'incenMonthly') end;

  select greatest(coalesce(last_upd, '-infinity'), coalesce(max(updated_at), '-infinity')) into last_upd
    from docs where owner = p_owner and collection in ('expenses', 'income', 'plans')
     and public._ledger_month_of(data) = m;

  return (
    with x as (   -- 그 달 지출
      select ex.id, ex.data as d,
             greatest(0, public._ledger_num(ex.data->'amount') - public._ledger_num(ex.data->'reimb')) as own,
             public._ledger_num(ex.data->'amount') as amt,
             public._ledger_method(ex.data) as method,
             public.ledger_norm_cat(ex.data->>'category') as cat,
             public._ledger_truthy(ex.data->'selfcare') and not public._ledger_truthy(ex.data->'essential') as selfcare,
             public._ledger_truthy(ex.data->'essential') as essential,
             public._ledger_truthy(ex.data->'unplanned') as unplanned,
             case when public._ledger_truthy(ex.data->'plan') then ex.data->>'plan' end as plan,
             public._ledger_day_in(ex.data->>'date', m, dim) as dday
        from docs ex
       where ex.owner = p_owner and ex.collection = 'expenses' and public._ledger_month_of(ex.data) = m),
    p0 as (       -- 일정 시작일 (앱 planSpan: date, 없으면 month(없으면 그 달)의 1일)
      select pl.id, pl.data as pd, public._ledger_num(pl.data->'budget') as budget,
             case when coalesce(pl.data->>'date', '') <> '' then pl.data->>'date'
                  else coalesce(nullif(pl.data->>'month', ''), m) || '-01' end as s_txt
        from docs pl
       where pl.owner = p_owner and pl.collection = 'plans'),
    p1 as (       -- 끝나는 날 (endDate가 시작일 이후일 때만, 아니면 시작일)
      select p0.*, case when coalesce(pd->>'endDate', '') <> '' and pd->>'endDate' >= s_txt
                        then pd->>'endDate' else s_txt end as e_txt
        from p0),
    p2 as (       -- 그 달 일정 (앱 monthPlans: 날짜 없는 일정은 month가 그 달, 있으면 기간이 그 달과 겹침)
      select p1.*,
             public._ledger_day_in(s_txt, m, dim) as ds,
             greatest(public._ledger_day_in(s_txt, m, dim), public._ledger_day_in(e_txt, m, dim)) as de,
             -- 일정 전체 일수 (날짜 글자가 이상하면 1일로 봄)
             greatest(1, coalesce(public._ledger_date(e_txt) - public._ledger_date(s_txt), 0) + 1) as total_days
        from p1
       where case when coalesce(pd->>'date', '') = '' then pd->>'month' = m
                  else left(s_txt, 7) <= m and left(e_txt, 7) >= m end),
    p as (        -- 앱 planShare: 이 달에 걸친 날 수만큼만 일정 예산을 나눔
      select p2.*, budget * (de - ds + 1) / total_days as share,
             -- 일정별 지출: 이번 달 + 최근 3개월(달을 넘어도 모임, 앱 allExp/byPlan). 나를 위한 소비 포함
             coalesce((select sum(greatest(0, public._ledger_num(y.data->'amount') - public._ledger_num(y.data->'reimb')))
                         from docs y
                        where y.owner = p_owner and y.collection = 'expenses' and y.data->>'plan' = p2.id
                          and (public._ledger_month_of(y.data) = m or public._ledger_month_of(y.data) >= recent_from)), 0) as spent
        from p2),
    pt as (
      select coalesce(sum(share), 0) as plan_total,
             -- 남은 일정: (endDate, 없으면 date)가 오늘 이후. 일정 예산 전체에서 연결 지출을 뺌 (앱과 같은 글자 비교)
             coalesce(sum(greatest(budget - spent, 0))
                      filter (where coalesce(nullif(pd->>'endDate', ''), pd->>'date') >= to_char(today, 'YYYY-MM-DD')), 0) as upcoming,
             coalesce(sum(case when day_now >= ds then share * (least(de, day_now) - ds + 1) / (de - ds + 1) else 0 end), 0) as plan_days
        from p),
    a as (
      select coalesce(sum(own), 0) as expense_total,
             coalesce(sum(own) filter (where not essential), 0) - least(coalesce(sum(own) filter (where selfcare), 0), self_allow) as budget_used,
             coalesce(sum(own) filter (where essential), 0) as essential_total,
             coalesce(sum(own) filter (where dday <= day_now and not essential), 0)
               - least(coalesce(sum(own) filter (where selfcare and dday <= day_now), 0), self_allow) as actual_to_date,
             least(coalesce(sum(own) filter (where selfcare), 0), self_allow) as selfcare_cover,
             coalesce(sum(amt) filter (where method = '인센'), 0) as incen_used,
             coalesce(sum(own) filter (where unplanned and plan is null), 0) as unplanned_total,
             count(*) filter (where unplanned and plan is null) as unplanned_count,
             coalesce(sum(own) filter (where selfcare), 0) as selfcare_total,
             coalesce(sum(public._ledger_num(d->'reimb'))
               filter (where public._ledger_num(d->'reimb') > 0 and not public._ledger_truthy(d->'reimbDone')), 0) as reimb_pending,
             count(*) as cnt
        from x),
    k as (
      select a.*, pt.*,
             var_budget - a.budget_used as budget_left,
             incen_limit - a.incen_used as incen_left,
             case when day_now > 0 then greatest(var_budget - pt.plan_total, 0) * day_now / dim + pt.plan_days else 0 end as plan_cum
        from a, pt)
    select jsonb_build_object(
      'month', m,
      'expense_total', k.expense_total,
      'budget_used', k.budget_used,
      'var_budget', var_budget,
      'budget_left', k.budget_left,
      'days_left', days_left,
      'plan_total', round(k.plan_total),
      'upcoming_plan_left', k.upcoming,
      'per_day_left', case when days_left > 0 and k.budget_left > 0
                           then round(greatest(k.budget_left - k.upcoming, 0) / days_left) else 0 end,
      'plan_to_date', round(k.plan_cum),
      'actual_to_date', k.actual_to_date,
      'pace_diff', case when day_now > 0 then round(k.actual_to_date - k.plan_cum) else 0 end,
      'incen_limit', incen_limit,
      'incen_enabled', incen_limit > 0,
      'incen_used', k.incen_used,
      'incen_left', k.incen_left,
      'incen_per_day_left', case when m = cur_m and days_left > 0 and k.incen_left > 0
                                 then round(k.incen_left / days_left) else 0 end,
      'by_category', coalesce((select jsonb_agg(jsonb_build_object('category', cat, 'amount', t) order by t desc, cat)
                                 from (select cat, sum(own) t from x group by cat) c), '[]'::jsonb),
      'by_method', coalesce((select jsonb_object_agg(method, t)
                               from (select method, sum(amt) t from x group by method) b), '{}'::jsonb),
      'unplanned_total', k.unplanned_total,
      'unplanned_count', k.unplanned_count,
      'essential_total', k.essential_total,
      'selfcare_total', k.selfcare_total,
      'selfcare_allow', self_allow,
      'selfcare_cover', k.selfcare_cover,
      'reimb_pending', k.reimb_pending,
      'count', k.cnt,
      'income_total', (select coalesce(sum(public._ledger_num(i.data->'amount')), 0) from docs i
                        where i.owner = p_owner and i.collection = 'income' and public._ledger_month_of(i.data) = m),
      'last_updated', case when last_upd = '-infinity' then null
                           else to_char(last_upd at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') end,
      'as_of', to_char(now_kst, 'YYYY-MM-DD HH24:MI')
    ) from k
  );
end $$;

-- 앱·로그인 사용자용
create or replace function public.ledger_month_summary(p_month text default null)
returns jsonb language plpgsql volatile security invoker set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  return public._ledger_summary(auth.uid(), p_month);
end $$;

-- 허브·예약 작업·snapshot.py용 (로그인 정보 없음 → 소유자를 직접). service_role만.
create or replace function public.ledger_month_summary_for(p_owner uuid, p_month text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  if p_owner is null then raise exception 'owner required'; end if;
  return public._ledger_summary(p_owner, p_month);
end $$;

-- 권한: 기본(public) 실행 권한을 모두 거두고 필요한 역할에만
revoke all on function public._ledger_num(jsonb), public._ledger_truthy(jsonb), public._ledger_method(jsonb),
  public._ledger_month_of(jsonb), public._ledger_date(text), public._ledger_day_in(text, text, int), public.ledger_norm_cat(text),
  public._ledger_summary(uuid, text), public.ledger_month_summary(text),
  public.ledger_month_summary_for(uuid, text) from public, anon;
grant execute on function public._ledger_num(jsonb), public._ledger_truthy(jsonb), public._ledger_method(jsonb),
  public._ledger_month_of(jsonb), public._ledger_date(text), public._ledger_day_in(text, text, int), public.ledger_norm_cat(text),
  public._ledger_summary(uuid, text) to authenticated, service_role;
grant execute on function public.ledger_month_summary(text) to authenticated;
revoke all on function public.ledger_month_summary_for(uuid, text) from authenticated;
grant execute on function public.ledger_month_summary_for(uuid, text) to service_role;

select '완료 ✅ 한 달 요약 함수 준비됨' as 결과;
