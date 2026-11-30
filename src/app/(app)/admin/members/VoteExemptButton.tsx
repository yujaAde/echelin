"use client";

import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { btnSmall } from "@/components/ui";
import { setVoteExempt, type ApproveState } from "./actions";

// 투표 제외 / 포함 전환. 테스트 계정처럼 투표에 참여하지 않는 회원에게 쓴다.
export function VoteExemptButton({ id, exempt }: { id: string; exempt: boolean }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<ApproveState, FormData>(
    async (prev, formData) => {
      const result = await setVoteExempt(prev, formData);
      if (!result.error) router.refresh();
      return result;
    },
    {},
  );

  return (
    <form action={formAction} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="value" value={exempt ? "false" : "true"} />
      <button
        type="submit"
        disabled={pending}
        className={btnSmall}
        aria-busy={pending}
        title={exempt ? "다시 투표 대상에 넣습니다" : "전원 응답 판정과 미응답 명단에서 뺍니다"}
      >
        {pending ? "처리 중..." : exempt ? "투표 포함" : "투표 제외"}
      </button>
      {state.error && <span className="ml-2 text-xs text-danger">{state.error}</span>}
    </form>
  );
}
