// 가게를 카카오맵/네이버 지도 앱에서 열어 보는 작은 링크. 별점·리뷰·영업시간은 API 로 못 받으니
// 앱으로 넘겨 준다. 폰에서는 해당 앱이 열리고, PC 에서는 웹 지도가 새 탭으로 뜬다.

export function kakaoMapUrl(name: string, kakaoPlaceId: string | null): string {
  // 카카오로 찾은 가게는 장소 ID 가 있어 상세 페이지로 바로 간다
  if (kakaoPlaceId) return `https://place.map.kakao.com/${encodeURIComponent(kakaoPlaceId)}`;
  return `https://map.kakao.com/?q=${encodeURIComponent(name)}`;
}

export function naverMapUrl(name: string, address: string | null): string {
  // 네이버는 장소 ID 가 없어 검색으로 간다. 흔한 이름이면 구 이름을 붙여 좁힌다 ("성동구 소문난성수감자탕")
  const gu = address?.split(/\s+/).find((t) => /(구|군|시)$/.test(t) && t.length <= 5 && !/특별시|광역시$/.test(t));
  const query = gu ? `${gu} ${name}` : name;
  return `https://map.naver.com/p/search/${encodeURIComponent(query)}`;
}

export function MapLinks({
  name,
  address,
  kakaoPlaceId,
  className = "",
}: {
  name: string;
  address: string | null;
  kakaoPlaceId: string | null;
  className?: string;
}) {
  const link = "text-xs text-brand hover:underline";
  return (
    <span className={`inline-flex flex-wrap gap-x-3 ${className}`}>
      <a href={kakaoMapUrl(name, kakaoPlaceId)} target="_blank" rel="noopener noreferrer" className={link}>
        카카오맵
      </a>
      <a href={naverMapUrl(name, address)} target="_blank" rel="noopener noreferrer" className={link}>
        네이버 지도
      </a>
    </span>
  );
}
