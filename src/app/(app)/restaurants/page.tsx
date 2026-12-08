import { Suspense } from "react";
import Link from "next/link";
import { linkClass, pageTitle } from "@/components/ui";
import { requireApproved } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadRestaurantViews } from "./data";
import { RestaurantsClient } from "./RestaurantsClient";

export const metadata = { title: "맛집 지도 | E슐랭" };

export default function RestaurantsPage() {
  return (
    <section className="space-y-5">
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className={pageTitle}>맛집 지도</h1>
          {/* 비교용 네이버 지도 버전. 어느 쪽을 쓸지 정하면 정리한다 */}
          <Link href="/restaurants/naver" className={`${linkClass} text-sm`}>
            네이버 버전 보기
          </Link>
        </div>
        <p className="text-sm text-ink-soft">
          다녀왔거나 가 보고 싶은 곳을 찾아 저장하세요. 저장한 곳은 지도에 핀으로 보입니다.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-ink-soft">불러오는 중...</p>}>
        <RestaurantsBody />
      </Suspense>
    </section>
  );
}

async function RestaurantsBody() {
  const { user, profile } = await requireApproved();
  const supabase = await createClient();
  const result = await loadRestaurantViews(supabase);
  if ("error" in result) {
    return <p className="text-sm text-danger">맛집 목록을 불러오지 못했습니다. ({result.error})</p>;
  }
  return (
    <RestaurantsClient
      restaurants={result.views}
      currentUserId={user.id}
      isAdmin={profile.role === "admin"}
    />
  );
}
