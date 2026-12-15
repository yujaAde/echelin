"use client";

import { useState } from "react";
import { MAX_RATING } from "@/components/posts/Stars";

const LABELS = ["", "별로예요", "그저 그래요", "괜찮아요", "맛있어요", "최고예요"];

// 후기 작성·수정 폼의 별점 입력. 값은 hidden input "rating" 으로 보낸다 (0 = 없음).
export function StarPicker({ defaultValue }: { defaultValue: number | null }) {
  const [value, setValue] = useState(defaultValue ?? 0);
  const [hover, setHover] = useState(0);
  const shown = hover || value;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="rating" value={value} />
      <div className="flex" onMouseLeave={() => setHover(0)} role="radiogroup" aria-label="별점">
        {Array.from({ length: MAX_RATING }, (_, i) => {
          const n = i + 1;
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={value === n}
              aria-label={`${n}점`}
              onMouseEnter={() => setHover(n)}
              onFocus={() => setHover(n)}
              onBlur={() => setHover(0)}
              onClick={() => setValue(value === n ? 0 : n)}
              className={`px-0.5 text-3xl leading-none transition-colors ${n <= shown ? "text-accent" : "text-line hover:text-accent/60"}`}
            >
              ★
            </button>
          );
        })}
      </div>
      <span className="text-sm text-ink-soft">
        {shown > 0 ? `${shown}점 · ${LABELS[shown]}` : "별점 없음"}
      </span>
      {value > 0 && (
        <button type="button" onClick={() => setValue(0)} className="text-xs text-ink-faint hover:text-ink">
          지우기
        </button>
      )}
    </div>
  );
}
