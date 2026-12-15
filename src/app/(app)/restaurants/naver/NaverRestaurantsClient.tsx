"use client";

import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { FormMessage } from "@/components/FormMessage";
import { MapLinks } from "@/components/MapLinks";
import { Stars } from "@/components/posts/Stars";
import { btnPrimary, btnSmall, btnSmallDanger, btnSmallPrimary, inputClass, listBox, sectionTitle } from "@/components/ui";
import { escapeHtml } from "@/lib/kakao";
import type { NaverPlace } from "@/lib/naver";
import { loadNaverMaps } from "@/lib/naverMaps";
import { searchNaverPlaces } from "@/app/(app)/votes/actions";
import { addRestaurant, deleteRestaurant, updateRestaurantMemo, type RestaurantFormState } from "../actions";
import type { RestaurantView } from "../data";

// 네이버 지도 + 네이버 지역 검색으로 만든 맛집 지도. 카카오 버전(RestaurantsClient)과 같은 구조.
//  - 지도: 네이버 지도 JavaScript API (Client ID 는 공개키, 등록한 도메인에서만 동작)
//  - 검색: 네이버 지역 검색 (서버 액션, 키는 서버 전용, 결과 최대 5개)
//  - 저장: 같은 restaurants 테이블. 네이버는 장소 ID 가 없어 kakao_place_id 는 비워 둔다

// 저장된 맛집이 없을 때의 기본 중심 (서울시청)
const DEFAULT_CENTER = { lat: 37.5665, lng: 126.978 };

// 같은 가게인지 판정: 이름이 같거나(대소문자·공백 무시), 좌표가 30m 안
function isSameAsSaved(item: NaverPlace, saved: RestaurantView[]): boolean {
  const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  const name = norm(item.name);
  return saved.some((r) => {
    if (norm(r.name) === name) return true;
    if (r.lat === null || r.lng === null) return false;
    const dLat = (r.lat - item.lat) * 111_000;
    const dLng = (r.lng - item.lng) * 111_000 * Math.cos((item.lat * Math.PI) / 180);
    return Math.hypot(dLat, dLng) < 30;
  });
}

function infoContent(name: string): string {
  return `<div style="padding:6px 10px;font-size:13px;white-space:nowrap;color:#111">${escapeHtml(name)}</div>`;
}

export function NaverRestaurantsClient({
  restaurants,
  currentUserId,
  isAdmin,
  mapKeyConfigured,
  searchConfigured,
}: {
  restaurants: RestaurantView[];
  currentUserId: string;
  isAdmin: boolean;
  mapKeyConfigured: boolean;
  searchConfigured: boolean;
}) {
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<naver.maps.Map | null>(null);
  const markersRef = useRef<Map<string, { marker: naver.maps.Marker; info: naver.maps.InfoWindow }>>(new Map());
  const openInfoRef = useRef<naver.maps.InfoWindow | null>(null);
  const tempMarkerRef = useRef<naver.maps.Marker | null>(null);

  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string>();

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<NaverPlace[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string>();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const [saveState, saveAction, saving] = useActionState<RestaurantFormState, FormData>(
    async (prev, formData) => {
      const result = await addRestaurant(prev, formData);
      if (result.success) {
        tempMarkerRef.current?.setMap(null);
        tempMarkerRef.current = null;
        setSelectedKey(null);
      }
      return result;
    },
    {},
  );

  // 1) SDK 로드 + 지도 생성
  useEffect(() => {
    if (!mapKeyConfigured) return;
    let cancelled = false;
    loadNaverMaps()
      .then(() => {
        if (cancelled || !mapEl.current || mapRef.current || !window.naver) return;
        const n = window.naver.maps;
        mapRef.current = new n.Map(mapEl.current, {
          center: new n.LatLng(DEFAULT_CENTER.lat, DEFAULT_CENTER.lng),
          zoom: 12,
          mapDataControl: false,
        });
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setMapError(err instanceof Error ? err.message : "지도를 불러오지 못했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, [mapKeyConfigured]);

  const closeOpenInfo = useCallback(() => {
    openInfoRef.current?.close();
    openInfoRef.current = null;
  }, []);

  // 2) 저장된 맛집 마커 동기화
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !window.naver) return;
    const n = window.naver.maps;

    for (const { marker } of markersRef.current.values()) marker.setMap(null);
    markersRef.current.clear();
    closeOpenInfo();

    const bounds = new n.LatLngBounds();
    let count = 0;
    let last: naver.maps.LatLng | null = null;
    for (const r of restaurants) {
      if (r.lat === null || r.lng === null) continue;
      const position = new n.LatLng(r.lat, r.lng);
      const marker = new n.Marker({ position, map, title: r.name });
      const info = new n.InfoWindow({ content: infoContent(r.name), borderWidth: 1, borderColor: "#ccc" });
      n.Event.addListener(marker, "click", () => {
        closeOpenInfo();
        info.open(map, marker);
        openInfoRef.current = info;
      });
      markersRef.current.set(r.id, { marker, info });
      bounds.extend(position);
      last = position;
      count++;
    }
    if (count > 1) map.fitBounds(bounds, 40);
    else if (count === 1 && last) {
      map.setCenter(last);
      map.setZoom(16);
    }
  }, [ready, restaurants, closeOpenInfo]);

  function focusRestaurant(id: string) {
    const map = mapRef.current;
    const entry = markersRef.current.get(id);
    if (!map || !entry) return;
    closeOpenInfo();
    map.panTo(entry.marker.getPosition());
    entry.info.open(map, entry.marker);
    openInfoRef.current = entry.info;
    mapEl.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function showTempMarker(item: NaverPlace) {
    const map = mapRef.current;
    if (!map || !window.naver) return;
    const n = window.naver.maps;
    const position = new n.LatLng(item.lat, item.lng);
    tempMarkerRef.current?.setMap(null);
    tempMarkerRef.current = new n.Marker({ position, map, title: item.name });
    closeOpenInfo();
    map.panTo(position);
    if (map.getZoom() < 16) map.setZoom(16);
  }

  async function search(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const keyword = query.trim();
    if (!keyword) return;
    setSearching(true);
    setSearchMessage(undefined);
    setSelectedKey(null);
    const result = await searchNaverPlaces(keyword);
    setSearching(false);
    if ("error" in result) {
      setResults([]);
      setSearchMessage(result.error);
      return;
    }
    setResults(result.items);
    if (result.items.length === 0) setSearchMessage("찾은 곳이 없습니다. 가게 이름이나 동네를 바꿔 보세요.");
  }

  const keyOf = (item: NaverPlace) => `${item.name}|${item.address}`;

  return (
    <div className="space-y-8">
      {mapKeyConfigured ? (
        <div
          ref={mapEl}
          className="h-80 w-full overflow-hidden rounded-card border border-line bg-surface-muted sm:h-96"
        />
      ) : (
        <div className="rounded-card border border-dashed border-line px-4 py-8 text-center text-sm text-ink-soft">
          네이버 지도 키(NEXT_PUBLIC_NAVER_MAP_CLIENT_ID)가 아직 없어요. NCP 콘솔 &gt; Maps &gt; Application 에서 Dynamic Map
          을 켠 뒤 Client ID 를 넣으면 여기에 지도가 보여요.
        </div>
      )}
      {mapError && <FormMessage error={mapError} />}

      {/* 검색 */}
      <section className="space-y-3">
        <h2 className={sectionTitle}>맛집 찾기 (네이버)</h2>
        {!searchConfigured && (
          <p className="text-sm text-ink-soft">네이버 검색 키가 서버에 없어 검색할 수 없어요.</p>
        )}
        <form onSubmit={search} className="flex gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="가게 이름, 또는 동네와 메뉴 (예: 성수동 파스타)"
            aria-label="검색어"
            disabled={!searchConfigured}
            className={inputClass}
          />
          <button type="submit" disabled={!searchConfigured || searching} className={`${btnPrimary} shrink-0`}>
            {searching ? "찾는 중..." : "검색"}
          </button>
        </form>
        <p className="text-xs text-ink-faint">네이버 지역 검색은 한 번에 5곳까지만 보여 줘요. 흔한 이름이면 동네를 붙여 검색하세요.</p>
        {searchMessage && <p className="text-sm text-ink-soft">{searchMessage}</p>}
        <FormMessage error={saveState.error} success={saveState.success} />

        {results.length > 0 && (
          <ul className={listBox}>
            {results.map((item) => {
              const key = keyOf(item);
              const isSaved = isSameAsSaved(item, restaurants);
              const isSelected = selectedKey === key;
              return (
                <li key={key} className={`space-y-2 px-4 py-3 text-sm ${isSelected ? "bg-accent-soft" : ""}`}>
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedKey(key);
                        showTempMarker(item);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="font-semibold text-ink">{item.name}</p>
                      <p className="flex flex-wrap gap-x-2 text-xs text-ink-faint">
                        <span>{item.address}</span>
                        {item.category && <span>{item.category}</span>}
                      </p>
                    </button>
                    {isSaved ? (
                      <span className="shrink-0 text-xs text-ink-faint">이미 저장됨</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedKey(isSelected ? null : key);
                          if (!isSelected) showTempMarker(item);
                        }}
                        className={`${btnSmall} shrink-0`}
                      >
                        {isSelected ? "접기" : "저장"}
                      </button>
                    )}
                  </div>
                  {isSelected && !isSaved && (
                    <form action={saveAction} className="flex flex-col gap-2 sm:flex-row">
                      <input type="hidden" name="name" value={item.name} />
                      <input type="hidden" name="address" value={item.address} />
                      <input type="hidden" name="lat" value={item.lat} />
                      <input type="hidden" name="lng" value={item.lng} />
                      <input
                        type="text"
                        name="memo"
                        maxLength={500}
                        placeholder="메모 (예: 웨이팅 김, 주차 가능)"
                        aria-label="메모"
                        className={inputClass}
                      />
                      <button type="submit" disabled={saving} className={`${btnPrimary} shrink-0`}>
                        {saving ? "저장 중..." : "이 맛집 저장"}
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 저장된 목록 */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className={sectionTitle}>저장한 맛집</h2>
          <span className="text-sm text-ink-soft">{restaurants.length}곳</span>
        </div>
        {restaurants.length === 0 ? (
          <div className="rounded-card border border-dashed border-line px-4 py-10 text-center">
            <p className="text-sm text-ink-soft">아직 저장한 곳이 없어요. 위에서 찾아 첫 맛집을 저장해 보세요.</p>
          </div>
        ) : (
          <ul className={listBox}>
            {restaurants.map((r) => (
              <RestaurantRow
                key={r.id}
                restaurant={r}
                canEdit={r.createdBy === currentUserId || isAdmin}
                onFocus={() => focusRestaurant(r.id)}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function RestaurantRow({
  restaurant: r,
  canEdit,
  onFocus,
}: {
  restaurant: RestaurantView;
  canEdit: boolean;
  onFocus: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState<RestaurantFormState, FormData>(
    async (prev, formData) => {
      const result = await updateRestaurantMemo(prev, formData);
      if (result.success) setEditing(false);
      return result;
    },
    {},
  );

  return (
    <li className="space-y-2 px-4 py-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <button type="button" onClick={onFocus} className="min-w-0 flex-1 text-left" title="지도에서 보기">
          <p className="font-semibold text-ink">{r.name}</p>
          {r.address && <p className="text-xs text-ink-faint">{r.address}</p>}
          {r.memo && !editing && <p className="mt-1 whitespace-pre-wrap text-ink-soft">{r.memo}</p>}
          <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-ink-faint">
            <span>{r.creatorName} 저장</span>
            {r.postCount > 0 && <span>후기 {r.postCount}</span>}
            {r.ratingAvg !== null && (
              <span className="inline-flex items-center gap-1">
                <Stars value={r.ratingAvg} />
                <span>{r.ratingAvg.toFixed(1)} ({r.ratingCount})</span>
              </span>
            )}
          </p>
        </button>
        <MapLinks
          name={r.name}
          address={r.address}
          kakaoPlaceId={r.kakaoPlaceId}
          lat={r.lat}
          lng={r.lng}
          className="shrink-0 pt-0.5"
        />
        {canEdit && (
          <div className="flex shrink-0 gap-1">
            <button type="button" onClick={() => setEditing((v) => !v)} className={btnSmall}>
              {editing ? "취소" : "메모"}
            </button>
            <ConfirmButton
              action={deleteRestaurant}
              hidden={{ id: r.id }}
              message={`${r.name} 을(를) 지울까요? 연결된 후기는 남지만 맛집 정보는 사라집니다.`}
              className={btnSmallDanger}
            >
              삭제
            </ConfirmButton>
          </div>
        )}
      </div>
      {editing && (
        <form action={action} className="flex flex-col gap-2 sm:flex-row">
          <input type="hidden" name="id" value={r.id} />
          <input
            type="text"
            name="memo"
            maxLength={500}
            defaultValue={r.memo ?? ""}
            placeholder="메모"
            aria-label="메모"
            className={inputClass}
          />
          <button type="submit" disabled={pending} className={`${btnSmallPrimary} shrink-0 py-2`}>
            {pending ? "저장 중..." : "메모 저장"}
          </button>
        </form>
      )}
      <FormMessage error={state.error} />
    </li>
  );
}
