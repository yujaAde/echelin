-- 0012_place_vote_close.sql
-- 맛집 투표 마감을 더한다.
--   * vote_rounds.place_deadline: 맛집 투표 마감 예정 시각. null 이면 앱 기본값
--     (모임 날짜 전날 23:59 KST. 모임 날짜가 없거나 투표 시작보다 앞서면 마감 없음).
--   * vote_rounds.place_closed_at: 운영진이 수동으로 마감한 시각. null 이면 마감 안 됨.
--   마감되면 그 달은 "맛집 투표 마감" 단계가 되어 추천·투표를 더 받지 않는다.
--   RLS 는 기존 vote_rounds 정책(승인 회원 읽기, 운영진 쓰기)을 그대로 쓴다.

alter table public.vote_rounds
  add column place_deadline  timestamptz,
  add column place_closed_at timestamptz;

comment on column public.vote_rounds.place_deadline  is '맛집 투표 마감 예정 시각. null: 앱 기본값(모임 전날 23:59 KST)';
comment on column public.vote_rounds.place_closed_at is '운영진이 맛집 투표를 수동 마감한 시각. null: 마감 안 됨';
