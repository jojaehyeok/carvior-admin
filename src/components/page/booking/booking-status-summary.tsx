'use client';

import React from "react";
import { useRouter } from "next/router";

/**
 * 상태 요약 — 숫자를 누르면 그 조건이 걸린 목록으로 간다.
 *
 * 집계는 여기서 하지 않는다. 목록이 이미 받아온 데이터로 세어 넘겨준다 —
 * 여기서 또 부르면 같은 전체 목록을 두 번 받게 된다.
 */
export interface IBookingCounts {
  all: number;
  unassigned: number;
  unconfirmed: number;
  progress: number;
  completed: number;
  reported: number;
  cancelled: number;
}

/*
  ⚠ "접수 대기"와 "미배정"을 따로 두지 않았다.

  지금 상태값은 PENDING/ASSIGNED/COMPLETED/CANCELLED 네 개뿐이고, 접수됐는데 아직
  평가사가 없는 건이 곧 PENDING 이다 — 두 칸으로 나누면 똑같은 숫자가 두 번 보인다.
  나중에 "접수 확인" 단계가 생기면 그때 나눈다.

  ⚠ "검차 완료"와 "리포트 등록"은 나눴다. 진단이 끝나도 리포트는 아직 작성 중일 수
  있어서, 합쳐 놓으면 리포트를 기다리는 건이 완료로 묻힌다. 리포트 등록은 완료의
  부분집합이라 숫자가 겹치는 게 정상이다.
*/
const ITEMS: { key: keyof IBookingCounts; label: string; color: string }[] = [
  { key: "all", label: "전체", color: "text-gray-700" },
  { key: "unassigned", label: "미배정", color: "text-red-600" },
  { key: "unconfirmed", label: "일정 미확정", color: "text-fuchsia-600" },
  { key: "progress", label: "진행 중", color: "text-blue-600" },
  { key: "completed", label: "검차 완료", color: "text-green-600" },
  { key: "reported", label: "리포트 등록", color: "text-violet-600" },
  { key: "cancelled", label: "취소", color: "text-gray-400" },
];

const BookingStatusSummary = ({ counts }: { counts: IBookingCounts | null }) => {
  const router = useRouter();
  const active = (router.query.summary as string) || "all";

  const go = (key: string) => {
    // 요약은 한 번에 하나만 건다. 다른 조건(검색어·기간)은 남겨 둔다 —
    // 기간을 좁혀 놓고 "미배정"을 누르는 게 실제로 가장 흔한 사용법이다.
    const query = { ...router.query };
    delete query.summary;
    // 홈 카드에서 넘어오는 옛 파라미터와 겹치지 않게 같이 치운다.
    delete query.unassigned;
    delete query.report;
    if (key !== "all") query.summary = key;
    router.push({ pathname: router.pathname, query });
  };

  return (
    <div className="bg-white rounded-lg shadow-sm px-2 py-2">
      <div className="flex flex-wrap items-stretch">
        {ITEMS.map((item) => {
          const on = active === item.key;
          return (
            <button
              key={item.key}
              onClick={() => go(item.key)}
              className={`flex-1 min-w-[88px] px-3 py-2 rounded-md transition-colors text-center ${
                on ? "bg-violet-50 ring-1 ring-violet-300" : "hover:bg-gray-50"
              }`}
            >
              <span className={`block text-[11px] font-bold ${on ? "text-violet-700" : "text-gray-500"}`}>
                {item.label}
              </span>
              <span className={`block text-lg font-black leading-tight ${on ? "text-violet-700" : item.color}`}>
                {counts ? counts[item.key].toLocaleString() : "–"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default React.memo(BookingStatusSummary);
