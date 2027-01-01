-- 8_card_ingest.sql 시험. 빈 시험용 Postgres에서만 돌려요 (이름·카드번호·금액은 모두 가짜).
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create schema extensions; create extension pgcrypto schema extensions;
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
do $$ begin create role service_role; exception when others then null; end $$;
do $$ begin create publication supabase_realtime; exception when others then null; end $$;
insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
\ir ../supabase/1_setup.sql
\ir ../supabase/3_summary.sql
\ir ../supabase/4_quick_add_v2.sql
\ir ../supabase/8_card_ingest.sql
\ir ../supabase/8_card_ingest.sql
insert into public.ingest_keys values (encode(extensions.digest('test-key', 'sha256'), 'hex'), '11111111-1111-1111-1111-111111111111');

-- 글 읽기 (2026-12-30 낮에 받은 것으로 봄)
create function pg_temp.eq(name text, got jsonb, want jsonb) returns void language plpgsql as $$ begin
  if not got @> want then raise exception '% → % (기대 %)', name, got, want; end if; end $$;
create function pg_temp.rd(b text, t text default null) returns jsonb language sql as $$ select public._card_parse(t, b, '2026-12-30 12:00') $$;
select pg_temp.eq('체크', pg_temp.rd(E'[Web발신]\n[신한체크승인] 홍*동(1234) 12/20 08:52 (금액)2,000원 광주수완점(메가MGC커피)'),
  '{"type":"pay","method":"신한","amount":2000,"store":"메가MGC커피 광주수완점","date":"2026-12-20","time":"08:52"}');
select pg_temp.eq('체크 회사', pg_temp.rd('[신한체크승인] 홍*동(1234) 12/26 14:56 (금액)54,900원 유한회사 가나충전소'), '{"store":"유한회사 가나충전소","amount":54900}');
select pg_temp.eq('신용', pg_temp.rd(E'신한카드(5678)승인 홍*동 13,900원(일시불)12/24 10:14 에스케이텔레 누적867,800원'),
  '{"type":"pay","method":"신한신용","amount":13900,"store":"에스케이텔레","date":"2026-12-24","time":"10:14"}');
select pg_temp.eq('할부', pg_temp.rd('신한카드(5678)승인 홍*동 309,000원(3개월)12/24 10:14 가나전자 누적1,867,800원'), '{"amount":309000,"store":"가나전자"}');
select pg_temp.eq('정상승인', pg_temp.rd(E'신한카드(5678)승인 홍*동님\n아파트 관리비  124,600원 정상승인되었습니다.'),
  '{"type":"pay","method":"신한신용","amount":124600,"store":"아파트 관리비","date":"2026-12-30","dated":false}');
select pg_temp.eq('자동납부', pg_temp.rd('[신한카드] 자동납부 정상승인 홍길동님 12/28 (일시불) 28,100원 (주)가나에너지'),
  '{"type":"pay","method":"신한신용","amount":28100,"store":"(주)가나에너지","date":"2026-12-28","time":null}');
select pg_temp.eq('라벨형', pg_temp.rd('[신한카드(5678)승인] 홍*동 - 승인금액: 12,600원(일시불) - 승인일시: 12/07 09:09 - 가맹점명: 가나상회 - 누적금액: 631,700원'),
  '{"type":"pay","amount":12600,"store":"가나상회","date":"2026-12-07","time":"09:09"}');
select pg_temp.eq('취소', pg_temp.rd('[신한체크취소] 홍*동(1234) 12/26 15:10 (금액)54,900원 유한회사 가나충전소'), '{"type":"cancel","method":"신한","amount":54900,"store":"유한회사 가나충전소"}');
select pg_temp.eq('신용 취소', pg_temp.rd('신한카드(5678)승인취소 홍*동 13,900원(일시불)12/24 10:20 가나상회 누적1,000원'), '{"type":"cancel","store":"가나상회"}');
select pg_temp.eq('거절', pg_temp.rd('신한카드(5678)승인거절 홍*동 13,900원 한도초과'), '{"type":"ignored"}');
select pg_temp.eq('해외', pg_temp.rd('[신한체크해외승인] 홍*동(1234) 12/26 14:56 USD 22.00 ABC'), '{"type":"unread"}');
select pg_temp.eq('광고', pg_temp.rd('(광고)[신한카드] 5,000원 할인 승인 이벤트'), '{"type":"ignored"}');
select pg_temp.eq('다른 문자', pg_temp.rd('가나카드 승인 5,000원 상회'), '{"type":"ignored"}');
select pg_temp.eq('입금', pg_temp.rd('17,000원 홍길동 입출금(9999) 12.29 18:31', '입금'), '{"type":"ignored"}');
select pg_temp.eq('출금', pg_temp.rd('660,000원 가나 머니 입출금(9999) 12.27 17:26', '출금'),
  '{"type":"withdraw","amount":660000,"store":"가나 머니","date":"2026-12-27","time":"17:26"}');
select pg_temp.eq('토스 에서', pg_temp.rd('가나커피에서 2,500원 결제했어요. 잔액 100,000원', '토스뱅크'), '{"type":"pay","method":"토스","amount":2500,"store":"가나커피"}');
select pg_temp.eq('토스 제목', pg_temp.rd('가나커피 | 잔액 100,000원', '2,500원 결제'), '{"type":"pay","amount":2500,"store":"가나커피"}');
select pg_temp.eq('토스 취소', pg_temp.rd('가나커피', '2,500원 결제 취소'), '{"type":"cancel","amount":2500,"store":"가나커피"}');
select pg_temp.eq('토스 체크카드', pg_temp.rd(E'토스뱅크 체크카드 | 가나몰(가나페이)_KCP\n잔액 100,000원', '6,590원 결제'), '{"type":"pay","method":"토스","amount":6590,"store":"가나몰(가나페이)_KCP"}');
select pg_temp.eq('토스 체크카드 취소', pg_temp.rd(E'토스뱅크 체크카드 | 가나몰(가나페이)_나이스\n잔액 100,000원', '6,590원 결제 취소'), '{"type":"cancel","amount":6590}');
-- 캐시백이 있는 결제: 제목이 캐시백 금액이고 결제 금액은 본문에 있음 (2027-01-01 실제 모양)
select pg_temp.eq('토스 캐시백', pg_temp.rd('17,000원 결제 | 가나이츠_KCP 잔액 100,000원(토스뱅크 체크카드)', '500원 캐시백'), '{"type":"pay","method":"토스","amount":17000,"store":"가나이츠_KCP"}');
select pg_temp.eq('토스 캐시백 줄바꿈', pg_temp.rd(E'48,000원 결제 | 대표_가나페이\n잔액 100,000원 (토스뱅크 체크카드)', '500원 캐시백'), '{"type":"pay","amount":48000,"store":"대표_가나페이"}');
select pg_temp.eq('토스 캐시백 본문', pg_temp.rd('토스뱅크 체크카드 | 가나커피 (캐시백 500원) 잔액 100,000원', '2,500원 결제'), '{"type":"pay","amount":2500,"store":"가나커피"}');
select pg_temp.eq('토스 캐시백 취소', pg_temp.rd('17,000원 결제 취소 | 가나이츠_KCP 잔액 100,000원(토스뱅크 체크카드)', '500원 캐시백 취소'), '{"type":"cancel","amount":17000,"store":"가나이츠_KCP"}');
select pg_temp.eq('토스 캐시백만', pg_temp.rd('체크카드 결제 캐시백이 들어왔어요 잔액 100,000원', '500원 캐시백'), '{"type":"ignored"}');
select pg_temp.eq('토스 송금', pg_temp.rd('홍길동님에게 5,000원 송금 완료', '토스'), '{"type":"ignored"}');
select pg_temp.eq('토스 혜택', pg_temp.rd('결제하고 1,000원 받으세요', '토스페이 혜택'), '{"type":"ignored"}');
select pg_temp.eq('해 넘김', public._card_parse(null, '[신한체크승인] 홍*동(1234) 12/31 23:52 (금액)2,000원 가나', '2027-01-01 00:01'), '{"date":"2026-12-31"}');

-- 저장
insert into docs(owner,collection,id,data) values
 ('11111111-1111-1111-1111-111111111111','settings','main','{"m3Name":"토스","m4Name":"신한 신용"}'),
 ('11111111-1111-1111-1111-111111111111','fixed','fx1','{"name":"관리비 (예상)","amount":120000,"method":"신한카드","payDay":21}'),
 ('11111111-1111-1111-1111-111111111111','fixed','fx2','{"name":"영상 구독","amount":13900,"method":"신한카드"}'),
 ('11111111-1111-1111-1111-111111111111','expenses','old1','{"date":"2026-01-02","month":"2026-01","amount":1,"method":"신한","memo":"가나충전소","category":"교통","createdAt":1}'),
 ('22222222-2222-2222-2222-222222222222','expenses','friend','{"date":"2026-01-02","amount":7000,"method":"신한","memo":"친구"}');
do $t$ declare o uuid := '11111111-1111-1111-1111-111111111111'; r jsonb; x jsonb; td text := to_char(now() at time zone 'Asia/Seoul','MM/DD'); ts text := to_char(now() at time zone 'Asia/Seoul','YYYY-MM-DD');
  s text;
begin
  -- 저장 + 지난 기록대로 분류
  s := '[신한체크승인] 홍*동(1234) '||td||' 00:01 (금액)54,900원 유한회사 가나충전소';
  r := public.card_ingest('test-key', s);
  if r->>'status' <> 'saved' or r->>'category' <> '교통' then raise exception '저장: %', r; end if;
  select data into x from docs where id = r->>'id' and owner = o;
  if x->>'auto' <> 'true' or x->>'reviewed' <> 'false' or x->>'date' <> ts or x->>'time' <> '00:01' then raise exception '저장 값: %', x; end if;
  if public.card_ingest('test-key', s)->>'status' <> 'duplicate' then raise exception '재전송'; end if;
  -- 취소하면 빠지고, 승인 문자가 다시 와도 안 들어옴
  if public.card_ingest('test-key', '[신한체크취소] 홍*동(1234) '||td||' 00:02 (금액)54,900원 유한회사 가나충전소')->>'status' <> 'cancelled' then raise exception '취소'; end if;
  if exists (select 1 from docs where id = r->>'id' and collection = 'expenses') then raise exception '취소 뒤 남음'; end if;
  if public.card_ingest('test-key', s)->>'status' <> 'duplicate' then raise exception '취소한 승인 재전송'; end if;
  -- 고정비: 금액이 달라도 이름으로, 같은 금액으로. 한 달에 한 번만
  r := public.card_ingest('test-key', '신한카드(5678)승인 홍*동님 아파트 관리비 131,000원 정상승인되었습니다.');
  if r->>'status' <> 'fixed' or r->>'name' <> '관리비 (예상)' then raise exception '고정비 이름: %', r; end if;
  s := '신한카드(5678)승인 홍*동 13,900원(일시불)'||td;
  if public.card_ingest('test-key', s||' 00:03 가나통신 누적1원')->>'status' <> 'fixed' then raise exception '고정비 금액'; end if;
  r := public.card_ingest('test-key', s||' 00:04 가나식당 누적1원');
  if r->>'status' <> 'saved' or r->>'method' <> '신한신용' or r->>'category' <> '식비' then raise exception '두 번째는 지출: %', r; end if;
  -- 이미 적은 지출은 하나당 하나만
  insert into docs(owner,collection,id,data) values (o,'expenses','hand', jsonb_build_object('date',ts,'month',left(ts,7),'amount',2000,'method','신한','memo','모닝커피','createdAt',5));
  if public.card_ingest('test-key', '[신한체크승인] 홍*동(1234) '||td||' 00:05 (금액)2,000원 다라커피')->>'status' <> 'dup' then raise exception '중복'; end if;
  if public.card_ingest('test-key', '[신한체크승인] 홍*동(1234) '||td||' 00:06 (금액)2,000원 다라커피')->>'status' <> 'saved' then raise exception '두 번째 커피'; end if;
  -- 직접 적은 기록의 취소는 지우지 않고 알림만
  r := public.card_ingest('test-key', '[신한체크취소] 홍*동(1234) '||td||' 00:07 (금액)2,000원 모닝커피');
  if r->>'status' <> 'cancel' or not exists (select 1 from docs where id = 'hand') then raise exception '직접 기록 취소: %', r; end if;
  -- 토스페이에 신한 체크: 한 건, 결제수단은 실제 카드
  r := public.card_ingest('test-key', '가나몰에서 31,000원 결제했어요', '토스');
  if r->>'status' <> 'saved' or r->>'method' <> '토스' then raise exception '토스: %', r; end if;
  if public.card_ingest('test-key', '[신한체크승인] 홍*동(1234) '||td||' 00:08 (금액)31,000원 토스페이')->>'status' <> 'duplicate' then raise exception '토스페이 겹침'; end if;
  if (select data->>'method' from docs where id = r->>'id') <> '신한' then raise exception '실제 카드로'; end if;
  -- 출금은 후보로만, 같은 돈의 체크 문자가 오면 후보를 지움
  if public.card_ingest('test-key', '77,000원 가나 머니 입출금(9999) '||replace(td,'/','.')||' 00:09', '출금')->>'status' <> 'withdraw' then raise exception '출금'; end if;
  if exists (select 1 from docs where collection = 'expenses' and owner = o and data->>'amount' = '77000') then raise exception '출금이 지출로 들어감'; end if;
  if public.card_ingest('test-key', '[신한체크승인] 홍*동(1234) '||td||' 00:09 (금액)77,000원 가나몰')->>'status' <> 'saved' then raise exception '출금 뒤 체크 문자'; end if;
  if exists (select 1 from docs where collection = 'autoBox' and data->>'kind' = 'withdraw') then raise exception '출금 후보 정리'; end if;
  -- 못 읽은 글은 이름·번호를 지우고 남김
  perform public.card_ingest('test-key', '[신한체크해외승인] 홍*동(1234) '||td||' 00:10 USD 22.00 ABC');
  select data into x from docs where collection = 'autoBox' and data->>'kind' = 'unread';
  if x is null or x->>'text' ~ '홍|1234' then raise exception '못 읽은 글: %', x; end if;
  if public.card_ingest('test-key', '5,000원 홍길동 입출금(9999) 12.29 18:31', '입금')->>'status' <> 'ignored' then raise exception '입금'; end if;
  -- 세금은 비정기 필수
  r := public.card_ingest('test-key', '신한카드(5678)승인 홍*동 292,300원(일시불)'||td||' 00:11 지자체세입금 누적1원');
  if (select data->>'essential' from docs where id = r->>'id') <> 'true' then raise exception '세금'; end if;
  begin perform public.card_ingest('wrong', s); raise exception '잘못된 열쇠 통과'; exception when others then if sqlerrm <> 'invalid key' then raise; end if; end;
  if (select count(*) from docs where owner <> o) <> 1 then raise exception '다른 계정에 씀'; end if;
  if has_function_privilege('anon','public._card_parse(text,text,timestamp)','execute') or not has_function_privilege('anon','public.card_ingest(text,text,text)','execute') then raise exception '권한'; end if;
  raise notice '✔ 결제 자동 기록 시험 통과';
end $t$;
