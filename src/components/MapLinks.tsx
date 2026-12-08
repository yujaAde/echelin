"use client";

import { SITE_URL } from "@/lib/site";

// 가게를 카카오맵/네이버 지도에서 열어 보는 작은 링크. 별점·리뷰·영업시간은 API 로 못 받으니 앱으로 넘겨 준다.
//  - 카카오로 찾은 가게: 장소 ID 로 상세 페이지
//  - 좌표만 있는 가게(네이버로 찾은 곳): 그 좌표에 핀을 찍어 연다 (이름 검색은 엉뚱한 곳이 나올 수 있다)
//  - 이름만 있는 가게: 이름 검색
// 네이버는 폰에서 앱 스킴(nmap://)으로 바로 열고, 앱이 없으면 웹 지도로 넘어간다.

type Place = {
  name: string;
  address: string | null;
  kakaoPlaceId: string | null;
  lat: number | null;
  lng: number | null;
};

function hasCoords(p: Place): p is Place & { lat: number; lng: number } {
  return p.lat !== null && p.lng !== null && Number.isFinite(p.lat) && Number.isFinite(p.lng);
}

export function kakaoMapUrl(p: Place): string {
  if (p.kakaoPlaceId) return `https://place.map.kakao.com/${encodeURIComponent(p.kakaoPlaceId)}`;
  if (hasCoords(p)) return `https://map.kakao.com/link/map/${encodeURIComponent(p.name)},${p.lat},${p.lng}`;
  return `https://map.kakao.com/link/search/${encodeURIComponent(p.name)}`;
}

// 네이버 웹 지도는 중심 좌표를 EPSG:3857(웹 메르카토르) 로 받는다
function toWebMercator(lat: number, lng: number): { x: number; y: number } {
  const R = 20037508.34;
  const x = (lng * R) / 180;
  const y = ((Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / (Math.PI / 180)) * R) / 180;
  return { x, y };
}

export function naverWebUrl(p: Place): string {
  const base = `https://map.naver.com/p/search/${encodeURIComponent(p.name)}`;
  if (!hasCoords(p)) return base;
  // 그 좌표 근처에서 검색해 같은 이름의 다른 동네 가게가 먼저 잡히지 않게 한다
  const { x, y } = toWebMercator(p.lat, p.lng);
  return `${base}?c=${x.toFixed(2)},${y.toFixed(2)},16.00,0,0,0,dh`;
}

// 네이버 지도 앱 스킴. appname 은 필수 (우리 사이트 주소)
function naverAppScheme(p: Place): string {
  const appname = encodeURIComponent(SITE_URL);
  if (hasCoords(p)) {
    return `nmap://place?lat=${p.lat}&lng=${p.lng}&name=${encodeURIComponent(p.name)}&appname=${appname}`;
  }
  return `nmap://search?query=${encodeURIComponent(p.name)}&appname=${appname}`;
}

function openNaver(e: React.MouseEvent<HTMLAnchorElement>, p: Place) {
  const ua = window.navigator.userAgent;
  const android = /Android/i.test(ua);
  const ios = /iPhone|iPad|iPod/i.test(ua);
  if (!android && !ios) return; // PC 는 href(웹 지도) 그대로

  e.preventDefault();
  const scheme = naverAppScheme(p);
  const web = naverWebUrl(p);

  if (android) {
    // 앱이 있으면 열고, 없으면 웹 지도로 (스토어로 보내지 않는다)
    const body = scheme.slice("nmap://".length);
    window.location.href =
      `intent://${body}#Intent;scheme=nmap;action=android.intent.action.VIEW;` +
      `category=android.intent.category.BROWSABLE;package=com.nhn.android.nmap;` +
      `S.browser_fallback_url=${encodeURIComponent(web)};end`;
    return;
  }

  // iOS: 스킴을 열어 보고, 앱으로 넘어가지 않았으면 잠시 뒤 웹 지도로
  const timer = window.setTimeout(() => {
    window.location.href = web;
  }, 1500);
  const cancel = () => window.clearTimeout(timer);
  window.addEventListener("pagehide", cancel, { once: true });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) cancel();
    },
    { once: true },
  );
  window.location.href = scheme;
}

export function MapLinks({
  name,
  address,
  kakaoPlaceId,
  lat,
  lng,
  className = "",
}: Place & { className?: string }) {
  const p: Place = { name, address, kakaoPlaceId, lat, lng };
  const link = "text-xs text-brand hover:underline";
  return (
    <span className={`inline-flex flex-wrap gap-x-3 ${className}`}>
      <a href={kakaoMapUrl(p)} target="_blank" rel="noopener noreferrer" className={link}>
        카카오맵
      </a>
      <a
        href={naverWebUrl(p)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => openNaver(e, p)}
        className={link}
      >
        네이버 지도
      </a>
    </span>
  );
}
