import type { SupabaseClient } from "@supabase/supabase-js";
import { addMonths, candidateDates, formatDateKo, type CandidateDate } from "@/lib/calendar";
import type { Database, VoteRound, VoteSlot } from "@/types/database";

type Client = SupabaseClient<Database>;

export const MAX_PLACE_VOTES = 3;

// 시간대. 날짜마다 점심/저녁을 따로 고른다.
export type Slot = VoteSlot;
export const SLOTS: Slot[] = ["lunch", "dinner"];
export const SLOT_LABEL: Record<Slot, string> = { lunch: "점심", dinner: "저녁" };
export function isSlot(value: unknown): value is Slot {
  return value === "lunch" || value === "dinner";
}

// 투표 폼이 보내는 값: "YYYY-MM-DD:lunch"
export function voteKey(date: string, slot: Slot): string {
  return `${date}:${slot}`;
}
const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

// 한 달의 진행 단계
//  date     : 날짜 투표 중
//  nominate : 날짜 확정, 맛집 추천 받는 중 (투표는 아직)
//  place    : 맛집 투표 중 (추천도 계속 가능)
//  closed   : 맛집 투표 마감 (기한이 지났거나 운영진이 마감). 결과만 보여 준다
//  ended    : 지난 달. 결과만 보여 준다
export type Phase = "date" | "nominate" | "place" | "closed" | "ended";

export const PHASE_LABEL: Record<Phase, string> = {
  date: "날짜 투표 중",
  nominate: "맛집 추천 중",
  place: "맛집 투표 중",
  closed: "맛집 투표 마감",
  ended: "지난 모임",
};

export type RoundState = {
  phase: Phase;
  dateDeadline: string; // ISO. 날짜 투표 마감 예정 시각
  dateClosedAt: string | null; // ISO. 실제 마감된 시각 (전원 응답 또는 관리자)
  placeOpensAt: string; // ISO. 맛집 투표 시작 시각 (추천 마감)
  placeDeadline: string | null; // ISO. 맛집 투표 마감 예정 시각. null 이면 달이 끝날 때까지
  placeClosedAt: string | null; // ISO. 운영진이 수동 마감한 시각
  nominationDays: number;
  hasCustomDeadline: boolean;
  hasCustomOpensAt: boolean;
  hasCustomPlaceDeadline: boolean;
};

// 기본 마감: 모임 전달 말일 23:59:59 (한국 시간) = 모임 달 1일 0시 직전
export function defaultDateDeadline(month: string): Date {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1, 0, 0, 0) - KST_OFFSET_MS - 1000);
}

// 기본 맛집 투표 마감: 모임 날짜 전날 23:59:59 (한국 시간)
export function defaultPlaceDeadline(meetingDate: string): Date {
  const [y, m, d] = meetingDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - KST_OFFSET_MS - 1000);
}

// 날짜 투표의 최다 득표일. 시간대 표가 있으면 (날짜, 시간대) 묶음으로 세고, 동률이면 빠른 날.
// loadVoteSummary 의 leaders[0].date 와 같은 값이 나오도록 같은 규칙을 쓴다.
export function meetingDateOf(votes: { user_id: string; date: string; slot: VoteSlot | null }[]): string | null {
  const hasSlots = votes.some((v) => v.slot !== null);
  const voters = new Map<string, Set<string>>(); // "date|slot" → 회원 id
  for (const v of votes) {
    const key = hasSlots ? `${v.date}|${v.slot ?? ""}` : v.date;
    if (hasSlots && v.slot === null) continue; // 시간대 표가 있는 달의 옛 표는 순위에 안 들어간다
    const set = voters.get(key) ?? new Set<string>();
    set.add(v.user_id);
    voters.set(key, set);
  }
  let topDate: string | null = null;
  let top = 0;
  for (const [key, set] of voters) {
    const date = key.slice(0, 10);
    if (set.size > top || (set.size === top && topDate !== null && date < topDate)) {
      top = set.size;
      topDate = date;
    }
  }
  return topDate;
}

export async function loadMeetingDate(supabase: Client, month: string): Promise<string | null> {
  const { data } = await supabase.from("votes").select("user_id, date, slot").eq("month", month);
  return meetingDateOf(data ?? []);
}

export function computeRound(
  round: VoteRound | null,
  month: string,
  currentMonth: string,
  meetingDate: string | null = null, // 최다 득표일. 기본 맛집 투표 마감을 정하는 데 쓴다
  nowMs = Date.now(),
): RoundState {
  const dateDeadline = round?.date_deadline ? new Date(round.date_deadline) : defaultDateDeadline(month);
  const closedAt = round?.date_closed_at ? new Date(round.date_closed_at) : null;
  const nominationDays = round?.nomination_days ?? 3;
  const closeTime = closedAt ?? dateDeadline;
  const placeOpens = round?.place_vote_opens_at
    ? new Date(round.place_vote_opens_at)
    : new Date(closeTime.getTime() + nominationDays * DAY_MS);

  // 맛집 투표 마감: 직접 정한 값 > 모임 전날 23:59 (투표 시작보다 뒤일 때만) > 없음
  let placeDeadline: Date | null = null;
  if (round?.place_deadline) placeDeadline = new Date(round.place_deadline);
  else if (meetingDate) {
    const d = defaultPlaceDeadline(meetingDate);
    if (d.getTime() > placeOpens.getTime()) placeDeadline = d;
  }
  const placeClosedAt = round?.place_closed_at ? new Date(round.place_closed_at) : null;

  let phase: Phase;
  if (month < currentMonth) phase = "ended";
  else if (closedAt === null && nowMs < dateDeadline.getTime()) phase = "date";
  else if (nowMs < placeOpens.getTime()) phase = "nominate";
  else if (placeClosedAt !== null || (placeDeadline !== null && nowMs >= placeDeadline.getTime())) phase = "closed";
  else phase = "place";

  return {
    phase,
    dateDeadline: dateDeadline.toISOString(),
    dateClosedAt: closedAt?.toISOString() ?? null,
    placeOpensAt: placeOpens.toISOString(),
    placeDeadline: placeDeadline?.toISOString() ?? null,
    placeClosedAt: placeClosedAt?.toISOString() ?? null,
    nominationDays,
    hasCustomDeadline: !!round?.date_deadline,
    hasCustomOpensAt: !!round?.place_vote_opens_at,
    hasCustomPlaceDeadline: !!round?.place_deadline,
  };
}

export async function loadRound(supabase: Client, month: string): Promise<VoteRound | null> {
  const { data } = await supabase.from("vote_rounds").select("*").eq("month", month).maybeSingle();
  return data ?? null;
}

// 날짜 한 줄의 집계. voters 는 시간대와 무관하게 그 날 가능한 사람(중복 없음)
// 홈과 투표 페이지가 기본으로 보여 줄 달.
//  - 이번 달 날짜 투표가 아직 열려 있으면 이번 달
//  - 이번 달 모임 날짜(최다 득표일)가 아직 안 지났으면 이번 달 (맛집 추천·투표 진행 중)
//  - 그 외(모임이 끝났거나 아무도 안 고른 경우)는 다음 달
export async function defaultVoteMonth(supabase: Client, currentMonth: string, today: string): Promise<string> {
  const [roundRes, voteRes] = await Promise.all([
    supabase.from("vote_rounds").select("*").eq("month", currentMonth).maybeSingle(),
    supabase.from("votes").select("user_id, date, slot").eq("month", currentMonth),
  ]);
  const next = addMonths(currentMonth, 1);
  const topDate = meetingDateOf(voteRes.data ?? []);
  if (computeRound(roundRes.data ?? null, currentMonth, currentMonth, topDate).phase === "date") return currentMonth;
  return topDate !== null && topDate >= today ? currentMonth : next;
}

export type TallyRow = CandidateDate & {
  voters: string[];
  lunch: string[];
  dinner: string[];
  untimed: string[]; // 시간대 없이 넣은 옛 표
};

// 순위 한 줄: 날짜+시간대 (시간대 표가 하나도 없는 달은 날짜만)
export type Leader = {
  date: string;
  slot: Slot | null;
  count: number;
  holidayName: string | null;
};

export function leaderLabel(l: { date: string; slot: Slot | null }): string {
  return l.slot ? `${formatDateKo(l.date)} ${SLOT_LABEL[l.slot]}` : formatDateKo(l.date);
}

export type PlaceCandidate = {
  nominationId: string;
  restaurantId: string;
  name: string;
  address: string | null;
  kakaoPlaceId: string | null; // 카카오로 찾은 가게만 있음 (상세 페이지 링크용)
  lat: number | null; // 지도 링크용. 이름만 올린 가게는 null
  lng: number | null;
  nominatedBy: string | null;
  nominatorName: string;
  voters: string[];
};

export type VoteSummary = {
  month: string;
  round: RoundState;
  candidates: CandidateDate[];
  tally: TallyRow[]; // 많이 고른 날짜 순
  hasSlots: boolean; // 이 달에 시간대 표가 하나라도 있는가
  ranking: Leader[]; // 날짜+시간대 순위 (표 있는 것만, 많은 순)
  topCount: number;
  leaders: Leader[]; // 최다 득표 (동률 모두)
  members: { id: string; nickname: string }[];
  participantCount: number; // 날짜를 고르거나 불참을 고른 회원 수
  absentees: { id: string; nickname: string }[];
  notVoted: { id: string; nickname: string }[];
  mySelected: { date: string; slot: Slot | null }[];
  myAbsent: boolean;
  places: PlaceCandidate[]; // 표 많은 순
  placeTopCount: number;
  placeParticipantCount: number; // 참석 가능 회원 중 맛집 투표를 한 수
  placeEligible: { id: string; nickname: string }[]; // 맛집 투표 대상: 정해진 날짜에 올 수 있는 회원
  placeNotVoted: { id: string; nickname: string }[]; // 대상 중 아직 맛집을 고르지 않은 회원
  myPlaceVotes: string[]; // restaurant id
  nominatable: { id: string; name: string }[]; // 아직 후보에 없는 저장된 맛집
  savedKakaoIds: string[]; // 저장한 맛집의 카카오 장소 id (새 맛집 검색에서 "이미 저장됨" 표시용)
  nominatedKakaoIds: string[]; // 이미 후보에 오른 맛집의 카카오 장소 id
};

// 한 달치 진행 현황. 투표 페이지와 홈 화면이 함께 쓴다.
export async function loadVoteSummary(
  supabase: Client,
  month: string,
  userId: string,
  currentMonth: string,
): Promise<{ data: VoteSummary } | { error: string }> {
  const [holidayRes, voteRes, absenceRes, memberRes, roundRes, nomRes, placeVoteRes, restaurantRes] =
    await Promise.all([
      supabase
        .from("holidays")
        .select("date, name")
        .gte("date", `${month}-01`)
        .lt("date", `${addMonths(month, 1)}-01`),
      supabase.from("votes").select("user_id, date, slot").eq("month", month),
      supabase.from("vote_absences").select("user_id").eq("month", month),
      supabase.from("profiles").select("id, nickname, vote_exempt").eq("approved", true).order("nickname"),
      supabase.from("vote_rounds").select("*").eq("month", month).maybeSingle(),
      supabase
        .from("place_nominations")
        .select("id, restaurant_id, nominated_by, created_at")
        .eq("month", month)
        .order("created_at"),
      supabase.from("place_votes").select("user_id, restaurant_id").eq("month", month),
      supabase.from("restaurants").select("id, name, address, kakao_place_id, lat, lng").order("name"),
    ]);

  const error =
    holidayRes.error ??
    voteRes.error ??
    absenceRes.error ??
    memberRes.error ??
    roundRes.error ??
    nomRes.error ??
    placeVoteRes.error ??
    restaurantRes.error;
  if (error) return { error: error.message };

  const holidays = new Map((holidayRes.data ?? []).map((h) => [h.date, h.name]));
  const candidates = candidateDates(month, holidays);
  const votes = voteRes.data ?? [];
  // 닉네임은 승인 회원 전체에서 찾고, 참여 대상(분모·미응답 명단)은 투표 제외 회원을 뺀다
  const approvedAll = memberRes.data ?? [];
  const nicknameOf = new Map(approvedAll.map((m) => [m.id, m.nickname]));
  const members = approvedAll
    .filter((m) => !m.vote_exempt)
    .map((m) => ({ id: m.id, nickname: m.nickname }));
  const nameOf = (id: string | null) =>
    id === null ? "(탈퇴한 회원)" : (nicknameOf.get(id) ?? "(알 수 없음)");

  const absentIds = new Set((absenceRes.data ?? []).map((a) => a.user_id));

  // 날짜별로 시간대 묶음을 만든다. 같은 사람이 점심·저녁 둘 다 고르면 voters 에는 한 번만 들어간다
  type Bucket = { lunch: string[]; dinner: string[]; untimed: string[]; voterIds: Set<string> };
  const byDate = new Map<string, Bucket>();
  for (const v of votes) {
    const b = byDate.get(v.date) ?? { lunch: [], dinner: [], untimed: [], voterIds: new Set() };
    const name = nameOf(v.user_id);
    if (v.slot === "lunch") b.lunch.push(name);
    else if (v.slot === "dinner") b.dinner.push(name);
    else b.untimed.push(name);
    b.voterIds.add(v.user_id);
    byDate.set(v.date, b);
  }
  const hasSlots = votes.some((v) => v.slot !== null);
  const tally: TallyRow[] = candidates
    .map((c) => {
      const b = byDate.get(c.date);
      const ids = b ? [...b.voterIds] : [];
      return {
        ...c,
        voters: ids.map(nameOf).sort(),
        lunch: (b?.lunch ?? []).slice().sort(),
        dinner: (b?.dinner ?? []).slice().sort(),
        untimed: (b?.untimed ?? []).slice().sort(),
      };
    })
    .sort((a, b) => b.voters.length - a.voters.length || a.date.localeCompare(b.date));

  // 순위: 시간대 표가 있으면 (날짜, 시간대) 묶음으로, 없으면 (옛 달) 날짜만으로
  const ranking: Leader[] = hasSlots
    ? tally
        .flatMap((t) =>
          SLOTS.map((slot) => ({ date: t.date, slot, count: t[slot].length, holidayName: t.holidayName })),
        )
        .filter((r) => r.count > 0)
        .sort((a, b) => b.count - a.count || a.date.localeCompare(b.date) || SLOTS.indexOf(a.slot!) - SLOTS.indexOf(b.slot!))
    : tally
        .filter((t) => t.voters.length > 0)
        .map((t) => ({ date: t.date, slot: null, count: t.voters.length, holidayName: t.holidayName }));
  const topCount = ranking[0]?.count ?? 0;
  const leaders = ranking.filter((r) => r.count === topCount);

  const memberIds = new Set(members.map((m) => m.id));
  const votedIds = new Set(
    [...votes.map((v) => v.user_id), ...absentIds].filter((id) => memberIds.has(id)),
  );

  // 맛집 투표 대상: 불참이거나, 날짜를 골랐는데 정해진 날짜(동률이면 그중 하나)가 없는 사람은 뺀다.
  // 날짜 투표에 답하지 않은 사람은 올지 모르니 대상에 남긴다.
  const votesByUser = new Map<string, { date: string; slot: VoteSlot | null }[]>();
  for (const v of votes) {
    const list = votesByUser.get(v.user_id) ?? [];
    list.push({ date: v.date, slot: v.slot });
    votesByUser.set(v.user_id, list);
  }
  const canAttend = (id: string) => {
    if (absentIds.has(id)) return false;
    const mine = votesByUser.get(id);
    if (!mine || mine.length === 0 || leaders.length === 0) return true;
    return mine.some((v) =>
      leaders.some((l) => l.date === v.date && (l.slot === null || v.slot === null || l.slot === v.slot)),
    );
  };
  const placeEligible = members.filter((m) => canAttend(m.id));
  const placeEligibleIds = new Set(placeEligible.map((m) => m.id));

  // 맛집 추천·투표
  const restaurants = restaurantRes.data ?? [];
  const restaurantOf = new Map(restaurants.map((r) => [r.id, r]));
  const placeVotes = placeVoteRes.data ?? [];
  const votersByPlace = new Map<string, string[]>();
  for (const v of placeVotes) {
    const list = votersByPlace.get(v.restaurant_id) ?? [];
    list.push(nameOf(v.user_id));
    votersByPlace.set(v.restaurant_id, list);
  }
  const nominations = nomRes.data ?? [];
  const places: PlaceCandidate[] = nominations
    .map((n) => {
      const r = restaurantOf.get(n.restaurant_id);
      return {
        nominationId: n.id,
        restaurantId: n.restaurant_id,
        name: r?.name ?? "(삭제된 맛집)",
        address: r?.address ?? null,
        kakaoPlaceId: r?.kakao_place_id ?? null,
        lat: r?.lat ?? null,
        lng: r?.lng ?? null,
        nominatedBy: n.nominated_by,
        nominatorName: nameOf(n.nominated_by),
        voters: (votersByPlace.get(n.restaurant_id) ?? []).sort(),
      };
    })
    .sort((a, b) => b.voters.length - a.voters.length);
  const nominatedIds = new Set(nominations.map((n) => n.restaurant_id));
  const placeVoterIds = new Set(placeVotes.map((v) => v.user_id).filter((id) => placeEligibleIds.has(id)));

  return {
    data: {
      month,
      round: computeRound(roundRes.data ?? null, month, currentMonth, leaders[0]?.date ?? null),
      candidates,
      tally,
      hasSlots,
      ranking,
      topCount,
      leaders,
      members,
      participantCount: votedIds.size,
      absentees: members.filter((m) => absentIds.has(m.id)),
      notVoted: members.filter((m) => !votedIds.has(m.id)),
      mySelected: votes.filter((v) => v.user_id === userId).map((v) => ({ date: v.date, slot: v.slot })),
      myAbsent: absentIds.has(userId),
      places,
      placeTopCount: places[0]?.voters.length ?? 0,
      placeParticipantCount: placeVoterIds.size,
      placeEligible,
      placeNotVoted: placeEligible.filter((m) => !placeVoterIds.has(m.id)),
      myPlaceVotes: placeVotes.filter((v) => v.user_id === userId).map((v) => v.restaurant_id),
      nominatable: restaurants
        .filter((r) => !nominatedIds.has(r.id))
        .map((r) => ({ id: r.id, name: r.name })),
      savedKakaoIds: restaurants.map((r) => r.kakao_place_id).filter((id): id is string => !!id),
      nominatedKakaoIds: restaurants
        .filter((r) => nominatedIds.has(r.id))
        .map((r) => r.kakao_place_id)
        .filter((id): id is string => !!id),
    },
  };
}

// datetime-local 입력값("YYYY-MM-DDTHH:mm")을 한국 시간으로 해석해 ISO 로
export function kstInputToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(`${value}:00+09:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// ISO → datetime-local 입력값(한국 시간)
export function isoToKstInput(iso: string): string {
  return new Date(new Date(iso).getTime() + KST_OFFSET_MS).toISOString().slice(0, 16);
}
