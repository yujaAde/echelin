import { Suspense } from "react";
import Link from "next/link";
import { NotifyCard } from "@/components/NotifyCard";
import { btnSmall, listBox, pageTitle, sectionTitle } from "@/components/ui";
import { requireApproved } from "@/lib/auth";
import { addMonths, formatDateKo, formatMonth, isMonthString, monthOf, todayKST } from "@/lib/calendar";
import { isNaverConfigured } from "@/lib/naver";
import { formatDateTime } from "@/lib/posts";
import { createClient } from "@/lib/supabase/server";
import {
  defaultVoteMonth,
  leaderLabel,
  loadVoteSummary,
  PHASE_LABEL,
  SLOT_LABEL,
  SLOTS,
  type VoteSummary,
} from "@/lib/votes";
import { NominateForm } from "./NominateForm";
import { PlaceVoteForm } from "./PlaceVoteForm";
import { RoundAdmin, type PushSubscribers } from "./RoundAdmin";
import { ShareButton } from "./ShareButton";
import { VoteForm } from "./VoteForm";

export const metadata = { title: "투표 하기 | E슐랭" };

export default function VotesPage(props: PageProps<"/votes">) {
  return (
    <Suspense fallback={<p className="text-sm text-ink-soft">불러오는 중...</p>}>
      <VotesBody searchParams={props.searchParams} />
    </Suspense>
  );
}

async function VotesBody({
  searchParams,
}: {
  searchParams: PageProps<"/votes">["searchParams"];
}) {
  const { user, profile } = await requireApproved();
  const { month: rawMonth } = await searchParams;

  const today = todayKST();
  const currentMonth = monthOf(today);
  const supabase = await createClient();
  // 기본은 진행 중인 달: 이번 달 모임이 아직 안 지났으면 이번 달, 아니면 다음 달
  const month = isMonthString(rawMonth) ? rawMonth : await defaultVoteMonth(supabase, currentMonth, today);

  const summary = await loadVoteSummary(supabase, month, user.id, currentMonth);
  if ("error" in summary) {
    return <p className="text-sm text-danger">데이터를 불러오지 못했습니다. ({summary.error})</p>;
  }
  const s = summary.data;
  const { phase } = s.round;
  const isAdmin = profile.role === "admin";

  // 운영진 알림 발송 안내용: 누가 알림을 켰고 누가 아직 안 켰는지 (VAPID 키가 없으면 null = 발송 불가)
  let pushSubscribers: PushSubscribers | null = null;
  if (isAdmin && process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) {
    const { data } = await supabase.from("push_subscriptions").select("user_id");
    const subscribed = new Set((data ?? []).map((d) => d.user_id));
    pushSubscribers = {
      on: s.members.filter((m) => subscribed.has(m.id)).map((m) => m.nickname),
      off: s.members.filter((m) => !subscribed.has(m.id)).map((m) => m.nickname),
    };
  }

  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm text-ink-soft">모임 투표</p>
            <h1 className={pageTitle}>{formatMonth(month)}</h1>
          </div>
          <div className="flex gap-1.5">
            <Link href={`/votes?month=${addMonths(month, -1)}`} className={btnSmall}>
              이전 달
            </Link>
            <Link href={`/votes?month=${addMonths(month, 1)}`} className={btnSmall}>
              다음 달
            </Link>
          </div>
        </div>
        <PhaseStrip s={s} />
        {phase !== "ended" && <ShareButton month={month} monthLabel={formatMonth(month)} phase={phase} />}
        {phase !== "ended" && phase !== "closed" && <NotifyCard compact />}
        {isAdmin && phase !== "ended" && (
          <RoundAdmin month={month} monthLabel={formatMonth(month)} round={s.round} pushSubscribers={pushSubscribers} />
        )}
      </header>

      {phase === "date" ? (
        <>
          <DateVoteSection s={s} />
          <DateTallySection s={s} open />
        </>
      ) : (
        <>
          <PlaceSection s={s} currentUserId={user.id} isAdmin={isAdmin} />
          <DateResultSection s={s} />
        </>
      )}
    </div>
  );
}

// 지금 어느 단계인지, 다음 단계는 언제인지
function PhaseStrip({ s }: { s: VoteSummary }) {
  const { round, leaders, places, placeTopCount } = s;
  const meetingDay = leaders.length > 0 ? leaders.map(leaderLabel).join(", ") : null;
  const topPlaces = placeTopCount > 0 ? places.filter((p) => p.voters.length === placeTopCount) : [];
  const steps: { key: typeof round.phase; label: string }[] = [
    { key: "date", label: "날짜 투표" },
    { key: "nominate", label: "맛집 추천" },
    { key: "place", label: "맛집 투표" },
  ];
  const order = ["date", "nominate", "place", "closed", "ended"];
  const idx = order.indexOf(round.phase);

  let note: string;
  if (round.phase === "date") {
    note = `마감 ${formatDateTime(round.dateDeadline)}. 모두 답하면 그 전에 마감돼요.`;
  } else if (round.phase === "nominate") {
    note = `${meetingDay ? `${meetingDay} 모임. ` : ""}맛집 투표 시작 ${formatDateTime(round.placeOpensAt)}`;
  } else if (round.phase === "place") {
    note = `${meetingDay ? `${meetingDay} 모임. ` : ""}${
      round.placeDeadline ? `마감 ${formatDateTime(round.placeDeadline)}. ` : ""
    }추천은 계속 받아요. 추천하면 바로 후보에 들어갑니다.`;
  } else if (round.phase === "closed") {
    const result =
      topPlaces.length === 0
        ? "아무도 맛집을 고르지 않았어요."
        : topPlaces.length === 1
          ? `${topPlaces[0].name}에서 만나요.`
          : `${topPlaces.map((p) => p.name).join(", ")} 동률이에요.`;
    note = `${meetingDay ? `${meetingDay} 모임. ` : ""}맛집 투표가 마감됐어요. ${result}`;
  } else {
    note = "지난 모임이라 결과만 볼 수 있어요.";
  }

  return (
    <div className="space-y-2">
      <ol className="flex flex-wrap items-center gap-1 text-xs">
        {steps.map((st, i) => {
          const done = i < idx;
          const active = st.key === round.phase;
          return (
            <li key={st.key} className="flex items-center gap-1">
              <span
                className={`rounded-md px-2 py-1 font-medium ${
                  active
                    ? "bg-accent text-on-accent"
                    : done
                      ? "bg-surface-muted text-ink-soft line-through"
                      : "bg-surface-muted text-ink-faint"
                }`}
              >
                {st.label}
              </span>
              {i < steps.length - 1 && <span className="text-ink-faint">›</span>}
            </li>
          );
        })}
        {(round.phase === "closed" || round.phase === "ended") && (
          <li className="rounded-md bg-surface-muted px-2 py-1 font-medium text-ink-soft">
            {PHASE_LABEL[round.phase]}
          </li>
        )}
      </ol>
      <p className="text-sm text-ink-soft">{note}</p>
    </div>
  );
}

function DateVoteSection({ s }: { s: VoteSummary }) {
  return (
    <section className="space-y-4">
      <h2 className={sectionTitle}>참석 가능일</h2>
      <p className="text-sm text-ink-soft">
        갈 수 있는 날의 점심, 저녁을 모두 고르세요. 둘 다 되면 둘 다 켜 주세요. 토요일, 일요일, 공휴일만
        후보에 오릅니다.
      </p>
      <VoteForm
        month={s.month}
        candidates={s.candidates}
        initialSelected={s.mySelected}
        initialAbsent={s.myAbsent}
        closed={false}
      />
    </section>
  );
}

// 날짜 투표 결과. 맛집 추천 아래에 접어 두고, 모임 날짜 자체는 위쪽 단계 안내문에 보여 준다.
function DateResultSection({ s }: { s: VoteSummary }) {
  const { leaders, topCount, participantCount, members, round } = s;
  return (
    <details className="rounded-card border border-line bg-surface px-4 py-3">
      <summary className="cursor-pointer text-sm text-ink-soft hover:text-ink">
        <span className="font-semibold text-ink">날짜 투표 결과</span>{" "}
        {leaders.length === 0
          ? "아무도 날짜를 고르지 않았어요"
          : `${leaders.map(leaderLabel).join(", ")} ${topCount}명 가능${leaders.length > 1 ? " (동률)" : ""}`}
        <span className="text-ink-faint">
          {" "}
          · {participantCount}/{members.length}명 답함
          {round.dateClosedAt && <>, 마감 {formatDateTime(round.dateClosedAt)}</>}
        </span>
      </summary>
      <div className="pt-3">
        <DateTallySection s={s} />
      </div>
    </details>
  );
}

function DateTallySection({ s, open }: { s: VoteSummary; open?: boolean }) {
  const { tally, hasSlots, topCount, members, participantCount, absentees, notVoted } = s;
  return (
    <section className="space-y-4">
      {open && (
        <div className="flex items-baseline justify-between gap-3">
          <h2 className={sectionTitle}>집계</h2>
          <span className="text-sm text-ink-soft">
            {participantCount}명 답함 / 승인 회원 {members.length}명
          </span>
        </div>
      )}
      {tally.length === 0 ? (
        <p className="text-sm text-ink-soft">이 달에는 후보일이 없습니다.</p>
      ) : (
        <ol className={listBox}>
          {tally.map((t) => {
            // 시간대 표가 있는 달은 점심/저녁 줄을 따로, 없는 달(옛 투표)은 한 줄로
            const lines: { label: string | null; voters: string[] }[] = hasSlots
              ? [
                  ...SLOTS.map((slot) => ({ label: SLOT_LABEL[slot], voters: t[slot] })),
                  ...(t.untimed.length > 0 ? [{ label: "시간 미정", voters: t.untimed }] : []),
                ]
              : [{ label: null, voters: t.voters }];
            const best = Math.max(...lines.map((l) => l.voters.length));
            const ratio = members.length > 0 ? best / members.length : 0;
            const rowTop = topCount > 0 && best === topCount;
            return (
              <li key={t.date} className="relative overflow-hidden px-4 py-3 text-sm">
                {/* 참석 비율만큼 뒤에 깔리는 띠 */}
                <span
                  aria-hidden
                  className={`absolute inset-y-0 left-0 ${rowTop ? "bg-accent-soft" : "bg-surface-muted"}`}
                  style={{ width: `${Math.round(ratio * 100)}%` }}
                />
                <div className="relative flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-4">
                  <div className="flex w-44 shrink-0 items-center gap-2">
                    <span className="font-semibold text-ink">{formatDateKo(t.date)}</span>
                    {t.holidayName && <span className="text-xs text-danger">{t.holidayName}</span>}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    {lines.map((line) => {
                      const isTop = topCount > 0 && line.voters.length === topCount;
                      return (
                        <div key={line.label ?? "all"} className="flex min-w-0 items-start gap-2">
                          {line.label && (
                            <span className="w-14 shrink-0 pt-0.5 text-xs font-medium text-ink-soft">{line.label}</span>
                          )}
                          <span
                            className={`inline-block min-w-9 shrink-0 rounded-md px-2 py-0.5 text-center text-xs font-bold ${
                              isTop ? "bg-accent text-on-accent" : "bg-surface-muted text-ink"
                            }`}
                          >
                            {line.voters.length}명
                          </span>
                          {/* 이름은 줄여 쓰지 않고 줄바꿈해서 전부 보여 준다 */}
                          <span className="min-w-0 break-keep leading-relaxed text-ink-soft">
                            {line.voters.length > 0 ? line.voters.join(", ") : "아직 없음"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {absentees.length > 0 && (
        <p className="text-sm text-ink-soft">
          <span className="font-semibold text-danger">불참</span> {absentees.map((m) => m.nickname).join(", ")}
        </p>
      )}
      {notVoted.length > 0 && (
        <p className="text-sm text-ink-soft">
          <span className="font-semibold text-ink">아직 답하지 않음</span> {notVoted.map((m) => m.nickname).join(", ")}
        </p>
      )}
    </section>
  );
}

function PlaceSection({
  s,
  currentUserId,
  isAdmin,
}: {
  s: VoteSummary;
  currentUserId: string;
  isAdmin: boolean;
}) {
  const {
    round,
    places,
    placeTopCount,
    placeParticipantCount,
    placeEligible,
    placeNotVoted,
    myPlaceVotes,
    nominatable,
    savedKakaoIds,
    nominatedKakaoIds,
    month,
  } = s;
  const voting = round.phase === "place";
  const locked = round.phase === "ended" || round.phase === "closed";

  const candidateList = (
    <PlaceVoteForm
      month={month}
      places={places}
      topCount={placeTopCount}
      initialSelected={myPlaceVotes}
      currentUserId={currentUserId}
      isAdmin={isAdmin}
      voting={voting}
      locked={locked}
      showVotes={round.phase !== "nominate"}
    />
  );
  const nominate = !locked && (
    <NominateForm
      month={month}
      options={nominatable}
      savedKakaoIds={savedKakaoIds}
      nominatedKakaoIds={nominatedKakaoIds}
      naverEnabled={isNaverConfigured()}
    />
  );

  if (locked) {
    return (
      <section className="space-y-4">
        <h2 className={sectionTitle}>맛집 투표 결과</h2>
        {candidateList}
      </section>
    );
  }

  if (!voting) {
    // 추천 기간: 추천 폼이 주인공. 후보 목록은 그 아래 (없으면 생략)
    return (
      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className={sectionTitle}>맛집 추천</h2>
          <p className="text-sm text-ink-soft">이번 달 가고 싶은 곳을 후보로 올려 주세요.</p>
        </div>
        {nominate}
        {places.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-ink">올라온 후보 {places.length}곳</h3>
            {candidateList}
          </div>
        )}
      </section>
    );
  }

  // 투표 기간: 투표가 주인공. 추천 폼은 그 아래
  return (
    <section className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className={sectionTitle}>어디 갈까요</h2>
        <span className="text-sm text-ink-soft">
          {placeParticipantCount}명 투표 / 참석 가능 {placeEligible.length}명
        </span>
      </div>
      <p className="text-sm text-ink-soft">
        가고 싶은 곳을 3곳까지 고르세요. 참석 가능은 불참이 아니고 정해진 날짜에 올 수 있다고 답한 회원이에요.
      </p>
      {candidateList}
      {placeNotVoted.length > 0 && (
        <p className="text-sm text-ink-soft">
          <span className="font-semibold text-ink">아직 고르지 않음</span> {placeNotVoted.map((m) => m.nickname).join(", ")}
        </p>
      )}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-ink">후보 더 올리기</h3>
        {nominate}
      </div>
    </section>
  );
}
