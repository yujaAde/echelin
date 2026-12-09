"use server";

import { refresh } from "next/cache";
import { requireAdmin, requireApproved } from "@/lib/auth";
import {
  addMonths,
  candidateDates,
  isDateString,
  isMonthString,
  monthOf,
  todayKST,
} from "@/lib/calendar";
import { searchNaverLocal, type NaverPlace } from "@/lib/naver";
import { isPushConfigured, sendPush } from "@/lib/push";
import { createClient } from "@/lib/supabase/server";
import {
  computeRound,
  isSlot,
  kstInputToIso,
  loadMeetingDate,
  loadRound,
  loadVoteSummary,
  MAX_PLACE_VOTES,
  type Phase,
  type Slot,
} from "@/lib/votes";

export type VoteFormState = {
  error?: string;
  success?: string;
};

type Result = { error?: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(formData: FormData, name: string): string {
  const v = formData.get(name);
  return typeof v === "string" ? v.trim() : "";
}

async function currentPhase(
  supabase: Awaited<ReturnType<typeof createClient>>,
  month: string,
): Promise<Phase> {
  const [round, meetingDate] = await Promise.all([loadRound(supabase, month), loadMeetingDate(supabase, month)]);
  return computeRound(round, month, monthOf(todayKST()), meetingDate).phase;
}

// ---------------------------------------------------------------------------
// 날짜 투표
// ---------------------------------------------------------------------------
export async function saveVotes(
  _prev: VoteFormState,
  formData: FormData,
): Promise<VoteFormState> {
  const { user } = await requireApproved();

  const month = formData.get("month");
  if (!isMonthString(month)) {
    return { error: "잘못된 월입니다." };
  }

  const supabase = await createClient();
  if ((await currentPhase(supabase, month)) !== "date") {
    return { error: "날짜 투표가 마감되었습니다. 화면을 새로고침해 주세요." };
  }

  // 불참을 고르면 날짜 선택은 무시하고 그 달의 날짜 투표를 모두 지운다
  // 선택값은 "YYYY-MM-DD:lunch" 꼴
  const absent = formData.get("absent") === "1";
  const selected: { date: string; slot: Slot }[] = [];
  if (!absent) {
    for (const raw of formData.getAll("votes")) {
      if (typeof raw !== "string") continue;
      const [date, slot] = raw.split(":");
      if (isDateString(date) && monthOf(date) === month && isSlot(slot)) selected.push({ date, slot });
    }
  }

  // 후보일(토/일/공휴일)이 아닌 날짜는 버린다
  const { data: holidayRows, error: holidayError } = await supabase
    .from("holidays")
    .select("date, name")
    .gte("date", `${month}-01`)
    .lt("date", `${addMonths(month, 1)}-01`);
  if (holidayError) {
    return { error: `공휴일 정보를 불러오지 못했습니다. (${holidayError.message})` };
  }
  const holidays = new Map(holidayRows.map((h) => [h.date, h.name]));
  const allowed = new Set(candidateDates(month, holidays).map((c) => c.date));
  const seen = new Set<string>();
  const picks = selected.filter((v) => {
    const key = `${v.date}:${v.slot}`;
    if (!allowed.has(v.date) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const dayCount = new Set(picks.map((v) => v.date)).size;

  // 해당 월의 내 투표(날짜, 불참 표시)를 전부 지우고 다시 넣는다
  const [{ error: deleteVotesError }, { error: deleteAbsenceError }] = await Promise.all([
    supabase.from("votes").delete().eq("user_id", user.id).eq("month", month),
    supabase.from("vote_absences").delete().eq("user_id", user.id).eq("month", month),
  ]);
  const deleteError = deleteVotesError ?? deleteAbsenceError;
  if (deleteError) {
    return { error: `저장에 실패했습니다. (${deleteError.message})` };
  }

  if (absent) {
    const { error: insertError } = await supabase
      .from("vote_absences")
      .insert({ user_id: user.id, month });
    if (insertError) {
      return { error: `저장에 실패했습니다. (${insertError.message})` };
    }
  } else if (picks.length > 0) {
    const { error: insertError } = await supabase
      .from("votes")
      .insert(picks.map((v) => ({ user_id: user.id, month, date: v.date, slot: v.slot })));
    if (insertError) {
      return { error: `저장에 실패했습니다. (${insertError.message})` };
    }
  }

  // 전원이 답했으면 날짜 투표를 바로 마감한다
  const { data: closed } = await supabase.rpc("close_date_vote_if_complete", {
    target_month: month,
  });

  refresh();
  const saved = absent
    ? "이번 달은 불참으로 저장했습니다."
    : picks.length === 0
      ? "투표를 비웠습니다. 아직 투표하지 않은 것으로 표시됩니다. 참석이 어려우면 불참을 선택해 주세요."
      : `${dayCount}일 ${picks.length}개 시간대를 참석 가능으로 저장했습니다.`;
  return {
    success: closed ? `${saved} 모두 답해서 날짜 투표가 마감됐어요. 이제 맛집을 추천해 주세요.` : saved,
  };
}

// ---------------------------------------------------------------------------
// 맛집 추천
// ---------------------------------------------------------------------------
export async function nominatePlace(
  _prev: VoteFormState,
  formData: FormData,
): Promise<VoteFormState> {
  const { user } = await requireApproved();

  const month = text(formData, "month");
  const restaurantId = text(formData, "restaurant_id");
  if (!isMonthString(month) || !UUID_RE.test(restaurantId)) {
    return { error: "맛집을 골라 주세요." };
  }

  const supabase = await createClient();
  const phase = await currentPhase(supabase, month);
  if (phase === "date") return { error: "날짜 투표가 끝난 뒤에 추천할 수 있어요." };
  if (phase === "closed") return { error: "맛집 투표가 마감돼 더 추천할 수 없어요." };
  if (phase === "ended") return { error: "지난 달에는 추천할 수 없어요." };

  const { data: restaurant } = await supabase
    .from("restaurants")
    .select("id, name")
    .eq("id", restaurantId)
    .maybeSingle();
  if (!restaurant) return { error: "저장된 맛집에서만 고를 수 있어요. 맛집 지도에서 먼저 저장해 주세요." };

  const { error } = await supabase
    .from("place_nominations")
    .insert({ month, restaurant_id: restaurantId, nominated_by: user.id });
  if (error) {
    if (error.code === "23505") return { error: `${restaurant.name}은(는) 이미 후보에 있어요.` };
    return { error: `추천하지 못했습니다. (${error.message})` };
  }

  refresh();
  return { success: `${restaurant.name}을(를) 후보에 올렸어요.` };
}

// 카카오 검색 결과를 저장한 맛집에 넣고 곧바로 이번 달 후보로 올린다.
// 맛집 지도를 거치지 않아도 되도록 투표 페이지에서 바로 쓴다.
export async function nominateNewPlace(
  _prev: VoteFormState,
  formData: FormData,
): Promise<VoteFormState> {
  const { user } = await requireApproved();

  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };

  const name = text(formData, "name");
  const address = text(formData, "address");
  const kakaoPlaceId = text(formData, "kakao_place_id");
  const lat = Number(text(formData, "lat"));
  const lng = Number(text(formData, "lng"));
  if (name.length < 1 || name.length > 100) return { error: "가게 이름이 올바르지 않습니다." };
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { error: "좌표가 올바르지 않습니다." };
  }
  if (kakaoPlaceId.length < 1 || kakaoPlaceId.length > 50 || address.length > 200) {
    return { error: "장소 정보가 올바르지 않습니다." };
  }

  const supabase = await createClient();
  const phase = await currentPhase(supabase, month);
  if (phase === "date") return { error: "날짜 투표가 끝난 뒤에 추천할 수 있어요." };
  if (phase === "closed") return { error: "맛집 투표가 마감돼 더 추천할 수 없어요." };
  if (phase === "ended") return { error: "지난 달에는 추천할 수 없어요." };

  // 이미 저장된 곳이면 그 맛집을 그대로 후보로 올린다
  const { data: existing, error: findError } = await supabase
    .from("restaurants")
    .select("id, name")
    .eq("kakao_place_id", kakaoPlaceId)
    .maybeSingle();
  if (findError) return { error: `맛집을 확인하지 못했습니다. (${findError.message})` };

  let restaurant = existing;
  let created = false;
  if (!restaurant) {
    const { data: inserted, error: insertError } = await supabase
      .from("restaurants")
      .insert({
        name,
        address: address || null,
        lat,
        lng,
        kakao_place_id: kakaoPlaceId,
        memo: null,
        created_by: user.id,
      })
      .select("id, name")
      .single();
    if (insertError) {
      if (insertError.code === "23505") {
        // 다른 회원이 방금 저장한 경우: 다시 찾아서 쓴다
        const { data: again } = await supabase
          .from("restaurants")
          .select("id, name")
          .eq("kakao_place_id", kakaoPlaceId)
          .maybeSingle();
        restaurant = again;
      } else {
        return { error: `맛집을 저장하지 못했습니다. (${insertError.message})` };
      }
    } else {
      restaurant = inserted;
      created = true;
    }
  }
  if (!restaurant) return { error: "맛집을 저장하지 못했습니다. 다시 시도해 주세요." };

  const { error } = await supabase
    .from("place_nominations")
    .insert({ month, restaurant_id: restaurant.id, nominated_by: user.id });
  if (error) {
    if (error.code === "23505") {
      refresh();
      return { error: `${restaurant.name}은(는) 이미 후보에 있어요.` };
    }
    return { error: `추천하지 못했습니다. (${error.message})` };
  }

  refresh();
  return {
    success: created
      ? `${restaurant.name}을(를) 저장하고 후보에 올렸어요.`
      : `${restaurant.name}을(를) 후보에 올렸어요.`,
  };
}

// 카카오맵에 없는 가게: 이름(과 선택 주소)만 적어서 저장하고 바로 후보로 올린다.
// 네이버 검색 결과처럼 좌표가 같이 오면 저장해서 맛집 지도에 핀도 찍는다.
// 좌표가 없으면 핀은 안 찍히지만 추천·투표·후기 연결은 그대로 된다.
export async function nominateManualPlace(
  _prev: VoteFormState,
  formData: FormData,
): Promise<VoteFormState> {
  const { user } = await requireApproved();

  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };

  const name = text(formData, "name").replace(/\s+/g, " ");
  const address = text(formData, "address");
  if (name.length < 1 || name.length > 100) return { error: "가게 이름을 1~100자로 적어 주세요." };
  if (address.length > 200) return { error: "주소가 너무 깁니다." };

  // 좌표는 선택. 둘 다 있고 범위 안일 때만 저장한다
  const latRaw = text(formData, "lat");
  const lngRaw = text(formData, "lng");
  let lat: number | null = null;
  let lng: number | null = null;
  if (latRaw || lngRaw) {
    lat = Number(latRaw);
    lng = Number(lngRaw);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return { error: "좌표가 올바르지 않습니다." };
    }
  }

  const supabase = await createClient();
  const phase = await currentPhase(supabase, month);
  if (phase === "date") return { error: "날짜 투표가 끝난 뒤에 추천할 수 있어요." };
  if (phase === "closed") return { error: "맛집 투표가 마감돼 더 추천할 수 없어요." };
  if (phase === "ended") return { error: "지난 달에는 추천할 수 없어요." };

  // 같은 이름이 이미 저장돼 있으면 그 맛집을 그대로 후보로 올린다 (대소문자·공백 무시)
  const { data: existing, error: findError } = await supabase
    .from("restaurants")
    .select("id, name")
    .ilike("name", name)
    .limit(1)
    .maybeSingle();
  if (findError) return { error: `맛집을 확인하지 못했습니다. (${findError.message})` };

  let restaurant = existing;
  let created = false;
  if (!restaurant) {
    const { data: inserted, error: insertError } = await supabase
      .from("restaurants")
      .insert({
        name,
        address: address || null,
        lat,
        lng,
        kakao_place_id: null,
        memo: null,
        created_by: user.id,
      })
      .select("id, name")
      .single();
    if (insertError) return { error: `맛집을 저장하지 못했습니다. (${insertError.message})` };
    restaurant = inserted;
    created = true;
  }

  const { error } = await supabase
    .from("place_nominations")
    .insert({ month, restaurant_id: restaurant.id, nominated_by: user.id });
  if (error) {
    if (error.code === "23505") {
      refresh();
      return { error: `${restaurant.name}은(는) 이미 후보에 있어요.` };
    }
    return { error: `추천하지 못했습니다. (${error.message})` };
  }

  refresh();
  return {
    success: created
      ? `${restaurant.name}을(를) 저장하고 후보에 올렸어요.`
      : `${restaurant.name}을(를) 후보에 올렸어요.`,
  };
}

// 네이버 지역 검색. 카카오맵에 없는 가게를 찾는 보조 수단. 결과는 최대 5개.
export type NaverSearchResult = { items: NaverPlace[] } | { error: string };

export async function searchNaverPlaces(rawQuery: string): Promise<NaverSearchResult> {
  await requireApproved();
  const query = typeof rawQuery === "string" ? rawQuery.replace(/\s+/g, " ").trim() : "";
  if (query.length < 1 || query.length > 50) return { error: "검색어를 1~50자로 적어 주세요." };
  try {
    return { items: await searchNaverLocal(query) };
  } catch (e) {
    return { error: `네이버에서 찾지 못했어요. (${e instanceof Error ? e.message : String(e)})` };
  }
}

export async function removeNomination(formData: FormData): Promise<Result> {
  const { user, profile } = await requireApproved();

  const id = text(formData, "id");
  if (!UUID_RE.test(id)) return { error: "잘못된 요청입니다." };

  const supabase = await createClient();
  const { data: nomination } = await supabase
    .from("place_nominations")
    .select("id, month, restaurant_id, nominated_by")
    .eq("id", id)
    .maybeSingle();
  if (!nomination) return { error: "후보를 찾을 수 없습니다." };

  const isAdmin = profile.role === "admin";
  if (nomination.nominated_by !== user.id && !isAdmin) return { error: "내가 올린 후보만 뺄 수 있어요." };
  const nominationPhase = await currentPhase(supabase, nomination.month);
  if (nominationPhase === "ended") return { error: "지난 달 후보는 바꿀 수 없어요." };
  if (nominationPhase === "closed") return { error: "맛집 투표가 마감돼 후보를 바꿀 수 없어요." };

  const { count } = await supabase
    .from("place_votes")
    .select("id", { count: "exact", head: true })
    .eq("month", nomination.month)
    .eq("restaurant_id", nomination.restaurant_id);
  if ((count ?? 0) > 0) {
    if (!isAdmin) return { error: "이미 표를 받은 후보는 뺄 수 없어요. 운영진에게 요청해 주세요." };
    const { error: voteError } = await supabase
      .from("place_votes")
      .delete()
      .eq("month", nomination.month)
      .eq("restaurant_id", nomination.restaurant_id);
    if (voteError) return { error: `표를 정리하지 못했습니다. (${voteError.message})` };
  }

  const { error } = await supabase.from("place_nominations").delete().eq("id", id);
  if (error) return { error: `빼지 못했습니다. (${error.message})` };

  refresh();
  return {};
}

// ---------------------------------------------------------------------------
// 맛집 투표
// ---------------------------------------------------------------------------
export async function savePlaceVotes(
  _prev: VoteFormState,
  formData: FormData,
): Promise<VoteFormState> {
  const { user } = await requireApproved();

  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };

  const supabase = await createClient();
  const phase = await currentPhase(supabase, month);
  if (phase === "closed") return { error: "맛집 투표가 마감됐어요. 화면을 새로고침해 주세요." };
  if (phase !== "place") return { error: "지금은 맛집 투표 기간이 아니에요." };

  const picked = [
    ...new Set(
      formData.getAll("restaurant_ids").filter((v): v is string => typeof v === "string" && UUID_RE.test(v)),
    ),
  ];
  if (picked.length > MAX_PLACE_VOTES) {
    return { error: `최대 ${MAX_PLACE_VOTES}곳까지 고를 수 있어요.` };
  }

  const { data: nominations } = await supabase
    .from("place_nominations")
    .select("restaurant_id")
    .eq("month", month);
  const nominated = new Set((nominations ?? []).map((n) => n.restaurant_id));
  const ids = picked.filter((id) => nominated.has(id));

  const { error: deleteError } = await supabase
    .from("place_votes")
    .delete()
    .eq("user_id", user.id)
    .eq("month", month);
  if (deleteError) return { error: `저장에 실패했습니다. (${deleteError.message})` };

  if (ids.length > 0) {
    const { error: insertError } = await supabase
      .from("place_votes")
      .insert(ids.map((restaurant_id) => ({ user_id: user.id, month, restaurant_id })));
    if (insertError) return { error: `저장에 실패했습니다. (${insertError.message})` };
  }

  refresh();
  return {
    success: ids.length === 0 ? "맛집 투표를 비웠습니다." : `${ids.length}곳에 투표했습니다.`,
  };
}

// ---------------------------------------------------------------------------
// 운영진: 진행 단계 조정
// ---------------------------------------------------------------------------
export async function closeDateVoteNow(formData: FormData): Promise<Result> {
  await requireAdmin();
  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("vote_rounds")
    .upsert({ month, date_closed_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  if (error) return { error: `마감하지 못했습니다. (${error.message})` };
  refresh();
  return {};
}

export async function reopenDateVote(formData: FormData): Promise<Result> {
  await requireAdmin();
  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };

  const supabase = await createClient();
  const round = await loadRound(supabase, month);
  const state = computeRound(round, month, monthOf(todayKST()));
  // 기한이 이미 지났으면 일주일 뒤로 늘려 다시 받는다
  const deadline =
    new Date(state.dateDeadline).getTime() > Date.now()
      ? (round?.date_deadline ?? null)
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const { error } = await supabase.from("vote_rounds").upsert({
    month,
    date_closed_at: null,
    date_deadline: deadline,
    place_closed_at: null, // 날짜가 바뀔 수 있으니 맛집 투표 수동 마감도 푼다
    updated_at: new Date().toISOString(),
  });
  if (error) return { error: `다시 열지 못했습니다. (${error.message})` };
  refresh();
  return {};
}

export async function closePlaceVoteNow(formData: FormData): Promise<Result> {
  await requireAdmin();
  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("vote_rounds")
    .upsert({ month, place_closed_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  if (error) return { error: `마감하지 못했습니다. (${error.message})` };
  refresh();
  return {};
}

export async function reopenPlaceVote(formData: FormData): Promise<Result> {
  await requireAdmin();
  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };

  const supabase = await createClient();
  const [round, meetingDate] = await Promise.all([loadRound(supabase, month), loadMeetingDate(supabase, month)]);
  const state = computeRound(round, month, monthOf(todayKST()), meetingDate);
  // 기한이 이미 지났으면 3일 뒤로 늘려 다시 받는다
  const deadline =
    state.placeDeadline === null || new Date(state.placeDeadline).getTime() > Date.now()
      ? (round?.place_deadline ?? null)
      : new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();

  const { error } = await supabase.from("vote_rounds").upsert({
    month,
    place_closed_at: null,
    place_deadline: deadline,
    updated_at: new Date().toISOString(),
  });
  if (error) return { error: `다시 열지 못했습니다. (${error.message})` };
  refresh();
  return {};
}

export async function openPlaceVoteNow(formData: FormData): Promise<Result> {
  await requireAdmin();
  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };

  const supabase = await createClient();
  const { error } = await supabase.from("vote_rounds").upsert({
    month,
    place_vote_opens_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  if (error) return { error: `투표를 열지 못했습니다. (${error.message})` };
  refresh();
  return {};
}

export async function updateRoundSchedule(
  _prev: VoteFormState,
  formData: FormData,
): Promise<VoteFormState> {
  await requireAdmin();
  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };

  const deadlineRaw = text(formData, "date_deadline");
  const opensRaw = text(formData, "place_vote_opens_at");
  const placeDeadlineRaw = text(formData, "place_deadline");
  const dateDeadline = deadlineRaw ? kstInputToIso(deadlineRaw) : null;
  const placeOpens = opensRaw ? kstInputToIso(opensRaw) : null;
  const placeDeadline = placeDeadlineRaw ? kstInputToIso(placeDeadlineRaw) : null;
  if (deadlineRaw && !dateDeadline) return { error: "날짜 투표 마감 시각이 올바르지 않습니다." };
  if (opensRaw && !placeOpens) return { error: "맛집 투표 시작 시각이 올바르지 않습니다." };
  if (placeDeadlineRaw && !placeDeadline) return { error: "맛집 투표 마감 시각이 올바르지 않습니다." };
  if (dateDeadline && placeOpens && placeOpens < dateDeadline) {
    return { error: "맛집 투표 시작은 날짜 투표 마감 뒤여야 합니다." };
  }

  const supabase = await createClient();
  if (placeDeadline) {
    // 저장될 값 기준으로 투표 시작 시각을 구해 (비워 두면 기본값) 마감이 그 뒤인지 본다
    const round = await loadRound(supabase, month);
    const preview = computeRound(
      {
        month,
        date_deadline: dateDeadline,
        date_closed_at: round?.date_closed_at ?? null,
        place_vote_opens_at: placeOpens,
        place_deadline: null,
        place_closed_at: null,
        nomination_days: round?.nomination_days ?? 3,
        updated_at: "",
      },
      month,
      monthOf(todayKST()),
    );
    if (placeDeadline <= preview.placeOpensAt) return { error: "맛집 투표 마감은 맛집 투표 시작 뒤여야 합니다." };
  }
  const { error } = await supabase.from("vote_rounds").upsert({
    month,
    date_deadline: dateDeadline,
    place_vote_opens_at: placeOpens,
    place_deadline: placeDeadline,
    updated_at: new Date().toISOString(),
  });
  if (error) return { error: `저장하지 못했습니다. (${error.message})` };
  refresh();
  return { success: "일정을 저장했습니다." };
}

// ---------------------------------------------------------------------------
// 운영진: 투표 알림(웹 푸시) 보내기
// ---------------------------------------------------------------------------
export async function sendVoteNotice(
  _prev: VoteFormState,
  formData: FormData,
): Promise<VoteFormState> {
  const { user } = await requireAdmin();
  const month = text(formData, "month");
  if (!isMonthString(month)) return { error: "잘못된 월입니다." };
  if (!isPushConfigured()) return { error: "웹 푸시 키(VAPID)가 설정되지 않아 보낼 수 없습니다." };

  const title = text(formData, "title").replace(/\s+/g, " ").slice(0, 60);
  const body = text(formData, "body").replace(/\s+/g, " ").slice(0, 200);
  const onlyPending = formData.get("only_pending") === "1";
  if (!title) return { error: "알림 제목을 적어 주세요." };

  const supabase = await createClient();
  const phase = await currentPhase(supabase, month);

  // 대상: 투표 참여 대상 회원 (승인 + 투표 제외 아님)
  const { data: members, error: memberError } = await supabase
    .from("profiles")
    .select("id")
    .eq("approved", true)
    .eq("vote_exempt", false);
  if (memberError) return { error: `회원 목록을 읽지 못했습니다. (${memberError.message})` };
  let targets = (members ?? []).map((m) => m.id);

  // "아직 답하지 않은 회원에게만": 지금 단계의 투표에 답한 사람을 뺀다
  if (onlyPending) {
    const responded = new Set<string>();
    if (phase === "date") {
      const [{ data: votes }, { data: absences }] = await Promise.all([
        supabase.from("votes").select("user_id").eq("month", month),
        supabase.from("vote_absences").select("user_id").eq("month", month),
      ]);
      for (const v of votes ?? []) responded.add(v.user_id);
      for (const a of absences ?? []) responded.add(a.user_id);
    } else if (phase === "place") {
      // 맛집 투표는 "참석 가능 회원 중 아직 안 고른 사람"만 (불참·그날 못 오는 사람은 제외)
      const summary = await loadVoteSummary(supabase, month, user.id, monthOf(todayKST()));
      if ("error" in summary) return { error: `투표 현황을 읽지 못했습니다. (${summary.error})` };
      targets = summary.data.placeNotVoted.map((m) => m.id);
    }
    if (phase !== "place") targets = targets.filter((id) => !responded.has(id));
    if (targets.length === 0) return { error: "모두 답했어요. 보낼 사람이 없습니다." };
  }

  try {
    const result = await sendPush(targets, {
      title,
      body,
      url: `/votes?month=${month}`,
      tag: `echelin-vote-${month}`,
    });
    if (result.members === 0) {
      return { error: onlyPending ? "아직 답하지 않은 회원 중 알림을 켠 사람이 없어요." : "알림을 켠 회원이 없어요." };
    }
    const failed = result.failed > 0 ? ` 기기 ${result.failed}개는 실패했어요.` : "";
    return { success: `회원 ${result.members}명의 기기 ${result.devices}개에 알림을 보냈어요.${failed}` };
  } catch (e) {
    return { error: `보내지 못했습니다. (${e instanceof Error ? e.message : String(e)})` };
  }
}
