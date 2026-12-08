"use client";

import { useEffect, useRef, useState } from "react";
import { btnSmall, btnSmallPrimary } from "@/components/ui";
import { removePushSubscription, savePushSubscription } from "@/lib/pushActions";

// 투표 알림(웹 푸시) 켜기/끄기. 브라우저가 푸시를 지원하고 VAPID 공개키가 있을 때만 보인다.
//  - 안드로이드 Chrome: 바로 켤 수 있다
//  - 아이폰: 홈 화면에 추가한 앱 안에서만 켤 수 있다 (Safari 탭, 카카오톡 안에서는 불가)
//  - 서비스 워커(/sw.js)가 알림을 받아 띄우고, 누르면 투표 페이지를 연다

type Status = "loading" | "unsupported" | "ios-tab" | "denied" | "off" | "on";

const DISMISS_KEY = "echelin.notifyDismissed";

function isSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function isIosTab(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  const ios = /iPhone|iPad|iPod/i.test(nav.userAgent);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
  return ios && !standalone;
}

// VAPID 공개키(base64url) → 바이트 배열. subscribe() 가 요구하는 형식.
function base64UrlToBytes(value: string): ArrayBuffer {
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  const raw = window.atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}

export function NotifyToggle({
  publicKey,
  savedEndpoints,
  compact = false,
}: {
  publicKey: string;
  savedEndpoints: string[]; // 서버에 저장된 내 구독 주소들. 이 기기 구독이 여기 없으면 "꺼짐"으로 본다
  compact?: boolean; // 한 줄짜리 (투표 페이지 머리)
}) {
  const [status, setStatus] = useState<Status>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const regRef = useRef<ServiceWorkerRegistration | null>(null);
  const savedKey = savedEndpoints.join("\n");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!isSupported()) {
        setStatus(isIosTab() ? "ios-tab" : "unsupported");
        return;
      }
      try {
        setDismissed(window.localStorage.getItem(DISMISS_KEY) === "1");
      } catch {
        // 저장 불가 환경이면 매번 보인다
      }
      try {
        const reg = await navigator.serviceWorker.register("/sw.js");
        const sub = await reg.pushManager.getSubscription();
        if (cancelled) return;
        regRef.current = reg;
        const saved = savedKey ? savedKey.split("\n") : [];
        if (sub && saved.includes(sub.endpoint)) setStatus("on");
        else if (Notification.permission === "denied") setStatus("denied");
        else setStatus("off");
      } catch {
        if (!cancelled) setStatus("unsupported");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [savedKey]);

  async function registration(): Promise<ServiceWorkerRegistration> {
    return regRef.current ?? (await navigator.serviceWorker.ready);
  }

  async function turnOn() {
    setBusy(true);
    setError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await registration();
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToBytes(publicKey),
        });
      }
      const keys = sub.toJSON().keys ?? {};
      const result = await savePushSubscription({
        endpoint: sub.endpoint,
        p256dh: keys.p256dh ?? "",
        auth: keys.auth ?? "",
        userAgent: navigator.userAgent,
      });
      if (result.error) {
        setError(`알림을 켜지 못했어요. (${result.error})`);
        return;
      }
      setStatus("on");
    } catch (e) {
      setError(`알림을 켜지 못했어요. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setError(null);
    try {
      const reg = await registration();
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await removePushSubscription(sub.endpoint);
        await sub.unsubscribe();
      }
      setStatus("off");
    } catch (e) {
      setError(`알림을 끄지 못했어요. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // 무시
    }
    setDismissed(true);
  }

  if (status === "loading" || status === "unsupported") return null;

  if (status === "ios-tab") {
    if (compact) return null;
    return <p className="text-xs text-ink-faint">아이폰은 홈 화면에 추가한 앱에서 열어야 투표 알림을 켤 수 있어요.</p>;
  }

  if (status === "denied") {
    if (compact) return null;
    return (
      <p className="text-xs text-ink-faint">
        이 브라우저에서 알림이 차단되어 있어요. 브라우저 설정에서 허용하면 투표 알림을 켤 수 있어요.
      </p>
    );
  }

  if (status === "on") {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft">
        <span>
          <span aria-hidden>🔔</span> 이 기기로 투표 알림을 받고 있어요.
        </span>
        <button type="button" onClick={turnOff} disabled={busy} className="text-xs text-ink-faint underline hover:text-ink">
          {busy ? "끄는 중..." : "알림 끄기"}
        </button>
        {error && <span className="w-full text-xs text-danger">{error}</span>}
      </div>
    );
  }

  // status === "off"
  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft">
        <span>투표가 시작되면 알려 드릴까요?</span>
        <button type="button" onClick={turnOn} disabled={busy} className={btnSmallPrimary}>
          {busy ? "켜는 중..." : "알림 받기"}
        </button>
        {error && <span className="w-full text-xs text-danger">{error}</span>}
      </div>
    );
  }

  if (dismissed) return null;

  return (
    <div className="space-y-3 rounded-card border border-line bg-surface px-4 py-3 text-sm text-ink">
      <p className="font-medium">투표가 시작되면 알려 드릴까요?</p>
      <p className="text-ink-soft">날짜 투표, 맛집 추천, 맛집 투표가 열릴 때 이 기기로 알림을 보내요.</p>
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={turnOn} disabled={busy} className={btnSmallPrimary}>
          {busy ? "켜는 중..." : "알림 받기"}
        </button>
        <button type="button" onClick={dismiss} className={btnSmall}>
          다시 보지 않기
        </button>
      </div>
    </div>
  );
}
