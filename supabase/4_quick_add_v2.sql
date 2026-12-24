-- 생활 장부: 잠금화면 '빠른 기록'(quick_add) 2판
-- 순서: 1_setup.sql → 3_summary.sql → 이 파일. (3_summary.sql의 분류 정규화·요약 함수를 써요)
-- 여러 번 실행해도 안전해요.
--
-- ■ 바뀐 점 (1_setup.sql의 1판과 비교)
--   - 인자 이름 k, amount, method, category, memo는 그대로라 기존 단축어가 그대로 동작해요.
--     새 인자(모두 생략 가능): p_date 'YYYY-MM-DD'(기본 오늘, 한국 시각), p_time 'HH:MM',
--     p_client_id(재전송 방지용 아무 글자 1~64자: 영문·숫자·-·_).
--   - quick_add는 1판처럼 id 글자를 돌려줘요(지금 단축어를 고치지 않아도 그대로 동작, 2026-12-22).
--     남은 예산까지 받고 싶으면 같은 인자로 quick_add_json을 불러요:
--       {id, duplicate, date, month, time, amount, category, method,
--        budget_left, per_day_left, incen_left, incen_enabled}
--     budget_left·per_day_left·incen_left는 3_summary.sql 요약과 같은 숫자예요(그 날짜의 달 기준).
--     incen_left는 인센 한도가 없으면 null.
--     (인자 목록이 바뀌어 create or replace로는 못 바꿔서 1판을 지우고 새로 만들어요)
--   - 결제수단: '인센'·'토스'·'신한' 그대로 저장('카카오'는 '토스'로 바꿔 저장).
--     '신한신용'(신한 신용·신한카드)은 신용카드, '신한체크'는 '신한'으로 저장 (2026-12-25, 앱 normM과 같음).
--     설정의 표시 이름(m1Name·m2Name·m3Name·m4Name)으로 보내도 알아들어요. 모르는 값은 거절.
--     생략하면 앱과 같은 기본값: 인센 한도가 있고 남아 있으면 인센, 아니면 토스(설정에 이름이 있을 때)·신한.
--   - 분류: 앱 분류 10개로 정규화 (카페·간식→카페·간식 등, 모르는 값→기타).
--   - 금액: 1 이상 10,000,000 이하 정수만. 메모: 앞뒤 공백 빼고 80자까지, 줄바꿈 등 제어 문자는 공백으로.
--   - 날짜: 오늘부터 366일 전까지만(미래 거절). 오늘이 아닌 날짜에 시각을 안 주면 time 키를 넣지 않아요.
--   - 같은 초·같은 금액 두 건도 둘 다 들어가요(id 끝에 무작위 6글자).
--   - 재전송 방지: p_client_id가 같으면 두 번째 호출은 새로 넣지 않고 처음 넣은 것을 duplicate:true로 돌려줘요.
--   - 횟수 제한: 한 계정에 1분 동안 빠른 기록 10건까지. 넘으면 'too many requests'.
--     (열쇠가 새도 마구 쌓이지 않게. 열쇠 확인은 1판처럼 소금 없는 SHA-256이라
--      열쇠는 반드시 32자 이상 무작위로 — 그러면 해시로 역산할 수 없어요.)
--
-- ■ 부르는 법 (REST, 열쇠는 단축어에만)
--   POST https://<프로젝트>.supabase.co/rest/v1/rpc/quick_add        → "quick-..." (id 글자)
--   POST https://<프로젝트>.supabase.co/rest/v1/rpc/quick_add_json   → JSON (남은 예산 포함)
--   헤더: apikey: <Publishable key>, Content-Type: application/json
--   본문: {"k":"<내 열쇠>","amount":4500,"method":"토스","category":"카페","memo":"커피",
--          "p_date":"2026-12-05","p_client_id":"<단축어가 만든 무작위 글자>"}

begin;

drop function if exists public.quick_add(text, numeric, text, text, text);
drop function if exists public.quick_add(text, numeric, text, text, text, text, text, text);

create or replace function public.quick_add_json(
  k text, amount numeric, method text default null, category text default null, memo text default null,
  p_date text default null, p_time text default null, p_client_id text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  max_per_min constant int := 10;      -- 1분에 넣을 수 있는 빠른 기록 수
  now_kst timestamp := now() at time zone 'Asia/Seoul';
  today   date := (now() at time zone 'Asia/Seoul')::date;
  now_ms  bigint := (extract(epoch from now()) * 1000)::bigint;
  o uuid; st jsonb; d date; t text; mth text; m_in text; cat text; mm text; memo_c text;
  cid text; new_id text; dup boolean := false; got text; row_data jsonb; summ jsonb; recent int;
begin
  select owner into o from public.ingest_keys
   where key_hash = encode(extensions.digest(coalesce(k, ''), 'sha256'), 'hex');
  if o is null then raise exception 'invalid key'; end if;

  -- 같은 계정 호출은 한 줄로 세워서 처리 (횟수 제한·재전송 확인이 겹치지 않게)
  perform pg_advisory_xact_lock(hashtext('ledger.quick_add:' || o::text));

  -- 금액
  if amount is null or amount <= 0 or amount <> trunc(amount) or amount > 10000000 then
    raise exception 'bad amount (1~10000000 정수)';
  end if;

  -- 날짜·시각
  if nullif(btrim(p_date), '') is null then d := today;
  else
    if btrim(p_date) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'bad date (YYYY-MM-DD)'; end if;
    begin d := btrim(p_date)::date;
    exception when others then raise exception 'bad date (YYYY-MM-DD)'; end;
    if d > today or d < today - 366 then raise exception 'date out of range'; end if;
  end if;
  mm := to_char(d, 'YYYY-MM');
  if nullif(btrim(p_time), '') is not null then
    if btrim(p_time) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'bad time (HH:MM)'; end if;
    t := btrim(p_time);
  elsif d = today then t := to_char(now_kst, 'HH24:MI');
  end if;

  -- 재전송 방지 id
  cid := nullif(btrim(p_client_id), '');
  if cid is not null then
    if cid !~ '^[A-Za-z0-9_-]{1,64}$' then raise exception 'bad client id'; end if;
    new_id := 'quick-c-' || cid;
    select data into row_data from public.docs where owner = o and collection = 'expenses' and id = new_id;
    if found then dup := true; end if;
  end if;

  if not dup then
    -- 횟수 제한
    select count(*) into recent from public.docs
     where owner = o and collection = 'expenses' and data->>'source' = 'quick'
       and data->>'createdAt' ~ '^[0-9]+$' and (data->>'createdAt')::bigint > now_ms - 60000;
    if recent >= max_per_min then raise exception 'too many requests (1분에 %건까지)', max_per_min; end if;

    select data into st from public.docs where owner = o and collection = 'settings' and id = 'main';
    st := coalesce(st, '{}'::jsonb);

    -- 결제수단
    m_in := nullif(btrim(method), '');
    if m_in is null then
      begin summ := public._ledger_summary(o, mm);
      exception when others then summ := null; end;
      mth :=case when (summ->>'incen_enabled')::boolean and (summ->>'incen_left')::numeric > 0 then '인센'
                  when coalesce(btrim(st->>'m3Name'), '') <> '' then '토스' else '신한' end;
    elsif m_in = '카카오' then mth := '토스';
    elsif m_in in ('인센', '토스', '신한') then mth := m_in;
    elsif m_in = nullif(btrim(st->>'m1Name'), '') then mth := '인센';
    elsif m_in = nullif(btrim(st->>'m2Name'), '') then mth := '신한';
    elsif m_in = nullif(btrim(st->>'m3Name'), '') then mth := '토스';
    elsif m_in = nullif(btrim(st->>'m4Name'), '') then mth := '신한신용';
    elsif regexp_replace(m_in, '\s', '', 'g') ~ '^신한(신용(카드)?|카드)$' then mth := '신한신용';
    elsif regexp_replace(m_in, '\s', '', 'g') ~ '^신한체크(카드)?$' then mth := '신한';
    else raise exception 'bad method (인센/토스/신한/신한신용)';
    end if;

    cat := public.ledger_norm_cat(category);
    memo_c := left(btrim(regexp_replace(coalesce(memo, ''), '[[:cntrl:]]', ' ', 'g')), 80);
    if new_id is null then
      new_id := 'quick-' || to_char(now_kst, 'YYYYMMDD-HH24MISS') || '-'
                || substr(md5(random()::text || clock_timestamp()::text), 1, 6);
    end if;

    row_data := jsonb_build_object(
      'date', to_char(d, 'YYYY-MM-DD'), 'month', mm, 'amount', amount::bigint,
      'method', mth, 'category', cat, 'memo', memo_c,
      'plan', '', 'reimb', 0, 'reimbDone', false, 'unplanned', false, 'selfcare', false,
      'source', 'quick', 'createdAt', now_ms)
      || case when t is not null then jsonb_build_object('time', t) else '{}'::jsonb end;

    insert into public.docs(owner, collection, id, data) values (o, 'expenses', new_id, row_data)
    on conflict (owner, collection, id) do nothing
    returning id into got;
    if got is null then  -- 거의 없는 경우: 무작위 id가 겹침 → 재전송으로 처리하지 않고 알림
      raise exception 'id conflict, try again';
    end if;
  end if;

  -- 남은 금액 (요약 계산이 실패해도 기록은 남김)
  begin
    summ := public._ledger_summary(o, coalesce(row_data->>'month', mm));
  exception when others then summ := null;
  end;

  return jsonb_build_object(
    'id', new_id, 'duplicate', dup,
    'date', row_data->>'date', 'month', row_data->>'month', 'time', row_data->>'time',
    'amount', row_data->'amount', 'category', row_data->>'category', 'method', row_data->>'method',
    'budget_left', summ->'budget_left', 'per_day_left', summ->'per_day_left',
    'incen_enabled', coalesce((summ->>'incen_enabled')::boolean, false),
    'incen_left', case when (summ->>'incen_enabled')::boolean then summ->'incen_left' end);
end $$;

revoke all on function public.quick_add_json(text, numeric, text, text, text, text, text, text) from public;
grant execute on function public.quick_add_json(text, numeric, text, text, text, text, text, text) to anon, authenticated;

-- 1판과 같은 모양(id 글자)으로 돌려주는 quick_add. 지금 쓰는 단축어가 그대로 동작해요.
create function public.quick_add(
  k text, amount numeric, method text default null, category text default null, memo text default null,
  p_date text default null, p_time text default null, p_client_id text default null)
returns text language sql security definer set search_path = public as $$
  select public.quick_add_json(k, amount, method, category, memo, p_date, p_time, p_client_id)->>'id'
$$;
revoke all on function public.quick_add(text, numeric, text, text, text, text, text, text) from public;
grant execute on function public.quick_add(text, numeric, text, text, text, text, text, text) to anon, authenticated;

commit;

-- 열쇠 바꾸기(새 열쇠 등록 → 단축어 교체 → 옛 열쇠 삭제)는 README의 '빠른 기록' 절을 보세요.
select '완료 ✅ 빠른 기록 2판 준비됨' as 결과;
