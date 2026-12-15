"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireApproved } from "@/lib/auth";
import { isBoard, postPath, type Board } from "@/lib/boards";
import { isMonthString } from "@/lib/calendar";
import { MAX_IMAGES_PER_POST } from "@/lib/image";
import { POST_IMAGES_BUCKET } from "@/lib/posts";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type PostFormState = { error?: string };
export type CommentFormState = { error?: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(formData: FormData, name: string): string {
  const v = formData.get(name);
  return typeof v === "string" ? v.trim() : "";
}

// 후기('review')는 맛집을 고를 수 있고, "모임 후기"로 표시하면 모임 월이 필요하다.
// 자유글('free')은 둘 다 없다.
function validatePostFields(board: Board, formData: FormData) {
  const title = text(formData, "title");
  const body = typeof formData.get("body") === "string" ? (formData.get("body") as string) : "";

  if (title.length < 1 || title.length > 100) {
    return { error: "제목은 1~100자로 입력해 주세요." } as const;
  }
  if (body.length > 5000) {
    return { error: "본문은 5000자 이하로 입력해 주세요." } as const;
  }

  if (board === "free") {
    return { title, body: body.trim(), meetingMonth: null, restaurantId: null, rating: null } as const;
  }

  const isMeeting = formData.get("is_meeting") === "1";
  const meetingMonthRaw = text(formData, "meeting_month");
  const restaurantRaw = text(formData, "restaurant_id");
  const restaurantId = restaurantRaw === "" ? null : restaurantRaw;
  if (isMeeting && !isMonthString(meetingMonthRaw)) {
    return { error: "모임 월을 골라 주세요. 모임과 상관없는 후기면 '모임 후기' 표시를 끄세요." } as const;
  }
  if (restaurantId !== null && !UUID_RE.test(restaurantId)) {
    return { error: "맛집 선택이 올바르지 않습니다." } as const;
  }
  // 별점은 1~5. "0" 또는 빈값은 별점 없음
  const ratingRaw = text(formData, "rating");
  const rating = ratingRaw === "" || ratingRaw === "0" ? null : Number(ratingRaw);
  if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) {
    return { error: "별점은 1~5점 중에서 골라 주세요." } as const;
  }
  const meetingMonth = isMeeting ? meetingMonthRaw : null;
  return { title, body: body.trim(), meetingMonth, restaurantId, rating } as const;
}

export async function createPost(
  _prev: PostFormState,
  formData: FormData,
): Promise<PostFormState> {
  const { user } = await requireApproved();

  const boardRaw = text(formData, "board");
  const board: Board = isBoard(boardRaw) ? boardRaw : "review";
  const fields = validatePostFields(board, formData);
  if ("error" in fields) return { error: fields.error };

  // 브라우저가 Storage 에 먼저 올린 경로들. 반드시 내 폴더여야 한다.
  const pathRe = new RegExp(`^${user.id}/[0-9a-f-]{36}\\.jpg$`, "i");
  const paths = formData
    .getAll("images")
    .filter((p): p is string => typeof p === "string" && pathRe.test(p));
  if (paths.length > MAX_IMAGES_PER_POST) {
    return { error: `사진은 최대 ${MAX_IMAGES_PER_POST}장까지 올릴 수 있습니다.` };
  }

  const supabase = await createClient();
  const { data: post, error: postError } = await supabase
    .from("posts")
    .insert({
      author_id: user.id,
      board,
      title: fields.title,
      body: fields.body,
      meeting_month: fields.meetingMonth,
      restaurant_id: fields.restaurantId,
      rating: fields.rating,
    })
    .select("id")
    .single();
  if (postError || !post) {
    return { error: `글 저장에 실패했습니다. (${postError?.message ?? "알 수 없는 오류"})` };
  }

  if (paths.length > 0) {
    const { error: imageError } = await supabase.from("post_images").insert(
      paths.map((storage_path, i) => ({ post_id: post.id, storage_path, sort_order: i })),
    );
    if (imageError) {
      await supabase.from("posts").delete().eq("id", post.id);
      return { error: `사진 정보 저장에 실패했습니다. (${imageError.message})` };
    }
  }
  redirect(postPath(board, post.id));
}

export async function updatePost(
  _prev: PostFormState,
  formData: FormData,
): Promise<PostFormState> {
  await requireApproved();

  const id = text(formData, "id");
  if (!UUID_RE.test(id)) return { error: "잘못된 요청입니다." };

  const supabase = await createClient();
  // board 는 바꿀 수 없으므로 저장된 값을 기준으로 검증한다
  const { data: existing } = await supabase
    .from("posts")
    .select("board")
    .eq("id", id)
    .maybeSingle();
  if (!existing) return { error: "수정 권한이 없거나 글이 없습니다." };

  const fields = validatePostFields(existing.board, formData);
  if ("error" in fields) return { error: fields.error };

  const { data, error } = await supabase
    .from("posts")
    .update({
      title: fields.title,
      body: fields.body,
      meeting_month: fields.meetingMonth,
      restaurant_id: fields.restaurantId,
      rating: fields.rating,
    })
    .eq("id", id)
    .select("id");
  if (error) return { error: `수정에 실패했습니다. (${error.message})` };
  if (!data || data.length === 0) return { error: "수정 권한이 없거나 글이 없습니다." };
  redirect(postPath(existing.board, id));
}

export async function deletePost(formData: FormData): Promise<void> {
  const { user, profile } = await requireApproved();

  const id = text(formData, "id");
  if (!UUID_RE.test(id)) throw new Error("잘못된 요청입니다.");

  const supabase = await createClient();
  const { data: post } = await supabase
    .from("posts")
    .select("id, author_id, board")
    .eq("id", id)
    .maybeSingle();
  if (!post) throw new Error("글을 찾을 수 없습니다.");

  const isOwner = post.author_id === user.id;
  if (!isOwner && profile.role !== "admin") throw new Error("삭제 권한이 없습니다.");

  const { data: images } = await supabase
    .from("post_images")
    .select("storage_path")
    .eq("post_id", id);
  const paths = (images ?? []).map((i) => i.storage_path);

  // Storage 객체는 cascade 되지 않으므로 직접 지운다.
  // 관리자가 남의 글을 지울 때는 Storage 정책상 본인 폴더가 아니라 service_role 이 필요하다.
  if (paths.length > 0) {
    const storage = isOwner ? supabase.storage : createAdminClient().storage;
    await storage.from(POST_IMAGES_BUCKET).remove(paths);
  }

  const { error } = await supabase.from("posts").delete().eq("id", id);
  if (error) throw new Error(`삭제에 실패했습니다. (${error.message})`);
  redirect(postPath(post.board));
}

export async function addComment(
  _prev: CommentFormState,
  formData: FormData,
): Promise<CommentFormState> {
  const { user } = await requireApproved();

  const postId = text(formData, "post_id");
  const body = text(formData, "body");
  if (!UUID_RE.test(postId)) return { error: "잘못된 요청입니다." };
  if (body.length < 1 || body.length > 1000) {
    return { error: "댓글은 1~1000자로 입력해 주세요." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("comments")
    .insert({ post_id: postId, author_id: user.id, body });
  if (error) return { error: `댓글 저장에 실패했습니다. (${error.message})` };

  refresh();
  return {};
}

export async function deleteComment(formData: FormData): Promise<{ error?: string }> {
  await requireApproved();

  const id = text(formData, "id");
  const postId = text(formData, "post_id");
  if (!UUID_RE.test(id) || !UUID_RE.test(postId)) return { error: "잘못된 요청입니다." };

  const supabase = await createClient();
  const { error } = await supabase.from("comments").delete().eq("id", id);
  if (error) return { error: `댓글을 지우지 못했습니다. (${error.message})` };

  refresh();
  return {};
}
