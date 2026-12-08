import "server-only";

// 네이버 지역 검색 (NAVER API HUB). 카카오맵에 없는 가게를 찾을 때 보조로 쓴다.
//  - 키는 서버 전용. 브라우저에서 직접 부르면 키가 노출되고 CORS 도 막힌다.
//  - 한 번에 최대 5개까지만 준다 (API 제한).
//  - 장소 고유 ID 가 없어서 저장할 때는 이름으로만 중복을 거른다.

export type NaverPlace = {
  name: string;
  address: string; // 도로명 우선, 없으면 지번
  category: string; // "한식>감자탕" 의 마지막 조각
  lat: number;
  lng: number;
};

const ENDPOINT = "https://naverapihub.apigw.ntruss.com/search/v1/local";

export function isNaverConfigured(): boolean {
  return Boolean(process.env.NAVER_API_KEY_ID && process.env.NAVER_API_KEY);
}

// 제목에 섞여 오는 <b> 태그와 HTML 엔티티를 걷어낸다
function cleanTitle(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

type RawItem = {
  title?: string;
  category?: string;
  address?: string;
  roadAddress?: string;
  mapx?: string;
  mapy?: string;
};

export async function searchNaverLocal(query: string): Promise<NaverPlace[]> {
  const keyId = process.env.NAVER_API_KEY_ID;
  const key = process.env.NAVER_API_KEY;
  if (!keyId || !key) throw new Error("네이버 검색 키가 설정되지 않았습니다.");

  const url = `${ENDPOINT}?${new URLSearchParams({ query, display: "5" })}`;
  const res = await fetch(url, {
    headers: { "X-NCP-APIGW-API-KEY-ID": keyId, "X-NCP-APIGW-API-KEY": key },
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(res.status === 429 ? "검색 한도를 넘었어요. 잠시 뒤 다시 해 주세요." : `네이버 응답 오류 (${res.status})`);
  }
  const json = (await res.json()) as { items?: RawItem[] };

  const places: NaverPlace[] = [];
  for (const item of json.items ?? []) {
    const name = cleanTitle(item.title ?? "");
    // 좌표는 WGS84 에 1e7 을 곱한 정수로 온다
    const lng = Number(item.mapx) / 1e7;
    const lat = Number(item.mapy) / 1e7;
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    // 길 안내용 항목(입구, 방면 정보 등)은 가게가 아니라 뺀다
    if ((item.category ?? "").startsWith("도로시설")) continue;
    places.push({
      name,
      address: (item.roadAddress || item.address || "").trim(),
      category: (item.category ?? "").split(">").pop()?.trim() ?? "",
      lat,
      lng,
    });
  }
  return places;
}
