-- 생활 장부: 결제 문자·알림 자동 기록(card_ingest)
--   3_summary.sql·4_quick_add_v2.sql 다음에 실행해요. 여러 번 실행해도 안전해요.
--
-- 아이폰 단축어(iOS 27 '메시지'·'알림' 자동화)가 받은 글을 그대로 보내면 서버가 읽어서 지출로 적어요.
--   POST https://<프로젝트>.supabase.co/rest/v1/rpc/card_ingest   (헤더 apikey = Publishable key)
--   본문: {"k":"<내 열쇠>","body":"<받은 글>","title":"<알림 제목, 문자는 비움>"}
--   결과: {"status":"saved|fixed|dup|withdraw|cancelled|cancel|unread|ignored|duplicate", ...}
--
-- 읽는 글
--   - 신한 체크·신용 승인 문자(일반·정상승인·자동납부), 승인 취소
--   - 토스 결제 알림 (제목이 캐시백이어도 결제 금액만 읽음. 못 읽으면 unread로 남김)
--   - 은행 앱 '출금' 알림: 지출로 넣지 않고 후보로만 둠
--   - 입금·송금·광고·승인 거절·인증번호는 넣지 않음
-- 저장하는 곳
--   - expenses: id 'sms-…', auto:true, reviewed:false → 앱 '자동 입력 확인' 칸에 뜸
--   - autoBox : 지출로 넣지 않고 사용자에게 보여 줄 것. {kind:'fixed'|'dup'|'withdraw'|'cancel'|'unread', ...}
--     fixed 고정비와 같은 결제 · dup 이미 적은 지출 · withdraw 출금 후보 · cancel 직접 지울 취소 · unread 못 읽은 결제 글
--   - smsSkip/<id>가 있으면(앱에서 지운 자동 기록) 다시 넣지 않음

begin;

-- 비교용 글자: 회사 표기·공백·기호를 뺀 소문자
create or replace function public._card_key(s text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(regexp_replace(coalesce(s, ''), '\(주\)|㈜|주식회사|유한회사', '', 'g'), '[^0-9A-Za-z가-힣]', '', 'g'))
$$;

-- 가게 이름만 보고 짐작하는 분류 (지난 기록이 없을 때만)
create or replace function public._card_guess_cat(s text) returns text
language sql immutable set search_path = '' as $$
  select case
    when s ~* '커피|카페|스타벅스|투썸|이디야|컴포즈|빽다방|매머드|더벤티|하이오|파리바게|뚜레쥬르|베이커리|던킨|배스킨|설빙|MGC' then '카페·간식'
    when s ~* '쿠팡이츠|배달의민족|배민|우아한형제|요기요|땡겨요|식당|국밥|김밥|치킨|피자|버거|맥도날드|롯데리아|서브웨이|분식|갈비|삼겹|횟집|초밥|스시|라멘|우동|칼국수|냉면|족발|보쌈|떡볶이|반점|GS25|CU|씨유|세븐일레븐|이마트24' then '식비'
    when s ~* '충전소|주유|에너지|오일|택시|카카오T|대리|코레일|철도|SRT|버스|지하철|하이패스|도로공사|주차|쏘카' and s !~ '해양에너지|도시가스' then '교통'
    when s ~* '병원|의원|내과|외과|치과|안과|이비인후|피부과|약국|한의원|헬스|필라테스' then '의료·건강'
    when s ~* '다이소|이마트|홈플러스|롯데마트|코스트코|올리브영|세탁' then '생활용품'
    when s ~* '교보문고|예스24|알라딘|영풍문고|서점|클래스|학원|인프런' then '자기계발'
    when s ~* '쿠팡|무신사|네이버페이|지마켓|11번가|옥션|29CM|지그재그|에이블리|백화점|아울렛|유니클로' then '쇼핑'
    else '기타' end
$$;

-- 글 → {type:'pay'|'cancel'|'withdraw'|'unread'|'ignored', src, method, amount, store, date, time}
create or replace function public._card_parse(p_title text, p_body text, p_now timestamp) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  ttl text := btrim(regexp_replace(coalesce(p_title, ''), '[[:space:]]+', ' ', 'g'));
  txt text := btrim(regexp_replace(regexp_replace(coalesce(p_body, ''), '\[(Web|국제)발신\]', ' ', 'gi'), '[[:space:]]+', ' ', 'g'));
  al text; src text; mth text; typ text; m text[]; rest text; store text; amt numeric; d date; t text; today date := p_now::date;
begin
  al := btrim(ttl || ' ' || txt);
  if al = '' then return '{"type":"ignored","why":"empty"}'; end if;
  if al ~ '^\(?광고\)?|\(광고\)|인증번호|승인 ?거절|결제 ?실패|결제에 실패|한도 ?초과|잔액 ?부족|명세서|결제 ?예정|결제일' then
    return '{"type":"ignored","why":"notpay"}'; end if;

  -- ① 은행 앱 입출금 알림: 제목이 '입금'/'출금', 본문 "660,000원 받는 곳 입출금(1234) 12.27 17:26"
  if ttl = '입금' or txt ~ '^입금 ' then return '{"type":"ignored","why":"deposit"}'; end if;
  if ttl = '출금' or txt ~ '^출금 ' then
    m := regexp_match(txt, '^(?:출금 )?([0-9][0-9,]*)원 (.*?) ?[^ ]*\([0-9*]+\) ?([0-9]{1,2})[./]([0-9]{1,2}) ([0-9]{1,2}:[0-9]{2})');
    if m is null then return jsonb_build_object('type', 'unread', 'src', 'bank'); end if;
    typ := 'withdraw'; src := 'bank'; mth := '신한';
    amt := replace(m[1], ',', '')::numeric; store := m[2];
    d := public._card_date(m[3]::int, m[4]::int, today); t := lpad(m[5], 5, '0');

  -- ② 신한카드 문자 (체크·신용, 일반·정상승인·자동납부·취소)
  elsif al ~ '신한(체크|카드)' then
    src := case when ttl = '' then 'sms' else 'push' end;
    mth := case when al ~ '신한체크' then '신한' else '신한신용' end;
    if al !~ '승인|취소|자동납부' then return '{"type":"ignored","why":"notpay"}'; end if;
    typ := case when al ~ '취소' then 'cancel' else 'pay' end;
    rest := regexp_replace(txt, '누적(금액)? ?:? ?-?[0-9,]+원?', ' ', 'g');
    if rest ~ '해외승인' and rest !~ '[0-9]원' then return jsonb_build_object('type', 'unread', 'src', src, 'method', mth); end if;
    m := regexp_match(rest, '([0-9][0-9,]*)원');
    if m is null then return jsonb_build_object('type', 'unread', 'src', src, 'method', mth); end if;
    amt := replace(m[1], ',', '')::numeric;
    m := regexp_match(rest, '(?:^|[^0-9])([0-9]{1,2})/([0-9]{1,2})(?: ([0-9]{1,2}:[0-9]{2}))?');
    if m is not null then d := public._card_date(m[1]::int, m[2]::int, today); t := lpad(m[3], 5, '0'); end if;
    -- 가게: 카드·이름·금액·할부·날짜를 지우고 남은 글
    rest := regexp_replace(rest, '\[신한[^]]*\]', ' ', 'g');
    rest := regexp_replace(rest, '신한(카드|체크)[^ ]*(승인취소|취소|승인|접수)', ' ', 'g');
    rest := regexp_replace(rest, '- ?(승인금액|승인일시|취소일시|취소금액|가맹점명) ?:', ' ', 'g');
    rest := regexp_replace(rest, '자동납부|정상승인( ?되었습니다)?|승인취소|취소 ?완료', ' ', 'g');
    rest := regexp_replace(rest, '(^| )[가-힣]\*+[가-힣]*님?(\([0-9*]+\))?', ' ', 'g');
    rest := regexp_replace(rest, '(^| )[가-힣]{2,4}님( |$)', ' ');
    rest := regexp_replace(rest, '\(금액\)', ' ', 'g');
    rest := regexp_replace(rest, '-?[0-9][0-9,]*원', ' ', 'g');
    rest := regexp_replace(rest, '\((일시불|할부|[0-9]+개월[^)]*)\)|일시불|[0-9]+개월', ' ', 'g');
    rest := regexp_replace(rest, '[0-9]{1,2}/[0-9]{1,2}( [0-9]{1,2}:[0-9]{2}(:[0-9]{2})?)?', ' ', 'g');
    store := rest;

  -- ③ 토스 알림 (실제 문구는 tests/card_ingest.sql)
  elsif al ~ '결제|승인' then
    if ttl = '' and al !~ '토스' then return '{"type":"ignored","why":"unknown"}'; end if;   -- 다른 카드·가게 문자
    src := 'push'; mth := '토스';
    if al ~ '송금|입금|이체|충전했|적립|쿠폰|혜택|이벤트|받으세요|해보세요|할인' and al !~ '[0-9]원(을|이)? ?결제' then return '{"type":"ignored","why":"notpay"}'; end if;
    if al !~ '[0-9]원' then return '{"type":"ignored","why":"noamount"}'; end if;
    typ := case when al ~ '취소' then 'cancel' else 'pay' end;
    -- 캐시백 금액은 결제 금액이 아님: 제목 "500원 캐시백" + 본문 "2,000원 결제 | 가게 …"에서 500원만 지움
    rest := regexp_replace(al, '[+]?[0-9][0-9,]*원(을|의)? ?(카드 ?|체크카드 ?)?캐시백', ' ', 'g');
    rest := regexp_replace(rest, '캐시백[^0-9]{0,6}[0-9][0-9,]*원(?!(을|이)? ?(결제|승인|취소))', ' ', 'g');
    rest := regexp_replace(rest, '(잔액|누적|남은 돈|통장 잔액)[^0-9]{0,6}[0-9][0-9,]*원', ' ', 'g');
    if al ~ '캐시백' and rest !~ '[0-9]원' then return '{"type":"ignored","why":"cashback"}'; end if;
    m := coalesce(regexp_match(rest, '([0-9][0-9,]*)원(?:을|이)? ?(?:결제|승인|취소)'), regexp_match(rest, '([0-9][0-9,]*)원'));
    if m is null then return jsonb_build_object('type', 'unread', 'src', src, 'method', mth); end if;
    amt := replace(m[1], ',', '')::numeric;
    m := coalesce(regexp_match(txt, '^(.{1,40}?)에서 ?[0-9][0-9,]*원'), regexp_match(ttl, '^(.{1,40}?)에서 ?[0-9][0-9,]*원'));
    if m is not null then store := m[1];
    else
      rest := regexp_replace(rest, '[0-9][0-9,]*원(을|이)?', ' ', 'g');
      rest := regexp_replace(rest, '토스뱅크|토스페이|토스 ?|체크카드|(결제|승인|취소)(가)?( ?(완료|취소))?(됐|되었|했)?(어요|습니다|음)?|일시불|카드|캐시백', ' ', 'g');
      rest := regexp_replace(rest, '\([[:space:]]*\)', ' ', 'g');
      rest := regexp_replace(rest, '[0-9]{1,2}[/.][0-9]{1,2}( [0-9]{1,2}:[0-9]{2})?', ' ', 'g');
      store := rest;
    end if;
  else
    return '{"type":"ignored","why":"unknown"}';
  end if;

  store := btrim(regexp_replace(regexp_replace(coalesce(store, ''), '[[:cntrl:]]', ' ', 'g'), '[[:space:]]+', ' ', 'g'), ' -|·,.:⎸');
  m := regexp_match(store, '^([^()]*점) ?\(([^()]{2,})\)$');            -- "광주수완점(메가MGC커피)" → "메가MGC커피 광주수완점"
  if m is not null then store := m[2] || ' ' || btrim(m[1]); end if;
  store := left(store, 60);
  if amt <= 0 or amt > 100000000 then return jsonb_build_object('type', 'unread', 'src', src, 'method', mth); end if;
  return jsonb_build_object('type', typ, 'src', src, 'method', mth, 'amount', amt::bigint, 'store', store,
    'date', to_char(coalesce(d, today), 'YYYY-MM-DD'), 'time', t, 'dated', d is not null);
end $$;

-- 월/일 → 날짜. 내일보다 뒤면 지난해로 봄(1월에 받은 12월 문자). 이상한 날짜면 null
create or replace function public._card_date(mo int, dd int, today date) returns date
language plpgsql immutable set search_path = '' as $$
declare r date; begin
  r := make_date(extract(year from today)::int, mo, dd);
  if r > today + 1 then r := make_date(extract(year from today)::int - 1, mo, dd); end if;
  return r;
exception when others then return null; end $$;

create or replace function public.card_ingest(k text, body text, title text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  now_kst timestamp := now() at time zone 'Asia/Seoul';
  now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
  o uuid; p jsonb; typ text; src text; mth text; amt bigint; store text; skey text; dt text; tm text; mm text;
  h text; nid text; r record; f record; cat text; out jsonb; st jsonb; n int; raw text;
begin
  select owner into o from public.ingest_keys where key_hash = encode(extensions.digest(coalesce(k, ''), 'sha256'), 'hex');
  if o is null then raise exception 'invalid key'; end if;
  if length(coalesce(body, '')) > 2000 or length(coalesce(title, '')) > 300 then raise exception 'too long'; end if;
  perform pg_advisory_xact_lock(hashtext('ledger.card_ingest:' || o::text));

  p := public._card_parse(title, body, now_kst);
  typ := p->>'type';
  if typ = 'ignored' then return jsonb_build_object('status', 'ignored', 'why', p->>'why'); end if;

  h := md5(coalesce(title, '') || '|' || body);
  -- 같은 글이 3분 안에 또 오면 재전송으로 봄
  if exists (select 1 from public.docs where owner = o and collection in ('expenses', 'autoBox') and data->>'h' = h
              and (data->>'createdAt')::bigint > now_ms - 180000) then
    return jsonb_build_object('status', 'duplicate'); end if;
  select count(*) into n from public.docs where owner = o and collection in ('expenses', 'autoBox') and data ? 'h'
     and (data->>'createdAt')::bigint > now_ms - 60000;
  if n >= 30 then raise exception 'too many requests (1분에 30건까지)'; end if;

  if typ = 'unread' then
    -- 이름·카드번호는 지우고 남김
    raw := regexp_replace(btrim(coalesce(title, '') || ' ' || body), '[가-힣]\*+[가-힣]*(님)?|\([0-9*]{3,}\)', '', 'g');
    nid := 'box-' || md5(h || now_ms);
    insert into public.docs(owner, collection, id, data) values (o, 'autoBox', nid, jsonb_build_object('kind', 'unread',
      'text', left(raw, 200), 'date', to_char(now_kst, 'YYYY-MM-DD'), 'month', to_char(now_kst, 'YYYY-MM'), 'h', h, 'createdAt', now_ms));
    return jsonb_build_object('status', 'unread');
  end if;

  delete from public.docs where owner = o and collection = 'autoBox' and (data->>'createdAt')::bigint < now_ms - 120::bigint * 86400000;   -- 넉 달 지난 확인 칸 기록 정리

  src := p->>'src'; mth := p->>'method'; amt := (p->>'amount')::bigint; store := p->>'store'; skey := public._card_key(store);
  dt := p->>'date'; mm := left(dt, 7); tm := coalesce(p->>'time', case when dt = to_char(now_kst, 'YYYY-MM-DD') then to_char(now_kst, 'HH24:MI') end);
  select data into st from public.docs where owner = o and collection = 'settings' and id = 'main';
  if mth = '신한신용' and coalesce(btrim(st->>'m4Name'), '') = '' then mth := '신한'; end if;   -- 신용을 나눠 쓰지 않는 계정
  out := jsonb_build_object('amount', amt, 'method', mth, 'memo', store, 'date', dt, 'month', mm, 'src', src, 'h', h, 'createdAt', now_ms)
         || case when tm is not null then jsonb_build_object('time', tm) else '{}'::jsonb end;
  nid := md5(case when p->>'time' is not null then concat_ws('|', typ, mth, dt, tm, amt, skey) else h || now_ms end);

  -- 시각이 적힌 글은 언제 다시 와도 같은 id
  if exists (select 1 from public.docs where owner = o and ((collection in ('expenses', 'smsSkip') and id = 'sms-' || nid)
              or (collection = 'autoBox' and id = 'box-' || nid))) then
    return jsonb_build_object('status', 'duplicate'); end if;

  -- 취소: 자동으로 들어온 승인 기록이면 지우고, 직접 적은 기록이면 알려만 줌
  if typ = 'cancel' then
    select d.id, d.data into r from public.docs d
     where d.owner = o and d.collection = 'expenses' and d.data->>'amount' = amt::text and coalesce(d.data->>'method', '') = mth
       and d.data->>'date' <= dt and d.data->>'date' >= to_char(dt::date - 90, 'YYYY-MM-DD')
     order by (skey <> '' and (strpos(public._card_key(d.data->>'memo'), skey) > 0 or (public._card_key(d.data->>'memo') <> '' and strpos(skey, public._card_key(d.data->>'memo')) > 0))) desc,
              coalesce((d.data->>'auto')::boolean, false) desc, d.data->>'date' desc, d.data->>'createdAt' desc limit 1;
    if found and (r.data->>'auto')::boolean and not coalesce((r.data->>'reviewed')::boolean, false)
       and (skey = '' or public._card_key(r.data->>'memo') = skey) then
      delete from public.docs where owner = o and collection = 'expenses' and id = r.id;
      insert into public.docs(owner, collection, id, data) values (o, 'smsSkip', r.id, jsonb_build_object('at', now_ms, 'why', 'cancel')) on conflict do nothing;
      insert into public.docs(owner, collection, id, data) values (o, 'autoBox', 'box-' || nid, out || jsonb_build_object('kind', 'cancel', 'done', true, 'removed', r.data));
      return jsonb_build_object('status', 'cancelled', 'amount', amt);
    end if;
    insert into public.docs(owner, collection, id, data) values (o, 'autoBox', 'box-' || nid, out || jsonb_build_object('kind', 'cancel')
      || case when r.id is not null then jsonb_build_object('match', r.id) else '{}'::jsonb end);
    return jsonb_build_object('status', 'cancel', 'amount', amt);
  end if;

  -- 고정비: 이름이 들어 있거나(금액은 달라도 절반~2배), 금액이 같고 결제일이 7일 안. 고정비 하나는 한 달에 한 번만 맞춤
  for f in select d.id, d.data, public._ledger_num(d.data->'amount') as a,
                  regexp_replace(coalesce(d.data->>'method', ''), '\s', '', 'g') as fm
             from public.docs d where d.owner = o and d.collection = 'fixed' and coalesce(d.data->>'active', 'true') <> 'false'
            order by (public._ledger_num(d.data->'amount') = amt) desc, d.id loop
    continue when not case mth when '신한신용' then f.fm ~ '^신한(신용|카드)' or f.fm = regexp_replace(coalesce(st->>'m4Name', ''), '\s', '', 'g')
                               when '신한' then f.fm ~ '^신한(체크|통장|은행)?' and f.fm !~ '^신한(신용|카드)'
                               else f.fm ~ '^토스' end;
    continue when exists (select 1 from public.docs b where b.owner = o and b.collection = 'autoBox' and b.data->>'kind' = 'fixed'
                            and b.data->>'match' = f.id and b.data->>'month' = mm);
    if (f.a > 0 and amt between f.a / 2 and f.a * 2 and exists (
          select 1 from regexp_split_to_table(f.data->>'name', '[^0-9A-Za-z가-힣]+') w
           where length(w) >= 3 and w !~ '^(예상|자동이체|통신요금|프리미엄|멤버십|정기결제)$' and strpos(skey, lower(w)) > 0))
       or (f.a = amt and (public._ledger_num(f.data->'payDay') = 0
            or abs(public._ledger_num(f.data->'payDay') - right(dt, 2)::int) <= 7 or abs(public._ledger_num(f.data->'payDay') - right(dt, 2)::int) >= 23)) then
      insert into public.docs(owner, collection, id, data) values (o, 'autoBox', 'box-' || nid,
        out || jsonb_build_object('kind', 'fixed', 'match', f.id, 'name', f.data->>'name', 'was', f.a));
      return jsonb_build_object('status', 'fixed', 'amount', amt, 'name', f.data->>'name');
    end if;
  end loop;

  -- 같은 결제를 두 곳에서 알린 경우(토스페이에 신한카드, 체크 결제와 은행 출금): 5분 안, 같은 금액, 다른 출처
  select d.id, d.collection, d.data into r from public.docs d
   where d.owner = o and d.data ? 'h' and d.data->>'amount' = amt::text and d.data->>'src' <> src
     and (d.collection = 'expenses' or (d.collection = 'autoBox' and d.data->>'kind' = 'withdraw'))
     and abs((d.data->>'createdAt')::bigint - now_ms) < 300000
   order by d.data->>'createdAt' desc limit 1;
  if found then
    if r.collection = 'autoBox' then           -- 출금 알림이 먼저 왔음: 후보를 지우고 결제로 적음
      delete from public.docs where owner = o and collection = 'autoBox' and id = r.id;
    else
      if src = 'sms' and r.data->>'method' = '토스' and not coalesce((r.data->>'reviewed')::boolean, false) then   -- 실제 빠져나간 카드로 고침
        update public.docs set data = data || jsonb_build_object('method', mth) where owner = o and collection = 'expenses' and id = r.id; end if;
      return jsonb_build_object('status', 'duplicate');
    end if;
  end if;

  -- 이미 직접 적은 지출: 같은 날·같은 금액이고 결제수단이나 가게가 같음. 직접 적은 기록 하나는 결제 하나하고만 맞춤
  select d.id, d.data into r from public.docs d
   where d.owner = o and d.collection = 'expenses' and not (d.data ? 'h') and d.data->>'amount' = amt::text and d.data->>'date' = dt
     and (coalesce(d.data->>'method', '신한') = mth or (length(skey) >= 2 and length(public._card_key(d.data->>'memo')) >= 2
          and (strpos(public._card_key(d.data->>'memo'), skey) > 0 or strpos(skey, public._card_key(d.data->>'memo')) > 0)))
     and not exists (select 1 from public.docs b where b.owner = o and b.collection = 'autoBox' and b.data->>'kind' = 'dup' and b.data->>'match' = d.id)
   order by d.data->>'createdAt' limit 1;
  if found then
    insert into public.docs(owner, collection, id, data) values (o, 'autoBox', 'box-' || nid,
      out || jsonb_build_object('kind', 'dup', 'match', r.id, 'name', coalesce(nullif(r.data->>'memo', ''), r.data->>'category')));
    return jsonb_build_object('status', 'dup', 'amount', amt);
  end if;

  -- 분류: 같은 가게의 가장 최근 기록 → 없으면 이름으로 짐작
  if length(skey) >= 2 then
    select public.ledger_norm_cat(d.data->>'category') into cat
      from (select data, public._card_key(data->>'memo') mk from public.docs where owner = o and collection = 'expenses') d
     where d.mk = skey or (length(d.mk) >= 4 and strpos(skey, d.mk) > 0) or (length(skey) >= 4 and strpos(d.mk, skey) > 0)
     order by (d.mk = skey) desc, d.data->>'date' desc, d.data->>'createdAt' desc limit 1;
  end if;
  cat := coalesce(cat, public._card_guess_cat(store));

  if typ = 'withdraw' then
    insert into public.docs(owner, collection, id, data) values (o, 'autoBox', 'box-' || nid, out || jsonb_build_object('kind', 'withdraw', 'category', cat));
    return jsonb_build_object('status', 'withdraw', 'amount', amt);
  end if;

  insert into public.docs(owner, collection, id, data) values (o, 'expenses', 'sms-' || nid,
    out || jsonb_build_object('category', cat, 'memo', coalesce(nullif(store, ''), mth || ' 결제'),
      'plan', '', 'reimb', 0, 'reimbDone', false, 'unplanned', false, 'selfcare', false,
      'essential', store ~ '세입금|국세|지방세', 'source', 'auto', 'auto', true, 'reviewed', false));
  return jsonb_build_object('status', 'saved', 'id', 'sms-' || nid, 'amount', amt, 'method', mth, 'category', cat, 'memo', store, 'date', dt);
end $$;

revoke all on function public._card_key(text), public._card_guess_cat(text), public._card_date(int, int, date),
  public._card_parse(text, text, timestamp) from public, anon, authenticated;
revoke all on function public.card_ingest(text, text, text) from public;
grant execute on function public.card_ingest(text, text, text) to anon, authenticated;

commit;
select '완료 ✅ 결제 자동 기록 준비됨' as 결과;
