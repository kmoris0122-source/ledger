-- 바뀐 칸만 합치는 저장 (앱의 '수정' 저장이 씀). 여러 번 실행해도 괜찮아요.
-- p_patch에 든 칸만 바꾸고 나머지 칸은 서버의 최신 값을 그대로 둠
-- p_version을 주면 그 버전일 때만 고침. 다르면 고치지 않고 'conflict'와 지금 서버 내용을 돌려줌
-- 부른 사람의 권한으로 실행(security invoker)이라 표의 보안 규칙(본인 기록만)이 그대로 적용됨
-- 순서: 이 SQL을 먼저 적용한 다음 앱을 배포해요. (먼저 적용해도 예전 앱에는 영향 없음)
create or replace function public.docs_merge(
  p_collection text, p_id text, p_patch jsonb, p_version int default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r record;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'bad patch'; end if;
  update public.docs d set data = d.data || p_patch
   where d.owner = auth.uid() and d.collection = p_collection and d.id = p_id
     and (p_version is null or d.version = p_version)
  returning d.version, d.data into r;
  if found then return jsonb_build_object('status','ok','version',r.version,'data',r.data); end if;
  select d.version, d.data into r from public.docs d
   where d.owner = auth.uid() and d.collection = p_collection and d.id = p_id;
  if found then return jsonb_build_object('status','conflict','version',r.version,'data',r.data); end if;
  return jsonb_build_object('status','not_found');
end $$;
revoke all on function public.docs_merge(text, text, jsonb, int) from public, anon;
grant execute on function public.docs_merge(text, text, jsonb, int) to authenticated;
