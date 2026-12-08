-- =============================================================================
-- 0011_push_subscriptions.sql
-- 웹 푸시 알림 구독
--
-- Supabase SQL Editor 에 그대로 붙여넣어 실행한다. (0001~0010 이 먼저 적용되어 있어야 함)
-- 설계 요약
--   * 회원이 "알림 받기"를 누르면 브라우저가 발급한 구독 주소(endpoint)와 암호화 키가 저장된다.
--   * 한 회원이 기기(브라우저)마다 구독 하나씩 가질 수 있다. endpoint 가 기기 식별자.
--   * 본인 행만 넣고 지운다. 읽기는 본인 + 관리자(발송 대상 수를 보여 주기 위해).
--   * 실제 발송은 서버(service_role)에서만 한다. 만료된 구독은 발송 실패 시 서버가 지운다.
-- =============================================================================

create table public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now()
);

comment on table public.push_subscriptions is '웹 푸시 알림 구독. 회원 기기(브라우저)마다 한 행.';
comment on column public.push_subscriptions.endpoint is '브라우저 푸시 서비스가 발급한 구독 주소. 기기 식별자 역할.';

create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on table public.push_subscriptions from anon;
revoke all on table public.push_subscriptions from authenticated;
grant select, insert, delete on table public.push_subscriptions to authenticated;

create policy "push_subscriptions_select_own_or_admin"
  on public.push_subscriptions for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

create policy "push_subscriptions_insert_own"
  on public.push_subscriptions for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid());

create policy "push_subscriptions_delete_own"
  on public.push_subscriptions for delete to authenticated
  using (user_id = auth.uid());
