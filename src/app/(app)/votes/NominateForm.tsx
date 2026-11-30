"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { FormMessage } from "@/components/FormMessage";
import { btnPrimary, btnSmallPrimary, inputClass, listBox } from "@/components/ui";
import { loadKakaoMaps } from "@/lib/kakao";
import { nominateNewPlace, nominatePlace, type VoteFormState } from "./actions";

type Mode = "saved" | "search";
type SearchItem = kakao.maps.services.PlacesSearchResultItem;

// 이번 달 후보를 올리는 폼. 저장한 맛집에서 고르거나, 새 맛집을 찾아 저장과 동시에 올린다.
export function NominateForm({
  month,
  options,
  savedKakaoIds,
  nominatedKakaoIds,
}: {
  month: string;
  options: { id: string; name: string }[];
  savedKakaoIds: string[];
  nominatedKakaoIds: string[];
}) {
  // 저장한 맛집이 하나도 없으면 처음부터 찾기 모드로 연다
  const [mode, setMode] = useState<Mode>(options.length === 0 ? "search" : "saved");

  return (
    <div className="space-y-3 rounded-card border border-line bg-surface p-4">
      <div role="tablist" aria-label="추천 방법" className="flex gap-1 rounded-lg bg-surface-muted p-1 text-sm">
        <ModeTab active={mode === "saved"} onClick={() => setMode("saved")}>
          저장한 맛집에서 고르기
        </ModeTab>
        <ModeTab active={mode === "search"} onClick={() => setMode("search")}>
          새 맛집 찾기
        </ModeTab>
      </div>
      {mode === "saved" ? (
        <SavedPicker month={month} options={options} onEmpty={() => setMode("search")} />
      ) : (
        <PlaceSearch month={month} savedKakaoIds={savedKakaoIds} nominatedKakaoIds={nominatedKakaoIds} />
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
  const [state, formAction, pending] = useActionState<VoteFormState, FormData>(nominatePlace, {});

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

// 카카오 장소 검색 → 결과에서 바로 저장 + 후보 등록
function PlaceSearch({
  month,
  savedKakaoIds,
  nominatedKakaoIds,
}: {
  month: string;
  savedKakaoIds: string[];
  nominatedKakaoIds: string[];
}) {
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string>();
  // 방금 올린 곳은 서버 갱신 전에도 "후보에 있음"으로 보여 준다
  const [justNominated, setJustNominated] = useState<Set<string>>(new Set());

  const [state, formAction, pending] = useActionState<VoteFormState, FormData>(
    async (prev, formData) => {
      const result = await nominateNewPlace(prev, formData);
      const id = formData.get("kakao_place_id");
      if (result.success && typeof id === "string") {
        setJustNominated((s) => new Set(s).add(id));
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
      <FormMessage error={loadError ?? state.error} success={state.success} />
      {searchMessage && <p className="text-sm text-ink-soft">{searchMessage}</p>}
      {results.length > 0 && (
        <ul className={listBox}>
          {results.map((item) => {
            const address = item.road_address_name || item.address_name;
            const isNominated = nominated.has(item.id);
            const isSaved = saved.has(item.id);
            return (
              <li key={item.id} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink">{item.place_name}</p>
                  <p className="flex flex-wrap gap-x-2 text-xs text-ink-faint">
                    <span>{address}</span>
                    {item.category_name && <span>{item.category_name.split(" > ").pop()}</span>}
                    {isSaved && !isNominated && <span className="text-ink-soft">저장한 맛집</span>}
                  </p>
                </div>
                {isNominated ? (
                  <span className="shrink-0 pt-1 text-xs text-ink-faint">후보에 있음</span>
                ) : (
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
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-ink-faint">
        여기서 올린 곳은 맛집 지도의 저장한 맛집에도 함께 저장돼요.
      </p>
    </div>
  );
}
