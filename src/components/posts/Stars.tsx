// 별점 표시 (읽기 전용). 서버·클라이언트 어디서나 쓴다.
export const MAX_RATING = 5;

export function Stars({
  value,
  size = "sm",
  showNumber = false,
}: {
  value: number; // 1~5. 소수(평균)도 받는다
  size?: "sm" | "md";
  showNumber?: boolean;
}) {
  const rounded = Math.round(value);
  return (
    <span
      className={`inline-flex items-center gap-0.5 ${size === "md" ? "text-base" : "text-xs"}`}
      aria-label={`별점 ${value.toFixed(1)} / ${MAX_RATING}`}
      title={`별점 ${value.toFixed(1)} / ${MAX_RATING}`}
    >
      {Array.from({ length: MAX_RATING }, (_, i) => (
        <span key={i} aria-hidden className={i < rounded ? "text-accent" : "text-line"}>
          ★
        </span>
      ))}
      {showNumber && <span className="ml-1 font-medium text-ink-soft">{value.toFixed(1)}</span>}
    </span>
  );
}
