"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { FormMessage } from "@/components/FormMessage";
import { btnPrimary } from "@/components/ui";
import type { CandidateDate } from "@/lib/calendar";
import { WEEKDAY_LABELS } from "@/lib/calendar";
import { SLOT_LABEL, SLOTS, voteKey, type Slot } from "@/lib/votes";
import { saveVotes, type VoteFormState } from "./actions";

// 날짜마다 점심/저녁을 따로 고른다. 둘 다 되면 둘 다 체크.
export function VoteForm({
  month,
  candidates,
  initialSelected,
  initialAbsent,
  closed,
}: {
  month: string;
  candidates: CandidateDate[];
  initialSelected: { date: string; slot: Slot | null }[];
  initialAbsent: boolean;
  closed: boolean;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<VoteFormState, FormData>(
    async (prev, formData) => {
      const result = await saveVotes(prev, formData);
      if (result.success) router.refresh(); // 집계와 단계 표시를 바로 갱신
      return result;
    },
    {},
  );
  const [absent, setAbsent] = useState(initialAbsent);
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(initialSelected.filter((v) => v.slot !== null).map((v) => voteKey(v.date, v.slot as Slot))),
  );
  const locked = closed || pending;

  if (candidates.length === 0) {
    return <p className="text-sm text-ink-soft">이 달에는 후보일(토/일/공휴일)이 없습니다.</p>;
  }

  function toggle(key: string, checked: boolean) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  // 날짜 카드를 누르면 둘 다 켜거나 둘 다 끈다
  function toggleDay(date: string) {
    const keys = SLOTS.map((slot) => voteKey(date, slot));
    const allOn = keys.every((k) => picked.has(k));
    setPicked((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (allOn) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  }

  const pickedDays = new Set([...picked].map((k) => k.split(":")[0])).size;

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="month" value={month} />
      <FormMessage error={state.error} success={state.success} />

      <fieldset disabled={locked || absent} className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
        <legend className="sr-only">참석 가능한 날짜와 시간대</legend>
        {candidates.map((c) => {
          const day = Number(c.date.slice(8, 10));
          const tone = c.holidayName || c.weekday === 0 ? "text-danger" : "text-brand";
          const anyOn = SLOTS.some((slot) => picked.has(voteKey(c.date, slot)));
          return (
            <div
              key={c.date}
              className={`flex flex-col gap-2 rounded-lg border px-3 py-2.5 text-sm ${
                anyOn ? "border-accent bg-accent-soft" : "border-line bg-surface"
              } ${locked || absent ? "opacity-50" : ""}`}
            >
              <button
                type="button"
                onClick={() => toggleDay(c.date)}
                disabled={locked || absent}
                className="flex flex-col items-start text-left disabled:cursor-default"
                title="누르면 점심·저녁 모두 켜거나 끕니다"
              >
                <span className="font-semibold text-ink">
                  {day}일 <span className={tone}>({WEEKDAY_LABELS[c.weekday]})</span>
                </span>
                {c.holidayName && <span className="text-xs text-danger">{c.holidayName}</span>}
              </button>
              <div className="flex gap-1.5">
                {SLOTS.map((slot) => {
                  const key = voteKey(c.date, slot);
                  const on = picked.has(key);
                  return (
                    <label
                      key={slot}
                      className={`flex flex-1 cursor-pointer items-center justify-center rounded-md border px-2 py-1.5 text-xs font-medium ${
                        on ? "border-accent bg-accent text-on-accent" : "border-line bg-surface text-ink-soft"
                      } ${locked || absent ? "cursor-default" : ""}`}
                    >
                      <input
                        type="checkbox"
                        name="votes"
                        value={key}
                        checked={on}
                        onChange={(e) => toggle(key, e.target.checked)}
                        className="sr-only"
                      />
                      {SLOT_LABEL[slot]}
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </fieldset>

      <label
        className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-3 text-sm ${
          absent ? "border-danger bg-danger-soft text-danger" : "border-line bg-surface text-ink"
        } ${locked ? "cursor-default opacity-50" : ""}`}
      >
        <input
          type="checkbox"
          name="absent"
          value="1"
          checked={absent}
          disabled={locked}
          onChange={(e) => setAbsent(e.target.checked)}
          className="size-4 accent-danger"
        />
        <span className="font-medium">이번 달은 참석이 어려워요</span>
      </label>

      {closed ? (
        <p className="text-sm text-ink-soft">지난 달 투표는 바꿀 수 없습니다.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} className={`${btnPrimary} w-full py-3 sm:w-auto sm:py-2.5`}>
            {pending ? "저장 중..." : absent ? "불참으로 저장" : "참석 가능일 저장"}
          </button>
          {!absent && (
            <span className="text-sm text-ink-soft">
              {pickedDays}일 {picked.size}개 시간대 선택
            </span>
          )}
        </div>
      )}
    </form>
  );
}
