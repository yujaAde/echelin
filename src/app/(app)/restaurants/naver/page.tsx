import { Suspense } from "react";
import Link from "next/link";
import { linkClass, pageTitle } from "@/components/ui";
import { requireApproved } from "@/lib/auth";
import { isNaverConfigured } from "@/lib/naver";
import { createClient } from "@/lib/supabase/server";
import { loadRestaurantViews } from "../data";
import { NaverRestaurantsClient } from "./NaverRestaurantsClient";

export const metadata = { title: "맛집 지도 (네이버) | E슐랭" };

// 카카오 버전(/restaurants)과 비교하기 위한 네이버 지도 버전. 저장 목록은 같은 테이블을 쓴다.
export default function NaverRestaurantsPage() {
  return (
    <section className="space-y-5">
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className={pageTitle}>맛집 지도 (네이버)</h1>
          <Link href="/restaurants" className={`${linkClass} text-sm`}>
            카카오 버전 보기
          </Link>
        </div>
        <p className="text-sm text-ink-soft">
          네이버 지도와 네이버 검색으로 만든 비교용 화면이에요. 저장한 맛집은 카카오 버전과 같아요.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-ink-soft">불러오는 중...</p>}>
        <Body />
      </Suspense>
    </section>
  );
}

async function Body() {
  const { user, profile } = await requireApproved();
  const supabase = await createClient();
  const result = await loadRestaurantViews(supabase);
  if ("error" in result) {
    return <p className="text-sm text-danger">맛집 목록을 불러오지 못했습니다. ({result.error})</p>;
  }
  return (
    <NaverRestaurantsClient
      restaurants={result.views}
      currentUserId={user.id}
      isAdmin={profile.role === "admin"}
      mapKeyConfigured={Boolean(process.env.NEXT_PUBLIC_NAVER_MAP_CLIENT_ID)}
      searchConfigured={isNaverConfigured()}
    />
  );
}
