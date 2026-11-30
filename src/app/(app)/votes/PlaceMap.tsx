"use client";

import { useEffect, useRef, useState } from "react";
import { escapeHtml } from "@/lib/kakao";

type SearchItem = kakao.maps.services.PlacesSearchResultItem;

// 저장된 맛집이 없을 때의 기본 중심 (서울시청). 위치 권한을 주면 현재 위치로 옮긴다.
const DEFAULT_CENTER = { lat: 37.5665, lng: 126.978 };
const MAX_NEARBY_PAGES = 3; // 카카오 카테고리 검색은 15개씩 최대 3페이지 = 45곳

// 지도에서 가게를 고르는 화면. 카카오맵 SDK 는 이미 로드된 상태에서만 그린다.
//  - 검색 결과(keywordItems)가 있으면 그 핀을 보여 주고
//  - 없으면 지도를 움직일 때마다 보이는 범위의 음식점을 핀으로 깐다
export function PlaceMap({
  keywordItems,
  selectedId,
  onSelect,
}: {
  keywordItems: SearchItem[];
  selectedId: string | null;
  onSelect: (item: SearchItem) => void;
}) {
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<kakao.maps.Map | null>(null);
  const markersRef = useRef<Map<string, kakao.maps.Marker>>(new Map());
  const infoRef = useRef<kakao.maps.InfoWindow | null>(null);
  const itemsRef = useRef<Map<string, SearchItem>>(new Map());
  const nearbyRequest = useRef(0);
  const idleTimer = useRef<number | null>(null);
  const searchNearbyRef = useRef<() => void>(() => {});
  const keywordModeRef = useRef(false);
  const onSelectRef = useRef(onSelect);

  const [nearby, setNearby] = useState<SearchItem[]>([]);
  const [loadingNearby, setLoadingNearby] = useState(false);
  const [located, setLocated] = useState<"idle" | "ok" | "denied">(() =>
    typeof navigator !== "undefined" && navigator.geolocation ? "idle" : "denied",
  );

  const keywordMode = keywordItems.length > 0;
  const items = keywordMode ? keywordItems : nearby;

  // 최신 콜백/모드를 지도 이벤트 핸들러에서 쓰기 위해 ref 에 복사한다
  useEffect(() => {
    onSelectRef.current = onSelect;
    keywordModeRef.current = keywordMode;
  }, [onSelect, keywordMode]);

  // 1) 지도 생성 + 현재 위치 + 이동 시 주변 음식점 검색
  useEffect(() => {
    if (!mapEl.current || mapRef.current) return;
    const requestCounter = nearbyRequest;
    const k = window.kakao.maps;
    const map = new k.Map(mapEl.current, {
      center: new k.LatLng(DEFAULT_CENTER.lat, DEFAULT_CENTER.lng),
      level: 4,
    });
    mapRef.current = map;

    const searchNearby = () => {
      if (keywordModeRef.current) return;
      const token = ++nearbyRequest.current;
      const bounds = map.getBounds();
      const places = new k.services.Places();
      const collected: SearchItem[] = [];
      setLoadingNearby(true);
      places.categorySearch(
        "FD6",
        (result, status, pagination) => {
          if (token !== nearbyRequest.current) return; // 더 최근 요청이 있으면 버린다
          if (status === k.services.Status.OK) {
            collected.push(...result);
            if (pagination.hasNextPage && pagination.current < MAX_NEARBY_PAGES) {
              pagination.nextPage();
              return;
            }
          }
          setLoadingNearby(false);
          setNearby([...collected]);
        },
        { bounds, size: 15 },
      );
    };

    searchNearbyRef.current = searchNearby;
    const scheduleSearch = () => {
      if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
      idleTimer.current = window.setTimeout(searchNearby, 300);
    };
    // 드래그, 확대, setCenter 같은 코드 이동까지 모두 잡는다 (idle 만으로는 코드 이동을 놓칠 수 있다)
    for (const type of ["idle", "center_changed", "zoom_changed"]) {
      k.event.addListener(map, type, scheduleSearch);
    }

    // 현재 위치로 이동 (권한이 없거나 실패하면 기본 위치 그대로)
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          map.setCenter(new k.LatLng(pos.coords.latitude, pos.coords.longitude));
          setLocated("ok");
          scheduleSearch();
        },
        () => setLocated("denied"),
        { timeout: 5000, maximumAge: 60_000 },
      );
    }

    idleTimer.current = window.setTimeout(searchNearby, 0);

    return () => {
      if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
      requestCounter.current++;
    };
  }, []);

  // 2) 핀 동기화
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const k = window.kakao.maps;

    for (const marker of markersRef.current.values()) marker.setMap(null);
    markersRef.current.clear();
    itemsRef.current.clear();
    infoRef.current?.close();
    infoRef.current = null;

    const bounds = new k.LatLngBounds();
    for (const item of items) {
      const position = new k.LatLng(Number(item.y), Number(item.x));
      const marker = new k.Marker({ position, map, title: item.place_name });
      k.event.addListener(marker, "click", () => onSelectRef.current(item));
      markersRef.current.set(item.id, marker);
      itemsRef.current.set(item.id, item);
      bounds.extend(position);
    }
    // 검색 결과는 전부 보이도록 범위를 맞춘다 (주변 검색은 지도를 움직인 결과라 그대로 둔다)
    if (keywordMode && items.length > 0) {
      map.setBounds(bounds);
      if (items.length === 1) map.setLevel(4);
    }
  }, [items, keywordMode]);

  // 3) 고른 가게로 이동 + 이름 말풍선
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    infoRef.current?.close();
    infoRef.current = null;
    if (!selectedId) return;
    const marker = markersRef.current.get(selectedId);
    const item = itemsRef.current.get(selectedId);
    if (!marker || !item) return;
    const k = window.kakao.maps;
    const info = new k.InfoWindow({
      content: `<div style="padding:6px 10px;font-size:13px;white-space:nowrap;color:#111">${escapeHtml(item.place_name)}</div>`,
    });
    info.open(map, marker);
    infoRef.current = info;
    map.panTo(marker.getPosition());
  }, [selectedId]);

  return (
    <div className="space-y-1.5">
      <div ref={mapEl} className="h-64 w-full overflow-hidden rounded-card border border-line bg-surface-muted sm:h-80" />
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="text-xs text-ink-faint">
          {keywordMode
            ? "검색한 곳이 핀으로 보여요. 핀을 누르면 아래에 고른 가게가 나와요."
            : loadingNearby
              ? "주변 음식점을 찾는 중..."
              : nearby.length === 0
                ? "이 범위에는 음식점이 없어요. 지도를 옮기거나 확대해 보세요."
                : `보이는 범위의 음식점 ${nearby.length}곳${nearby.length >= 45 ? " (더 있어요. 확대하면 더 정확해요)" : ""}. 핀을 눌러 고르세요.`}
          {located === "denied" && !keywordMode && " 위치 권한이 없어 서울시청 근처부터 보여 줘요."}
        </p>
        {!keywordMode && (
          <button
            type="button"
            onClick={() => searchNearbyRef.current()}
            disabled={loadingNearby}
            className="text-xs text-brand hover:underline disabled:opacity-50"
          >
            이 범위에서 다시 찾기
          </button>
        )}
      </div>
    </div>
  );
}
