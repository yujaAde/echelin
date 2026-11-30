-- =============================================================================
-- 0009_vote_exempt.sql
-- 투표에서 빼는 회원 (테스트 계정 등)
--
-- Supabase SQL Editor 에 그대로 붙여넣어 실행한다. (0001~0008 이 먼저 적용되어 있어야 함)
-- 설계 요약
--   * profiles.vote_exempt = true 인 회원은 "투표 참여 대상"에서 빠진다.
--     전원 응답 자동 마감 계산, 집계의 분모, "아직 답하지 않음" 명단 모두 제외.
--   * 관리자만 set_profile_vote_exempt() 로 바꿀 수 있다 (set_profile_approved 와 같은 방식).
-- =============================================================================

alter table public.profiles
  add column vote_exempt boolean not null default false;

comment on column public.profiles.vote_exempt is '투표 참여 대상에서 제외 (테스트 계정 등)';

create or replace function public.set_profile_vote_exempt(target_id uuid, value boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception '관리자만 투표 제외 여부를 변경할 수 있습니다.'
      using errcode = '42501';
  end if;

  update public.profiles set vote_exempt = value where id = target_id;
  if not found then
    raise exception '회원을 찾을 수 없습니다.' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.set_profile_vote_exempt(uuid, boolean) from public, anon;
grant execute on function public.set_profile_vote_exempt(uuid, boolean) to authenticated;

-- 전원 응답 판정에서도 제외
create or replace function public.close_date_vote_if_complete(target_month text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  member_count    integer;
  responder_count integer;
begin
  if not public.is_approved() then
    raise exception 'not allowed';
  end if;
  if target_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid month';
  end if;

  select count(*) into member_count
  from public.profiles
  where approved and not vote_exempt;

  select count(distinct r.user_id) into responder_count
  from (
    select user_id from public.votes where month = target_month
    union
    select user_id from public.vote_absences where month = target_month
  ) r
  join public.profiles p on p.id = r.user_id and p.approved and not p.vote_exempt;

  if member_count = 0 or responder_count < member_count then
    return false;
  end if;

  insert into public.vote_rounds (month, date_closed_at)
  values (target_month, now())
  on conflict (month) do update
    set date_closed_at = coalesce(public.vote_rounds.date_closed_at, now()),
        updated_at = now();
  return true;
end;
$$;
