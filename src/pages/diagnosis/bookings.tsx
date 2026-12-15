'use client';

import { useCallback, useState } from "react";
import { getDefaultLayout, IDefaultLayoutPage, IPageHeader } from "@/components/layout/default-layout";
import BookingList from "@/components/page/booking/booking-list";
import BookingSearch from "@/components/page/booking/booking-search";
import BookingStatusSummary, { IBookingCounts } from "@/components/page/booking/booking-status-summary";

const pageHeader: IPageHeader = {
  title: "전체 검차 신청",
};

/*
  화면 순서: 상태 요약 → 검색·필터 → 목록.

  요약을 맨 위에 두는 이유는 들어오자마자 "오늘 뭘 해야 하는지"가 보여야 해서다.
  미배정 숫자를 누르면 그 목록으로 바로 간다.

  건수는 목록이 세어 올려준다 — 요약이 직접 받아오면 같은 전체 목록을 두 번
  내려받는다(그 API 는 페이징이 없다).
*/
const BookingListPage: IDefaultLayoutPage = () => {
  const [counts, setCounts] = useState<IBookingCounts | null>(null);
  // useCallback 없이 넘기면 매 렌더마다 새 함수가 되어 목록의 useEffect 가 끝없이 돈다.
  const handleCounts = useCallback((next: IBookingCounts) => setCounts(next), []);

  return (
    <div className="flex flex-col gap-3">
      <BookingStatusSummary counts={counts} />
      <BookingSearch />
      <BookingList onCounts={handleCounts} />
    </div>
  );
};

BookingListPage.getLayout = getDefaultLayout;
BookingListPage.pageHeader = pageHeader;

export default BookingListPage;
