-- 0013_post_rating.sql
-- 맛집 후기에 별점(1~5)을 더한다.
--   * posts.rating: 후기('review')에만 쓴다. null 이면 별점 없음 (기존 글, 자유글).
--   * 작성자가 수정할 수 있어야 하므로 update 열 권한에 rating 을 추가한다.
--   * RLS 는 기존 posts 정책을 그대로 쓴다.

alter table public.posts
  add column rating smallint
  constraint posts_rating_range_check check (rating between 1 and 5);

alter table public.posts
  add constraint posts_rating_review_only_check
  check (rating is null or board = 'review');

comment on column public.posts.rating is '맛집 후기 별점 1~5. null: 별점 없음';

grant update (rating) on table public.posts to authenticated;
