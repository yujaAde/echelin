import { createClient } from "@/lib/supabase/server";
import { NotifyToggle } from "@/components/NotifyToggle";

// 알림 켜기/끄기 카드의 서버 쪽. 내 구독 목록을 읽어 클라이언트 토글에 넘긴다.
// VAPID 공개키가 없으면(아직 설정 전) 아무것도 그리지 않는다.
// cookies() 를 읽으므로 Suspense 경계 안에서만 쓸 것.
export async function NotifyCard({ compact }: { compact?: boolean }) {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!publicKey) return null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase.from("push_subscriptions").select("endpoint").eq("user_id", user.id);
  return (
    <NotifyToggle publicKey={publicKey} savedEndpoints={(data ?? []).map((d) => d.endpoint)} compact={compact} />
  );
}
