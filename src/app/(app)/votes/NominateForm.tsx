"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { FormMessage } from "@/components/FormMessage";
import { btnPrimary, btnSmall, btnSmallPrimary, inputClass, listBox } from "@/components/ui";
import { loadKakaoMaps } from "@/lib/kakao";
import type { NaverPlace } from "@/lib/naver";
import {
  nominateManualPlace,
  nominateNewPlace,
  nominatePlace,
  searchNaverPlaces,
  type VoteFormState,
} from "./actions";
import { PlaceMap } from "./PlaceMap";

type Mode = "saved" | "search";
type SearchItem = kakao.maps.services.PlacesSearchResultItem;

// 이번 달 후보를 올리는 폼. 저장한 맛집에서 고르거나, 새 맛집을 찾아 저장과 동시에 올린다.
export function NominateForm({
  month,
  options,
  savedKakaoIds,
  nominatedKakaoIds,
  naverEnabled,
}: {
  month: string;
  options: { id: string; name: string }[];
  savedKakaoIds: string[];
  nominatedKakaoIds: string[];
  naverEnabled: boolean; // 네이버 검색 키가 서버에 있는가
}) {
  // 저장한 맛집이 하나도 없으면 처음부터 찾기 모드로 연다
  const [mode, setMode] = useState<Mode>(options.length === 0 ? "search" : "saved");

  return (
    <div className="space-y-3 rounded-card border border-line bg-surface p-4">
      <div role="tablist" aria-label="추천 방법" className="flex gap-1 rounded-lg bg-surface-muted p-1 text-sm">
        <ModeTab active={mode === "saved"} onClick={() => setMode("saved")}>
          저장한 맛집
        </ModeTab>
        <ModeTab active={mode === "search"} onClick={() => setMode("search")}>
          새 맛집 찾기
        </ModeTab>
      </div>
      {mode === "saved" ? (
        <SavedPicker month={month} options={options} onEmpty={() => setMode("search")} />
      ) : (
        <PlaceSearch
          month={month}
          savedKakaoIds={savedKakaoIds}
          nominatedKakaoIds={nominatedKakaoIds}
          naverEnabled={naverEnabled}
        />
      )}
    </div>
  );
}

function ModeTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`flex-1 rounded-md px-3 py-1.5 font-medium ${
        active ? "bg-surface text-ink shadow-sm" : "text-ink-soft hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function SavedPicker({
  month,
  options,
  onEmpty,
}: {
  month: string;
  options: { id: string; name: string }[];
  onEmpty: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<VoteFormState, FormData>(
    async (prev, formData) => {
      const result = await nominatePlace(prev, formData);
      if (result.success) router.refresh(); // 후보 목록을 바로 갱신
      return result;
    },
    {},
  );

  if (options.length === 0) {
    return (
      <div className="space-y-2 text-sm text-ink-soft">
        <p>올릴 수 있는 저장한 맛집이 없어요. 새 맛집을 찾아서 올려 보세요.</p>
        <button type="button" onClick={onEmpty} className={btnSmallPrimary}>
          새 맛집 찾기
        </button>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="month" value={month} />
      <FormMessage error={state.error} success={state.success} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          name="restaurant_id"
          required
          defaultValue=""
          aria-label="추천할 맛집"
          disabled={pending}
          className={inputClass}
        >
          <option value="" disabled>
            저장한 맛집에서 고르기
          </option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <button type="submit" disabled={pending} className={`${btnPrimary} shrink-0`}>
          {pending ? "올리는 중..." : "후보로 올리기"}
        </button>
      </div>
      <p className="text-xs text-ink-faint">
        목록은{" "}
        <Link href="/restaurants" className="text-brand hover:underline">
          맛집 지도
        </Link>
        의 저장한 맛집이에요. 없는 곳은 &ldquo;새 맛집 찾기&rdquo;에서 바로 올릴 수 있어요.
      </p>
    </form>
  );
}

// 카카오 장소 검색 또는 지도에서 고르기 → 바로 저장 + 후보 등록
function PlaceSearch({
  month,
  savedKakaoIds,
  nominatedKakaoIds,
  naverEnabled,
}: {
  month: string;
  savedKakaoIds: string[];
  nominatedKakaoIds: string[];
  naverEnabled: boolean;
}) {
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string>();
  const [mapOpen, setMapOpen] = useState(false);
  const [selected, setSelected] = useState<SearchItem | null>(null);
  // 방금 올린 곳은 서버 갱신 전에도 "후보에 있음"으로 보여 준다
  const [justNominated, setJustNominated] = useState<Set<string>>(new Set());
  // 네이버 검색 (null = 아직 안 찾음)
  const [naverResults, setNaverResults] = useState<NaverPlace[] | null>(null);
  const [naverSearching, setNaverSearching] = useState(false);
  const [naverMessage, setNaverMessage] = useState<string>();

  const router = useRouter();
  const [state, formAction, pending] = useActionState<VoteFormState, FormData>(
    async (prev, formData) => {
      const result = await nominateNewPlace(prev, formData);
      const id = formData.get("kakao_place_id");
      if (result.success && typeof id === "string") {
        setJustNominated((s) => new Set(s).add(id));
        router.refresh(); // 후보 목록을 바로 갱신
      }
      return result;
    },
    {},
  );

  useEffect(() => {
    let cancelled = false;
    loadKakaoMaps()
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "검색을 준비하지 못했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const saved = new Set(savedKakaoIds);
  const nominated = new Set([...nominatedKakaoIds, ...justNominated]);

  function search(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const keyword = query.trim();
    if (!keyword || !ready) return;
    setSearching(true);
    setSearchMessage(undefined);
    setSelected(null);
    setNaverResults(null);
    setNaverMessage(undefined);
    const places = new window.kakao.maps.services.Places();
    places.keywordSearch(
      keyword,
      (data, status) => {
        setSearching(false);
        if (status === window.kakao.maps.services.Status.OK) {
          setResults(data);
        } else {
          setResults([]);
          setSearchMessage(
            status === window.kakao.maps.services.Status.ZERO_RESULT
              ? "찾은 곳이 없습니다. 가게 이름이나 동네를 바꿔 보세요."
              : "검색하다 문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.",
          );
        }
      },
      { size: 10 },
    );
  }

  function clearResults() {
    setResults([]);
    setQuery("");
    setSearchMessage(undefined);
    setSelected(null);
    setNaverResults(null);
    setNaverMessage(undefined);
  }

  // 카카오에 없을 때 네이버 지역 검색으로 한 번 더 찾는다 (서버 액션, 최대 5개)
  async function searchNaver() {
    const keyword = query.trim();
    if (!keyword) return;
    setNaverSearching(true);
    setNaverMessage(undefined);
    const result = await searchNaverPlaces(keyword);
    setNaverSearching(false);
    if ("error" in result) {
      setNaverResults(null);
      setNaverMessage(result.error);
      return;
    }
    setNaverResults(result.items);
    if (result.items.length === 0) setNaverMessage("네이버에서도 찾은 곳이 없어요. 아래에 이름만 적어서 올릴 수 있어요.");
  }

  // 결과 한 줄 오른쪽에 붙는 상태/버튼
  function nominateControl(item: SearchItem, address: string) {
    if (nominated.has(item.id)) {
      return <span className="shrink-0 pt-1 text-xs text-ink-faint">후보에 있음</span>;
    }
    return (
      <form action={formAction} className="shrink-0">
        <input type="hidden" name="month" value={month} />
        <input type="hidden" name="name" value={item.place_name} />
        <input type="hidden" name="address" value={address} />
        <input type="hidden" name="lat" value={item.y} />
        <input type="hidden" name="lng" value={item.x} />
        <input type="hidden" name="kakao_place_id" value={item.id} />
        <button type="submit" disabled={pending} className={btnSmallPrimary}>
          {pending ? "올리는 중..." : "후보로 올리기"}
        </button>
      </form>
    );
  }

  const selectedAddress = selected ? selected.road_address_name || selected.address_name : "";

  return (
    <div className="space-y-3">
      <form onSubmit={search} className="flex gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="가게 이름, 또는 동네와 메뉴 (예: 성수동 파스타)"
          aria-label="검색어"
          disabled={!ready}
          className={inputClass}
        />
        <button type="submit" disabled={!ready || searching} className={`${btnPrimary} shrink-0`}>
          {searching ? "찾는 중..." : "검색"}
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setMapOpen((v) => !v)}
          disabled={!ready}
          aria-expanded={mapOpen}
          className={btnSmall}
        >
          {mapOpen ? "지도 닫기" : "지도에서 고르기"}
        </button>
        {results.length > 0 && (
          <button type="button" onClick={clearResults} className="text-xs text-ink-soft hover:text-ink">
            검색 결과 지우기
          </button>
        )}
      </div>
      {mapOpen && ready && (
        <PlaceMap keywordItems={results} selectedId={selected?.id ?? null} onSelect={setSelected} />
      )}
      <FormMessage error={loadError ?? state.error} success={state.success} />
      {searchMessage && <p className="text-sm text-ink-soft">{searchMessage}</p>}

      {/* 지도에서 고른 가게 */}
      {selected && (
        <div className="flex items-start justify-between gap-3 rounded-card border border-accent bg-accent-soft px-4 py-3 text-sm">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-ink-soft">고른 가게</p>
            <p className="font-semibold text-ink">{selected.place_name}</p>
            <p className="flex flex-wrap gap-x-2 text-xs text-ink-faint">
              <span>{selectedAddress}</span>
              {selected.category_name && <span>{selected.category_name.split(" > ").pop()}</span>}
              {saved.has(selected.id) && !nominated.has(selected.id) && (
                <span className="text-ink-soft">저장한 맛집</span>
              )}
            </p>
          </div>
          {nominateControl(selected, selectedAddress)}
        </div>
      )}

      {results.length > 0 && (
        <ul className={listBox}>
          {results.map((item) => {
            const address = item.road_address_name || item.address_name;
            const isSelected = selected?.id === item.id;
            return (
              <li
                key={item.id}
                className={`flex items-start justify-between gap-3 px-4 py-3 text-sm ${isSelected ? "bg-accent-soft" : ""}`}
              >
                <button
                  type="button"
                  onClick={() => setSelected(item)}
                  className="min-w-0 flex-1 text-left"
                  title={mapOpen ? "지도에서 보기" : undefined}
                >
                  <p className="font-semibold text-ink">{item.place_name}</p>
                  <p className="flex flex-wrap gap-x-2 text-xs text-ink-faint">
                    <span>{address}</span>
                    {item.category_name && <span>{item.category_name.split(" > ").pop()}</span>}
                    {saved.has(item.id) && !nominated.has(item.id) && (
                      <span className="text-ink-soft">저장한 맛집</span>
                    )}
                  </p>
                </button>
                {nominateControl(item, address)}
              </li>
            );
          })}
        </ul>
      )}
      {/* 카카오 검색을 한 번이라도 했으면 네이버로도 찾아볼 수 있다 */}
      {naverEnabled && (results.length > 0 || searchMessage) && (
        <NaverSearch
          month={month}
          results={naverResults}
          searching={naverSearching}
          message={naverMessage}
          onSearch={searchNaver}
          highlight={!!searchMessage}
        />
      )}
      {/* key 로 검색어를 따라가게 한다: 검색이 빈손이면 그 이름이 미리 채워진다 */}
      <ManualEntry
        key={query}
        month={month}
        suggestedName={query}
        open={!!searchMessage && (!naverEnabled || naverResults !== null)}
      />
      <p className="text-xs text-ink-faint">
        여기서 올린 곳은 맛집 지도의 저장한 맛집에도 함께 저장돼요.
      </p>
    </div>
  );
}

// 네이버 지역 검색 결과. 고른 가게는 좌표와 함께 저장되어 지도에도 찍힌다 (카카오 ID 는 없음).
function NaverSearch({
  month,
  results,
  searching,
  message,
  onSearch,
  highlight,
}: {
  month: string;
  results: NaverPlace[] | null;
  searching: boolean;
  message?: string;
  onSearch: () => void;
  highlight: boolean; // 카카오가 빈손이면 버튼을 눈에 띄게
}) {
  const router = useRouter();
  const [justNominated, setJustNominated] = useState<Set<string>>(new Set());
  const [state, formAction, pending] = useActionState<VoteFormState, FormData>(
    async (prev, formData) => {
      const result = await nominateManualPlace(prev, formData);
      if (result.success) {
        setJustNominated((s) => new Set(s).add(`${formData.get("name")}|${formData.get("address")}`));
        router.refresh();
      }
      return result;
    },
    {},
  );

  return (
    <div className="space-y-2">
      {results === null && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSearch}
            disabled={searching}
            className={highlight ? btnSmallPrimary : btnSmall}
          >
            {searching ? "네이버에서 찾는 중..." : "네이버에서 찾기"}
          </button>
          <span className="text-xs text-ink-faint">카카오맵에 없는 가게는 네이버 지도에 있을 수 있어요.</span>
        </div>
      )}
      {message && <p className="text-sm text-ink-soft">{message}</p>}
      <FormMessage error={state.error} success={state.success} />
      {results && results.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-ink-faint">네이버에서 찾은 곳 (최대 5개). 흔한 이름이면 동네를 붙여 검색해 보세요.</p>
          <ul className={listBox}>
            {results.map((item) => {
              const key = `${item.name}|${item.address}`;
              return (
                <li key={key} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{item.name}</p>
                    <p className="flex flex-wrap gap-x-2 text-xs text-ink-faint">
                      <span>{item.address}</span>
                      {item.category && <span>{item.category}</span>}
                    </p>
                  </div>
                  {justNominated.has(key) ? (
                    <span className="shrink-0 pt-1 text-xs text-ink-faint">후보에 있음</span>
                  ) : (
                    <form action={formAction} className="shrink-0">
                      <input type="hidden" name="month" value={month} />
                      <input type="hidden" name="name" value={item.name} />
                      <input type="hidden" name="address" value={item.address} />
                      <input type="hidden" name="lat" value={item.lat} />
                      <input type="hidden" name="lng" value={item.lng} />
                      <button type="submit" disabled={pending} className={btnSmallPrimary}>
                        {pending ? "올리는 중..." : "후보로 올리기"}
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

// 카카오맵에 없는 가게: 이름만 적어서 올린다. 검색이 빈손이면 자동으로 펼친다.
function ManualEntry({
  month,
  suggestedName,
  open,
}: {
  month: string;
  suggestedName: string;
  open: boolean;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<VoteFormState, FormData>(
    async (prev, formData) => {
      const result = await nominateManualPlace(prev, formData);
      if (result.success) router.refresh();
      return result;
    },
    {},
  );

  return (
    <details open={open} className="rounded-lg border border-dashed border-line px-3 py-2">
      <summary className="cursor-pointer text-sm text-ink-soft hover:text-ink">
        카카오맵에 없는 가게예요? 이름만 적어서 올리기
      </summary>
      <form action={formAction} className="mt-3 space-y-2">
        <input type="hidden" name="month" value={month} />
        <FormMessage error={state.error} success={state.success} />
        <input
          type="text"
          name="name"
          required
          maxLength={100}
          defaultValue={suggestedName}
          placeholder="가게 이름"
          aria-label="가게 이름"
          className={inputClass}
        />
        <input
          type="text"
          name="address"
          maxLength={200}
          placeholder="주소나 위치 설명 (선택, 예: 판교역 2번 출구 앞)"
          aria-label="주소"
          className={inputClass}
        />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} className={`${btnPrimary} shrink-0`}>
            {pending ? "올리는 중..." : "이 이름으로 올리기"}
          </button>
          <span className="text-xs text-ink-faint">지도에 핀은 안 찍히지만 추천과 투표는 똑같이 돼요.</span>
        </div>
      </form>
    </details>
  );
}
