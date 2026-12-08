"use server";

import { requireApproved } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

type Result = { error?: string };

export type SubscriptionInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
};

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

// 브라우저가 발급한 푸시 구독을 저장한다. 같은 기기(endpoint)를 다른 계정이 쓰고 있었다면
// 지금 로그인한 계정으로 옮긴다 (한 폰을 두 사람이 번갈아 쓰는 경우).
export async function savePushSubscription(input: SubscriptionInput): Promise<Result> {
  const { user } = await requireApproved();

  const endpoint = typeof input.endpoint === "string" ? input.endpoint.trim() : "";
  const p256dh = typeof input.p256dh === "string" ? input.p256dh.trim() : "";
  const auth = typeof input.auth === "string" ? input.auth.trim() : "";
  if (!isHttpsUrl(endpoint) || endpoint.length > 2000 || !p256dh || !auth || p256dh.length > 300 || auth.length > 100) {
    return { error: "구독 정보가 올바르지 않습니다." };
  }
  const userAgent = typeof input.userAgent === "string" ? input.userAgent.slice(0, 200) : null;

  const admin = createAdminClient();
  const { error: delError } = await admin.from("push_subscriptions").delete().eq("endpoint", endpoint);
  if (delError) return { error: delError.message };
  const { error } = await admin
    .from("push_subscriptions")
    .insert({ user_id: user.id, endpoint, p256dh, auth, user_agent: userAgent });
  if (error) return { error: error.message };
  return {};
}

// 이 기기의 구독을 지운다 (알림 끄기). 본인 행만 지워진다.
export async function removePushSubscription(endpoint: string): Promise<Result> {
  const { user } = await requireApproved();
  if (typeof endpoint !== "string" || !endpoint) return { error: "구독 정보가 올바르지 않습니다." };

  const admin = createAdminClient();
  const { error } = await admin.from("push_subscriptions").delete().eq("endpoint", endpoint).eq("user_id", user.id);
  if (error) return { error: error.message };
  return {};
}
