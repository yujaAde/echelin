import type { SupabaseClient } from "@supabase/supabase-js";
import { nicknameMap } from "@/lib/posts";
import type { Database } from "@/types/database";

// 맛집 지도 목록 한 줄. 카카오 버전과 네이버 버전 페이지가 같이 쓴다.
export type RestaurantView = {
  id: string;
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  kakaoPlaceId: string | null;
  memo: string | null;
  createdBy: string | null; // 탈퇴한 회원이면 null
  creatorName: string;
  postCount: number;
  ratingAvg: number | null; // 별점 있는 후기의 평균. 없으면 null
  ratingCount: number;
};

export async function loadRestaurantViews(
  supabase: SupabaseClient<Database>,
): Promise<{ views: RestaurantView[] } | { error: string }> {
  const [{ data: restaurants, error }, { data: posts }] = await Promise.all([
    supabase.from("restaurants").select("*").order("created_at", { ascending: false }),
    supabase.from("posts").select("restaurant_id, rating").not("restaurant_id", "is", null),
  ]);
  if (error) return { error: error.message };

  const rows = restaurants ?? [];
  const names = await nicknameMap(supabase, rows.map((r) => r.created_by));
  const postCount = new Map<string, number>();
  const ratingSum = new Map<string, { sum: number; n: number }>();
  for (const p of posts ?? []) {
    if (!p.restaurant_id) continue;
    postCount.set(p.restaurant_id, (postCount.get(p.restaurant_id) ?? 0) + 1);
    if (p.rating !== null) {
      const cur = ratingSum.get(p.restaurant_id) ?? { sum: 0, n: 0 };
      ratingSum.set(p.restaurant_id, { sum: cur.sum + p.rating, n: cur.n + 1 });
    }
  }

  return {
    views: rows.map((r) => ({
      id: r.id,
      name: r.name,
      address: r.address,
      lat: r.lat,
      lng: r.lng,
      kakaoPlaceId: r.kakao_place_id,
      memo: r.memo,
      createdBy: r.created_by,
      creatorName: r.created_by ? (names.get(r.created_by) ?? "(알 수 없음)") : "(탈퇴한 회원)",
      postCount: postCount.get(r.id) ?? 0,
      ratingAvg: ratingSum.has(r.id) ? ratingSum.get(r.id)!.sum / ratingSum.get(r.id)!.n : null,
      ratingCount: ratingSum.get(r.id)?.n ?? 0,
    })),
  };
}
