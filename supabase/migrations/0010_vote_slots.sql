-- 0010_vote_slots.sql
-- 날짜 투표에 시간대(점심/저녁)를 더한다.
--   * votes.slot: 'lunch' | 'dinner'. 기존 행은 null(시간 미정)로 남는다.
--   * 한 회원이 같은 날짜·시간대에 두 번 표를 넣을 수 없다.
--     (옛 표는 slot 이 null 이라 coalesce 로 묶어 유일성을 유지한다)

alter table public.votes
  add column slot text
  constraint votes_slot_check check (slot in ('lunch', 'dinner'));

comment on column public.votes.slot is '참석 가능한 시간대. lunch=점심, dinner=저녁, null=시간대 없이 넣은 옛 표';

alter table public.votes drop constraint if exists votes_user_date_unique;

create unique index if not exists votes_user_date_slot_unique_idx
  on public.votes (user_id, date, coalesce(slot, ''));

comment on table public.votes is '월별 참석 가능일·시간대 투표. 한 회원이 같은 날짜·시간대에 두 번 투표할 수 없다.';
