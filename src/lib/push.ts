import "server-only";

import { sendNotification, WebPushError } from "web-push";
import { SITE_URL } from "@/lib/site";
import { createAdminClient } from "@/lib/supabase/admin";

// 웹 푸시 발송. 관리자 검증을 마친 서버 액션에서만 부를 것 (service_role 로 구독을 읽는다).

export type PushPayload = {
  title: string;
  body: string;
  url: string; // 알림을 누르면 열 경로 ("/votes?month=2026-12")
  tag?: string; // 같은 tag 는 기기에서 하나로 합쳐진다
};

export type PushResult = {
  members: number; // 구독이 있는 대상 회원 수
  devices: number; // 보낸 기기 수
  failed: number; // 전송 실패 기기 수 (만료된 구독은 지웠다)
};

function vapid() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  return { subject: SITE_URL, publicKey, privateKey };
}

export function isPushConfigured(): boolean {
  return vapid() !== null;
}

// userIds 가 null 이면 구독한 모든 회원에게 보낸다
export async function sendPush(userIds: string[] | null, payload: PushPayload): Promise<PushResult> {
  const vapidDetails = vapid();
  if (!vapidDetails) throw new Error("웹 푸시 키(VAPID)가 설정되지 않았습니다.");
  if (userIds !== null && userIds.length === 0) return { members: 0, devices: 0, failed: 0 };

  const admin = createAdminClient();
  let query = admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth");
  if (userIds !== null) query = query.in("user_id", userIds);
  const { data: subs, error } = await query;
  if (error) throw new Error(error.message);
  if (!subs || subs.length === 0) return { members: 0, devices: 0, failed: 0 };

  const body = JSON.stringify(payload);
  const expired: string[] = [];
  let devices = 0;
  let failed = 0;

  const results = await Promise.allSettled(
    subs.map((s) =>
      sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        body,
        { vapidDetails, TTL: 60 * 60 * 24, timeout: 10_000, urgency: "normal" },
      ),
    ),
  );
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      devices++;
      return;
    }
    failed++;
    const err = r.reason;
    // 404/410 은 구독이 사라진 기기 (앱 삭제, 알림 끔 등). 다시 보내도 소용없으니 지운다.
    if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) {
      expired.push(subs[i].id);
    } else {
      console.error("push send failed", err instanceof Error ? err.message : err);
    }
  });

  if (expired.length > 0) {
    await admin.from("push_subscriptions").delete().in("id", expired);
  }

  return { members: new Set(subs.map((s) => s.user_id)).size, devices, failed };
}
