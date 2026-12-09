"use client";

import { useActionState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { FormMessage } from "@/components/FormMessage";
import { btnSmall, btnSmallPrimary, inputClass, labelClass } from "@/components/ui";
import { formatDateTime } from "@/lib/posts";
import { isoToKstInput, type RoundState } from "@/lib/votes";
import {
  closeDateVoteNow,
  closePlaceVoteNow,
  openPlaceVoteNow,
  reopenDateVote,
  reopenPlaceVote,
  sendVoteNotice,
  updateRoundSchedule,
  type VoteFormState,
} from "./actions";

// 투표 참여 대상 회원 중 알림을 켠 사람과 아직 안 켠 사람의 닉네임
export type PushSubscribers = { on: string[]; off: string[] };

// 운영진용 진행 조정. 접혀 있다가 열면 마감·재개·시작 버튼, 일정 입력, 알림 보내기가 나온다.
export function RoundAdmin({
  month,
  monthLabel,
  round,
  pushSubscribers,
}: {
  month: string;
  monthLabel: string;
  round: RoundState;
  pushSubscribers: PushSubscribers | null; // null 이면 푸시 키가 없어 보낼 수 없다
}) {
  const [state, formAction, pending] = useActionState<VoteFormState, FormData>(updateRoundSchedule, {});

  return (
    <details className="rounded-card border border-line bg-surface text-sm">
      <summary className="cursor-pointer px-4 py-3 font-medium text-ink">운영진 설정</summary>
      <div className="space-y-4 border-t border-line px-4 py-4">
        <div className="flex flex-wrap gap-2">
          {round.phase === "date" && (
            <ConfirmButton
              action={closeDateVoteNow}
              hidden={{ month }}
              message="날짜 투표를 지금 마감할까요? 더 이상 날짜를 고칠 수 없고 맛집 추천이 시작됩니다."
              pendingLabel="마감 중..."
              className={btnSmallPrimary}
            >
              날짜 투표 지금 마감
            </ConfirmButton>
          )}
          {(round.phase === "nominate" || round.phase === "place") && (
            <ConfirmButton
              action={reopenDateVote}
              hidden={{ month }}
              message="날짜 투표를 다시 열까요? 맛집 추천과 투표는 그대로 남고, 날짜 마감 뒤 다시 이어집니다."
              pendingLabel="여는 중..."
              className={btnSmall}
            >
              날짜 투표 다시 열기
            </ConfirmButton>
          )}
          {round.phase === "nominate" && (
            <ConfirmButton
              action={openPlaceVoteNow}
              hidden={{ month }}
              message="맛집 투표를 지금 시작할까요? 추천은 계속 받을 수 있습니다."
              pendingLabel="시작 중..."
              className={btnSmallPrimary}
            >
              맛집 투표 지금 시작
            </ConfirmButton>
          )}
          {round.phase === "place" && (
            <ConfirmButton
              action={closePlaceVoteNow}
              hidden={{ month }}
              message="맛집 투표를 지금 마감할까요? 더 이상 추천과 투표를 받지 않고 결과가 확정됩니다."
              pendingLabel="마감 중..."
              className={btnSmallPrimary}
            >
              맛집 투표 지금 마감
            </ConfirmButton>
          )}
          {round.phase === "closed" && (
            <ConfirmButton
              action={reopenPlaceVote}
              hidden={{ month }}
              message="맛집 투표를 다시 열까요? 기한이 지났다면 3일 뒤로 늘어납니다."
              pendingLabel="여는 중..."
              className={btnSmall}
            >
              맛집 투표 다시 열기
            </ConfirmButton>
          )}
        </div>

        <form action={formAction} className="space-y-3">
          <input type="hidden" name="month" value={month} />
          <FormMessage error={state.error} success={state.success} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="date_deadline" className={labelClass}>날짜 투표 마감</label>
              <input
                id="date_deadline"
                name="date_deadline"
                type="datetime-local"
                defaultValue={isoToKstInput(round.dateDeadline)}
                className={inputClass}
              />
              <p className="text-xs text-ink-faint">
                {round.hasCustomDeadline ? "직접 정한 값" : "기본값: 전달 말일 23:59"}. 모두 답하면 그 전에도 마감돼요.
              </p>
            </div>
            <div className="space-y-1">
              <label htmlFor="place_vote_opens_at" className={labelClass}>맛집 투표 시작</label>
              <input
                id="place_vote_opens_at"
                name="place_vote_opens_at"
                type="datetime-local"
                defaultValue={isoToKstInput(round.placeOpensAt)}
                className={inputClass}
              />
              <p className="text-xs text-ink-faint">
                {round.hasCustomOpensAt ? "직접 정한 값" : `기본값: 날짜 마감 ${round.nominationDays}일 뒤`}. 그 전까지는 추천만 받아요.
              </p>
            </div>
            <div className="space-y-1">
              <label htmlFor="place_deadline" className={labelClass}>맛집 투표 마감</label>
              <input
                id="place_deadline"
                name="place_deadline"
                type="datetime-local"
                defaultValue={round.placeDeadline ? isoToKstInput(round.placeDeadline) : ""}
                className={inputClass}
              />
              <p className="text-xs text-ink-faint">
                {round.hasCustomPlaceDeadline
                  ? "직접 정한 값"
                  : round.placeDeadline
                    ? "기본값: 모임 전날 23:59"
                    : "모임 날짜가 정해지면 기본값은 모임 전날 23:59"}
                . 비우면 기본값, 지나면 자동 마감돼요.
              </p>
            </div>
          </div>
          <button type="submit" disabled={pending} className={btnSmallPrimary}>
            {pending ? "저장 중..." : "일정 저장"}
          </button>
        </form>

        <NoticeForm month={month} monthLabel={monthLabel} round={round} pushSubscribers={pushSubscribers} />
      </div>
    </details>
  );
}

// 단계에 맞는 기본 문구. 운영진이 고쳐서 보낼 수 있다.
function presetNotice(monthLabel: string, round: RoundState): { title: string; body: string } {
  if (round.phase === "date") {
    return {
      title: `${monthLabel} 모임 날짜 투표 중이에요`,
      body: `갈 수 있는 날의 점심·저녁을 골라 주세요. 마감 ${formatDateTime(round.dateDeadline)}`,
    };
  }
  if (round.phase === "nominate") {
    return {
      title: `${monthLabel} 모임 맛집 추천 받는 중`,
      body: `가고 싶은 맛집을 후보로 올려 주세요. 맛집 투표 시작 ${formatDateTime(round.placeOpensAt)}`,
    };
  }
  if (round.phase === "closed") {
    return {
      title: `${monthLabel} 모임 장소가 정해졌어요`,
      body: "맛집 투표가 마감됐어요. 결과를 확인해 주세요.",
    };
  }
  return {
    title: `${monthLabel} 모임 맛집 투표 시작!`,
    body: `후보 중 가고 싶은 곳을 골라 주세요.${round.placeDeadline ? ` 마감 ${formatDateTime(round.placeDeadline)}` : ""}`,
  };
}

// 알림을 켠 회원의 폰으로 푸시를 보낸다. 날짜/맛집 투표 중에는 "아직 답하지 않은 회원에게만"도 고를 수 있다.
function NoticeForm({
  month,
  monthLabel,
  round,
  pushSubscribers,
}: {
  month: string;
  monthLabel: string;
  round: RoundState;
  pushSubscribers: PushSubscribers | null;
}) {
  const [state, formAction, pending] = useActionState<VoteFormState, FormData>(sendVoteNotice, {});
  const subscriberCount = pushSubscribers?.on.length ?? 0;
  const preset = presetNotice(monthLabel, round);
  const canFilter = round.phase === "date" || round.phase === "place";

  if (pushSubscribers === null) {
    return (
      <p className="text-xs text-ink-faint">
        알림 보내기: 웹 푸시 키(VAPID)가 설정되지 않아 보낼 수 없어요.
      </p>
    );
  }

  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!window.confirm("알림을 켠 회원의 폰으로 지금 보낼까요?")) e.preventDefault();
      }}
      className="space-y-3 border-t border-line pt-4"
    >
      <input type="hidden" name="month" value={month} />
      <span className="block font-medium text-ink">알림 보내기</span>
      {/* 누르면 켠 사람과 안 켠 사람 이름이 펼쳐진다 */}
      <details className="rounded-lg bg-surface-muted px-3 py-2 text-xs">
        <summary className="cursor-pointer text-ink-soft">
          알림을 켠 회원 {subscriberCount}명 / 참여 대상 {subscriberCount + pushSubscribers.off.length}명
        </summary>
        <div className="mt-2 space-y-1 text-ink-soft">
          <p className="break-keep">
            <span className="font-semibold text-ink">켬</span>{" "}
            {pushSubscribers.on.length > 0 ? pushSubscribers.on.join(", ") : "아직 없음"}
          </p>
          <p className="break-keep">
            <span className="font-semibold text-ink">안 켬</span>{" "}
            {pushSubscribers.off.length > 0 ? pushSubscribers.off.join(", ") : "없음"}
          </p>
        </div>
      </details>
      <FormMessage error={state.error} success={state.success} />
      <div className="space-y-1">
        <label htmlFor="notice_title" className={labelClass}>제목</label>
        <input
          id="notice_title"
          name="title"
          key={`t-${round.phase}`}
          defaultValue={preset.title}
          maxLength={60}
          required
          className={inputClass}
        />
      </div>
      <div className="space-y-1">
        <label htmlFor="notice_body" className={labelClass}>내용</label>
        <textarea
          id="notice_body"
          name="body"
          key={`b-${round.phase}`}
          defaultValue={preset.body}
          maxLength={200}
          rows={2}
          className={inputClass}
        />
      </div>
      {canFilter && (
        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
          <input type="checkbox" name="only_pending" value="1" className="size-4 accent-brand" />
          아직 답하지 않은 회원에게만
        </label>
      )}
      <button type="submit" disabled={pending || subscriberCount === 0} className={btnSmallPrimary}>
        {pending ? "보내는 중..." : "알림 보내기"}
      </button>
      {subscriberCount === 0 && (
        <p className="text-xs text-ink-faint">아직 알림을 켠 회원이 없어요. 회원이 홈이나 투표 페이지에서 &quot;알림 받기&quot;를 누르면 보낼 수 있어요.</p>
      )}
    </form>
  );
}
