'use client';

import DefaultTable from "@/components/shared/ui/default-table";
import ListingReference, { IListingData } from './listing-reference';
import DefaultTableBtn from "@/components/shared/ui/default-table-btn";
import type { IBookingCounts } from "./booking-status-summary";
import { ISO8601DateTime } from "@/types/common";
import { Alert, Button, Calendar, Checkbox, DatePicker, Image, Input, InputNumber, Modal, Popconfirm, Popover, Segmented, Select, Spin, Switch, Tag, Tooltip, message } from "antd";
import { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { Copy, Eye, FileText, GripVertical, MessageSquare, PenSquare, RefreshCw, UserPlus } from "lucide-react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { useRouter } from "next/router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

const CAVIOR_BASE = (process.env.NEXT_PUBLIC_API_ENDPOINT || 'https://carvior.store/api/v1').replace('/api/v1', '');
const INTERNAL_KEY = process.env.NEXT_PUBLIC_STORE_ITEMS_INTERNAL_KEY ?? '';
const INTERNAL_HEADERS = { 'x-internal-key': INTERNAL_KEY };

// 저장은 숫자만으로 하고, 화면에 보여줄 때만 하이픈을 넣어준다(01050384348 → 010-5038-4348)
function formatPhone(raw?: string | null): string {
  if (!raw) return '';
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) {
    return digits.startsWith('02')
      ? `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`
      : `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return raw;
}

// 리포트 수정은 진단 완료 후 4시간까지만 — 그 이후엔 이미 발주사가 리포트를 보고
// 판단을 내렸을 수 있어서 조용히 내용이 바뀌는 걸 막기 위함
const REPORT_EDIT_WINDOW_MS = 4 * 60 * 60 * 1000;
const isReportEditExpired = (record: { firstCompletedAt?: string | null }) => {
  if (!record.firstCompletedAt) return false; // completedAt 정보가 없는 구버전 데이터는 막지 않음
  return Date.now() - new Date(record.firstCompletedAt).getTime() > REPORT_EDIT_WINDOW_MS;
};

// 컬럼을 구분하는 이름 — key가 있으면 key, 없으면 제목을 쓴다(저장된 순서와 대조할 때 기준).
const colKey = (col: { key?: React.Key; title?: unknown }) => String(col.key ?? col.title ?? '');

/*
  기본 열 순서 — 검차 관리에 필요한 것이 먼저 오게 한다.

  전에는 금액·계약 칸(계약금·매입가·구전·계약서 작성자)이 상태·일정보다 왼쪽에 있어서,
  "오늘 누가 어디로 가는지"를 보려면 가로로 한참 밀어야 했다. 그 일을 하루에도 몇 번씩
  한다.

  여기 없는 열은 이 뒤에 원래 순서대로 붙는다 — 권한이나 발주사에 따라 나타나는 열이
  있어서 전부 적을 수가 없고, 적어 두면 새 열이 생길 때마다 여기를 고쳐야 한다.

  ⚠ 사용자가 직접 바꿔 둔 순서가 있으면 그게 이긴다. 각자 보는 방식이 다르고,
    맞춰 둔 걸 배포 때마다 되돌리면 그게 더 거슬린다.
*/
const DEFAULT_COLUMN_ORDER = [
  "신청번호",
  "진단일시",      // 검차 예정 일시 — 일정 미확정 뱃지도 이 칸에 같이 뜬다
  "차량번호",
  "차량명",
  "출처",          // 발주사
  "표시",          // 검차 유형(구매동행·비대면)·입금대기·오지 뱃지
  "방문 지역",
  "배정 진단사",
  "상태",
  "진단 리포트",
  "관리",
];

/*
  방문 주소에서 지역만 뽑는다.

  목록에서 필요한 건 "어디로 가는 건인지"지 전체 주소가 아니다. 전체를 넣으면 한 줄이
  표를 가로로 밀어내서 다른 칸이 안 보인다 — 전체 주소는 상세에서 본다.

  행정구역 이름이 두 토막("경기 안양시")인 경우가 많아 앞 두 단어를 쓴다. 한 단어뿐이면
  (세종특별자치시 등) 그것만 쓴다.
*/
const regionOf = (address?: string | null): string => {
  const parts = String(address ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  return parts.slice(0, 2).join(' ');
};

// 탁송 가능 여부 — 평가사가 진단 현장에서 앱으로 표시한 값. 배차 담당자가 목록만 보고
// 로드(탁송) 차량을 보낼 수 있는 건인지 바로 판단하라고 뱃지로 띄운다.
const TRANSPORT_TAG: Record<string, { color: string; label: string }> = {
  AVAILABLE: { color: "green", label: "🟢탁송 가능" },
  CONDITIONAL: { color: "gold", label: "🟡조건부" },
  UNAVAILABLE: { color: "red", label: "🔴탁송 불가" },
};

// 조건부 사유 + 기타메모를 한 줄로 — 목록 툴팁과 상세 모달에서 같이 쓴다
const transportReasonText = (record: {
  transportReasons?: string[] | null;
  transportNote?: string | null;
}) => [...(record.transportReasons ?? []), record.transportNote].filter(Boolean).join(" · ");

// 진단일시(방문예정, "YYYY-MM-DD HH:mm")부터 진단완료일시까지 실제로 몇 시간 걸렸는지 계산
function formatDuration(preferredDateTime?: string | null, completedAt?: string | null): string | null {
  if (!preferredDateTime || !completedAt) return null;
  const start = dayjs(preferredDateTime, "YYYY-MM-DD HH:mm");
  const end = dayjs(completedAt);
  if (!start.isValid() || !end.isValid()) return null;
  const diffMin = end.diff(start, "minute");
  if (diffMin < 0) return null; // 완료시각이 방문예정시각보다 이르면 비교 의미 없음(표시 생략)
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return h > 0 ? `${h}시간 ${m}분` : `${m}분`;
}

// --- 인터페이스 정의 ---
interface IDriver {
  id: number;
  accountId: string;
  name: string;
  status: string;
  phone?: string;
  tier?: 'general' | 'certified' | 'agent';
  canHandleOutsourced?: boolean;
}

// 예약 주소 기준 가까운 진단사 후보 — GET /external/request/:id/nearby-drivers
interface INearbyDriver {
  id: number;
  name: string;
  phone?: string;
  tier?: 'general' | 'certified' | 'agent';
  km: number | null;
  isActive: boolean;
  locationFresh: boolean;
  regionMatch: boolean;
}

/** 예약 변경 이력 한 줄 — GET /external/request/:id/change-logs */
interface IChangeLog {
  id: number;
  field: string;
  beforeValue: string | null;
  afterValue: string | null;
  actor: string | null;
  reason: string | null;
  createdAt: string;
}

// 서버가 남기는 필드 이름(TRACKED_FIELDS)과 1:1로 맞춰야 한다. 서버에서 필드를 늘리면 여기도 늘린다.
const CHANGE_LOG_FIELD_LABEL: Record<string, string> = {
  status: "상태",
  assignedDriver: "배정 진단사",
  preferredDateTime: "검차 일시",
  unconfirmed: "일정 미확정",
};

const CHANGE_LOG_STATUS_LABEL: Record<string, string> = {
  PENDING: "미배정",
  ASSIGNED: "배정됨",
  COMPLETED: "검차 완료",
  CANCELLED: "취소",
};

/** 이력 값 표시 — 상태 코드는 한글로, 빈 값은 "없음"으로. 원문을 모르는 값은 그대로 보여준다. */
function changeLogValue(field: string, value: string | null): string {
  if (value === null || value === "") return "없음";
  if (field === "status") return CHANGE_LOG_STATUS_LABEL[value] ?? value;
  if (field === "unconfirmed") return value === "true" ? "미확정" : "확정";
  return value;
}

function formatChangeLogTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 등급별 기본 진단비(원) — 진단사 정산(앱 정산내역)의 기준 금액
const BASE_FEE_BY_TIER: Record<string, number> = { general: 50000, certified: 60000, agent: 65000 };

// 발주사 청구 단가표(VAT포함) — store/settlement.tsx의 computeListPrice와 같은 값이어야 한다.
// 여기서는 "이 건은 지금 얼마로 청구되는 중인지"를 수정 모달에 보여주는 용도로만 쓴다.
// 실제 청구서 금액은 정산서(settlement.tsx)가 계산한다 — 이 값은 표시 전용이다.
const BILLING_BASE_PRICE = 77_000;
const BILLING_SEMI_REMOTE_OR_URGENT_PRICE = 97_000;
const BILLING_REMOTE_PRICE = 117_000;
const BILLING_EXPORT_VIDEO_SURCHARGE = 15_000;

function billingListPrice(b: {
  remoteTier?: 'semi_remote' | 'remote' | null;
  isUrgent?: boolean;
  isExportBooking?: boolean;
  bundleKey?: string | null;
  bundleSize?: number;
}): number {
  // 묶음 진단은 할증 없이 전 건 기본 단가 — settlement.tsx와 같은 기준.
  const inBundle = b.bundleKey != null && (b.bundleSize ?? 1) > 1;
  if (!inBundle && b.remoteTier === 'remote') return BILLING_REMOTE_PRICE;
  let base = BILLING_BASE_PRICE;
  if (!inBundle && (b.remoteTier === 'semi_remote' || b.isUrgent)) base = BILLING_SEMI_REMOTE_OR_URGENT_PRICE;
  if (b.isExportBooking) base += BILLING_EXPORT_VIDEO_SURCHARGE;
  return base;
}

interface IBooking {
  id: number;
  carNumber: string;
  carModel?: string | null;
  carSpecManufacturer?: string | null;
  carSpecModel?: string | null;
  carSpecBadge?: string | null;
  estPriceLow?: number | null;
  estPriceHigh?: number | null;
  estPriceDepLow?: number | null;
  estPriceDepHigh?: number | null;
  estPriceDepPct?: number | null;
  carOwner: string;
  dealerName: string;
  dealerContact?: string | null;
  listingUrl?: string | null;
  // 접수 때 매물 링크에서 받아둔 기록부·진단 (ListingReference가 그린다)
  listingData?: IListingData | null;
  contact: string;
  address: string;
  preferredDateTime: string;
  source?: string;
  // 상품 구분 — 비대면검차면 완료 리포트 알림톡이 고객이 아니라 딜러에게만 나간다.
  requestType?: 'PURCHASE_ESCORT' | 'REMOTE_INSPECTION' | null;
  status: 'PENDING' | 'ASSIGNED' | 'COMPLETED' | 'CANCELLED';
  carHash?: string | null;
  firstCompletedAt?: string | null;
  // 탁송 가능 여부 — 진단 현장에서 평가사가 앱으로 표시한다.
  // null은 "아직 확인 안 됨"이지 "탁송 가능"이 아니다.
  transportStatus?: 'AVAILABLE' | 'CONDITIONAL' | 'UNAVAILABLE' | null;
  transportReasons?: string[] | null;
  transportNote?: string | null;
  transportCheckedAt?: string | null;
  // 표에 끼워 넣는 월 구분줄 전용(실제 예약이 아님) — 이 값이 있으면 구분줄로 그린다.
  __monthLabel?: string;
  __monthCount?: number;
  adminMemo?: string;
  additionalMemo?: string | null; // 접수폼(간편신청/당근 등)에서 딜러가 직접 입력한 요청사항 원본
  assignedDriverId?: string | null;
  assignedDriverName?: string | null;
  cancelledByDriverAt?: string | null; // 진단사 취소로 재대기된 시각
  driverSeenAt?: string | null; // 배정된 진단사가 앱에서 이 건 상세를 처음 연 시각(자동배정 놓침 확인용)
  reviewRequestedAt?: string | null; // 리뷰 요청 SMS 발송 시각(건당 1회만 발송 가능)
  assignedAt?: string | null; // 현재 배정이 이뤄진 시각
  assignSource?: 'auto' | 'manual' | 'agent' | 'self' | null; // 현재 배정 경로
  assignedByAgentId?: string | null; // 이 건을 다른 평가사에게 지정 배정한 에이전트 id
  agentBonus?: number | null; // 에이전트 관리수당(원)
  agentBonusMemo?: string | null;
  companyBillingAmount?: number | null; // 발주사 청구액(VAT포함, 원) 직접입력 — 오지/수입차 등 예외건용
  // 단가에 "더" 붙이는 금액(VAT포함) — 주차비·톨비 같은 실비 재청구. 덮어쓰기가 아니라 더하기다.
  companyExtraCharge?: number | null;
  companyExtraChargeMemo?: string | null;
  transferredRegistrationUrl?: string | null; // 발주사가 직접 업로드하는 명의이전된 등록증 사진
  registrationSentToDealerAt?: string | null; // 딜러에게 등록증 SMS를 보낸 시각(건당 1회 제한)
  registrationSentToCustomerAt?: string | null; // 고객에게 등록증 SMS를 보낸 시각(건당 1회 제한)
  priceFollowupSentToDealerAt?: string | null; // 딜러에게 가격 재안내 문자를 보낸 시각(1회 제한)
  priceFollowupSentToCustomerAt?: string | null; // 차주에게 가격 재안내 문자를 보낸 시각(1회 제한)
  // 오더 기록 필드
  contractWriter?: string;
  vehicleTransferred?: boolean;
  contractConfirmed?: boolean; // 계약 상태 확인 여부(계약완료 확인/미확인)
  purchasePrice?: number | null; // 계약금+잔금 합계로 자동 계산됨
  contractDeposit?: number | null; // 계약금 (만원)
  contractBalance?: number | null; // 잔금 (만원)
  purchasePriceSeen?: boolean; // false면 새로 적힌 값(목록에서 빨간색), 클릭해서 확인하면 true
  contractDepositSeen?: boolean; // 계약금 전용 확인 여부 — purchasePriceSeen과 별개
  isOldDealerPurchase?: boolean;
  oldDealerFee?: number | null; // 구전 금액 (만원)
  oldDealerFeeSeen?: boolean;
  customerContact?: string | null; // 계약팀이 직접 확인·기록하는 차주(고객) 연락처
  // 진단사 정산(오지/준오지/긴급 추가금, 기타 비용, 클레임 차감) — 슈퍼관리자 전용
  remoteBonus?: number | null;
  extraFee?: number | null;
  extraFeeMemo?: string | null;
  claimDeduction?: number | null;
  isUrgent?: boolean; // 관리자가 "긴급·당일배정"으로 전체 브로드캐스트한 건
  // 접수는 받았지만 방문 일정이 확정되지 않은 건 — 신청 폼에서 "그 지역/시간엔 배정 불가"가
  // 뜬 상태로 접수된 것이다. status는 PENDING 그대로고, 이 표시만 다르다.
  // 발주사 계정은 상담 목록을 못 보기 때문에 여기(신청 목록)에 같이 뜨게 해둔 것이다.
  unconfirmed?: boolean;
  unconfirmedReason?: string | null;
  // /inspection(검차 신청 결제) 계좌이체 건 전용 — 입금 확인 전까지 자동배정/브로드캐스트 보류됨
  paymentMethod?: string | null;
  depositConfirmed?: boolean;
  // 접수 시점에 1회 계산되는 거리 진단(참고용 표시 전용, 배정 로직과 무관) — 관리자가
  // 오지/준오지 가격협상 여부, 긴급브로드캐스트 필요 여부를 판단하는 데 참고하는 뱃지
  nearestDriverKm?: number | null;
  remoteTier?: 'semi_remote' | 'remote' | null;
  // 묶음 진단 — 서버가 판정해서 내려준다(bookings.service.ts attachBundleInfo)
  bundleKey?: string | null;
  bundleSize?: number;
  urgentCandidate?: boolean;
  createdAt: ISO8601DateTime;
}

interface BookingListProps {
  /** SUPER_ADMIN이면 null, COMPANY_ADMIN이면 발주사 ID (예: 'anyone-motors') */
  companyFilter?: string | null;
  /**
   * 상태별 건수를 위로 올려보낸다 — 요약 바가 검색창 위에 있어서 형제 컴포넌트다.
   *
   * 요약 바가 직접 세지 않는 이유: 그러면 같은 전체 목록을 두 번 받게 된다.
   * 목록 API 는 페이징이 없어 전건을 통째로 내려주므로 두 번은 그냥 두 배다.
   */
  onCounts?: (counts: IBookingCounts) => void;
}

const BookingList = ({ companyFilter, onCounts }: BookingListProps) => {
  const { data: session } = useSession();
  const router = useRouter();
  const [data, setData] = useState<IBooking[]>([]);
  const [drivers, setDrivers] = useState<IDriver[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [reportOnly, setReportOnly] = useState(false);
  const [purchasePriceOnly, setPurchasePriceOnly] = useState(false);
  // 컬럼 순서는 사람마다 보는 방식이 달라서 각자 바꿔 쓸 수 있게 한다.
  // 계정별로 이 브라우저에 저장한다(서버에 안 올리므로 PC를 바꾸면 기본 순서로 시작).
  const [columnOrder, setColumnOrder] = useState<string[] | null>(null);
  const dragColKeyRef = useRef<string | null>(null);
  // 컬럼 제목을 눌러 정렬을 켰는지 — 켜져 있으면 월 구분줄을 빼고(같이 정렬돼 뒤섞인다)
  // 기본 정렬("미배정 먼저 → 임박순")도 antd가 덮어쓴다.
  const [isColumnSorted, setIsColumnSorted] = useState(false);
  // 끌고 있는 컬럼과, 지금 놓으면 어디로 들어가는지(왼쪽/오른쪽) — 헤더에 선으로 표시한다
  const [draggingColKey, setDraggingColKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ key: string; side: 'left' | 'right' } | null>(null);
  const columnOrderStorageKey = `booking-column-order:${session?.user?.login ?? 'guest'}`;
  // 숨긴 열 — 29개가 넘어서 쓰는 사람마다 필요한 칸이 다르다. 순서와 같은 방식으로 계정별 저장.
  const [hiddenCols, setHiddenCols] = useState<string[]>([]);
  const hiddenColsStorageKey = `booking-hidden-columns:${session?.user?.login ?? 'guest'}`;
  // 페이지당 건수도 기억한다 — 200건으로 바꿔 놔도 새로고침하면 50으로 돌아가 매번 다시 눌렀다.
  const [pageSize, setPageSize] = useState(50);
  const pageSizeStorageKey = `booking-page-size:${session?.user?.login ?? 'guest'}`;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(columnOrderStorageKey);
      setColumnOrder(saved ? JSON.parse(saved) : null);
    } catch {
      setColumnOrder(null);
    }
  }, [columnOrderStorageKey]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(hiddenColsStorageKey);
      const parsed = saved ? JSON.parse(saved) : [];
      setHiddenCols(Array.isArray(parsed) ? parsed.map(String) : []);
    } catch {
      setHiddenCols([]);
    }
  }, [hiddenColsStorageKey]);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(pageSizeStorageKey));
      // 저장된 값이 선택지에 없으면 무시한다 — 손으로 고친 값이 들어와도 표가 깨지지 않게.
      if ([20, 50, 100, 200].includes(saved)) setPageSize(saved);
    } catch {}
  }, [pageSizeStorageKey]);

  // 끌어다 놓은 컬럼을 표시된 자리(대상 컬럼의 왼쪽/오른쪽)로 옮긴다.
  const moveColumn = (fromKey: string, toKey: string, side: 'left' | 'right', currentKeys: string[]) => {
    if (!fromKey || fromKey === toKey) return;
    const next = [...currentKeys];
    const from = next.indexOf(fromKey);
    if (from === -1) return;
    next.splice(from, 1); // 먼저 빼고 나서 대상 위치를 다시 찾아야 자리가 한 칸씩 밀리지 않는다
    const to = next.indexOf(toKey);
    if (to === -1) return;
    next.splice(side === 'left' ? to : to + 1, 0, fromKey);
    // currentKeys 는 "지금 보이는 열"뿐이다 — 숨긴 열을 그냥 두면 저장된 순서에서 빠져
    // 다시 켰을 때 맨 오른쪽으로 튄다. 원래 자리에 도로 끼워 넣는다.
    const prevOrder = columnOrder && columnOrder.length > 0 ? columnOrder : null;
    if (prevOrder) {
      prevOrder.forEach((key, idx) => {
        if (!hiddenCols.includes(key)) return;
        if (next.includes(key)) return;
        next.splice(Math.min(idx, next.length), 0, key);
      });
    }
    setColumnOrder(next);
    try {
      localStorage.setItem(columnOrderStorageKey, JSON.stringify(next));
    } catch {
      // 저장이 막힌 브라우저(사생활 보호 모드 등)에서도 이번 화면에서는 그대로 쓰게 둔다
    }
  };

  const resetColumnOrder = () => {
    setColumnOrder(null);
    try {
      localStorage.removeItem(columnOrderStorageKey);
    } catch {}
  };

  const toggleColumn = (key: string, show: boolean) => {
    const next = show ? hiddenCols.filter(k => k !== key) : [...hiddenCols.filter(k => k !== key), key];
    setHiddenCols(next);
    try {
      localStorage.setItem(hiddenColsStorageKey, JSON.stringify(next));
    } catch {}
  };

  const resetHiddenCols = () => {
    setHiddenCols([]);
    try {
      localStorage.removeItem(hiddenColsStorageKey);
    } catch {}
  };

  // 월 단위로 끊어 본다 — 달을 고르거나(기본: 이번 달) "전체 기간"을 켜서 다 본다.
  // 캘린더는 달력 한 장이 곧 한 달이라 전체 기간 개념이 없다(그땐 체크박스를 잠근다).
  const [selectedMonth, setSelectedMonth] = useState<dayjs.Dayjs>(dayjs());
  // 홈 화면 카드("대기중 10", "오늘 2")처럼 조건을 들고 들어온 경우엔 이번 달로 좁히면
  // 지난달 건이 빠져서 숫자가 안 맞는다 — 조건이 있으면 전체 기간으로 연다.
  const [allPeriod, setAllPeriod] = useState(false);
  const appliedUrlFilterRef = useRef(false);
  useEffect(() => {
    if (!router.isReady || appliedUrlFilterRef.current) return;
    appliedUrlFilterRef.current = true;
    const { status, dateStart, searchText, contractWriterMissing, registrationPending } = router.query;
    if (status || dateStart || searchText || contractWriterMissing || registrationPending) {
      setAllPeriod(true);
    }
  }, [router.isReady, router.query]);
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  // 캘린더에서 날짜를 눌렀는지 — 누른 날의 전체 목록을 달력 아래에 펼친다
  const [selectedDayPicked, setSelectedDayPicked] = useState(false);
  const monthFilter = allPeriod && viewMode === 'list' ? 'all' : selectedMonth.format('YYYY-MM');
  // bookingId → storeItemId (스마트옥션 매물로 이미 등록됐는지 확인용)
  const [storeItemMap, setStoreItemMap] = useState<Record<number, string>>({});

  // --- 진단사/매니저 수정 요청 모달 ---
  const [requestTarget, setRequestTarget] = useState<IBooking | null>(null);
  const [requestCategory, setRequestCategory] = useState<string | undefined>(undefined);
  const [requestMessage, setRequestMessage] = useState("");
  const [requestRecipientId, setRequestRecipientId] = useState<number | undefined>(undefined);
  const [requesting, setRequesting] = useState(false);

  // --- 상세/수정 모달 상태 ---
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBooking, setEditingBooking] = useState<IBooking | null>(null);
  const [tempMemo, setTempMemo] = useState("");
  const [tempStatus, setTempStatus] = useState<IBooking['status']>('PENDING');
  // 간편신청(B2B)에서 "미정"으로 접수된 차량번호/차주 성함을 나중에 알게 되면 채워넣는 용도
  const [tempCarNumber, setTempCarNumber] = useState("");
  const [tempCarOwner, setTempCarOwner] = useState("");
  const [tempCarModel, setTempCarModel] = useState("");
  // 배정 전에 접수 정보(딜러이름/딜러번호/주소)가 잘못 들어온 경우 바로잡기 위한 용도
  const [tempRequestType, setTempRequestType] = useState<'PURCHASE_ESCORT' | 'REMOTE_INSPECTION' | null>(null);
  const [tempDealerName, setTempDealerName] = useState("");
  const [tempContact, setTempContact] = useState("");
  const [tempAddress, setTempAddress] = useState("");
  const [selectedDriver, setSelectedDriver] = useState<{ id: string, name: string } | null>(null);
  // 상세 모달에서 "가까운 진단사" 칩으로 보여줄 후보 (예약 주소 기준 거리순)
  const [nearbyDrivers, setNearbyDrivers] = useState<INearbyDriver[]>([]);
  const [loadingNearby, setLoadingNearby] = useState(false);
  // 처리 이력 — 누가 언제 상태·배정·일정을 바꿨는지. 예약마다 다르니 모달 열 때 받는다.
  const [changeLogs, setChangeLogs] = useState<IChangeLog[]>([]);
  const [loadingChangeLogs, setLoadingChangeLogs] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [confirmingDeposit, setConfirmingDeposit] = useState(false);
  const [retryingAutoAssign, setRetryingAutoAssign] = useState(false);

  // 오더 기록 필드 상태
  const [tempContractWriter, setTempContractWriter] = useState("");
  const [tempVehicleTransferred, setTempVehicleTransferred] = useState(false);
  const [tempContractConfirmed, setTempContractConfirmed] = useState(false);
  const [tempContractDeposit, setTempContractDeposit] = useState<number | null>(null);
  const [tempContractBalance, setTempContractBalance] = useState<number | null>(null);
  const [tempOldDealerFee, setTempOldDealerFee] = useState<number | null>(null);
  const [tempCustomerContact, setTempCustomerContact] = useState("");
  // 진단 시작시간(방문예정) 수정 — 재배정/자동배정 로직에 영향을 주는 값이라 슈퍼관리자만 변경 가능
  const [tempPreferredDateTime, setTempPreferredDateTime] = useState("");

  // --- 진단일시 테이블 인라인 편집(모달 안 열고 셀에서 바로 수정) ---
  const [inlineEditingId, setInlineEditingId] = useState<number | null>(null);
  const [inlineDateTimeValue, setInlineDateTimeValue] = useState("");
  const [savingInlineDateTime, setSavingInlineDateTime] = useState(false);

  // 진단사 정산(오지/준오지/긴급 추가금, 기타 비용, 클레임 차감) — 슈퍼관리자 전용
  const [tempRemoteBonus, setTempRemoteBonus] = useState<number | null>(null);
  const [tempExtraFee, setTempExtraFee] = useState<number | null>(null);
  const [tempExtraFeeMemo, setTempExtraFeeMemo] = useState("");
  const [tempClaimDeduction, setTempClaimDeduction] = useState<number | null>(null);
  const [tempAgentBonus, setTempAgentBonus] = useState<number | null>(null);
  const [tempAgentBonusMemo, setTempAgentBonusMemo] = useState("");
  // 발주사 청구액(VAT포함, 원) 직접입력 — 오지/수입차 등 단가표에 고정값이 없는 예외건용.
  // 기본/준오지/긴급은 정산서(settlement.tsx)에서 고정 단가로 자동계산되므로 평소엔 비워둔다.
  const [tempCompanyBillingAmount, setTempCompanyBillingAmount] = useState<number | null>(null);
  // "발주사 청구액"은 단가를 통째로 바꾸는 칸이라, 4,500원을 더 받으려면 77,000+4,500을
  // 손으로 계산해 81,500을 적어야 했다. 그래서 더하는 칸을 따로 뒀다 — 적은 금액이 그대로 붙는다.
  const [tempCompanyExtraCharge, setTempCompanyExtraCharge] = useState<number | null>(null);
  const [tempCompanyExtraChargeMemo, setTempCompanyExtraChargeMemo] = useState("");

  // 주소 수정 — 접수 페이지(/inspection 등)와 동일하게 카카오 키워드검색으로.
  // 평소엔 접혀있다가(현재 주소만 텍스트로 표시) "변경" 눌렀을 때만 검색창이 펼쳐지게 해서
  // 모달이 불필요하게 커지지 않도록 함.
  const [isEditingAddress, setIsEditingAddress] = useState(false);
  const [placeQuery, setPlaceQuery] = useState("");
  const [placeResults, setPlaceResults] = useState<{ name: string; address: string }[]>([]);
  const [showPlaceResults, setShowPlaceResults] = useState(false);
  const [searchingPlace, setSearchingPlace] = useState(false);

  const searchPlace = async () => {
    if (!placeQuery.trim()) return;
    setSearchingPlace(true);
    try {
      const res = await fetch(
        `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(placeQuery)}`,
        { headers: { Authorization: 'KakaoAK 5d73c6482159874735a29becf6849e11' } },
      );
      const data = await res.json();
      const docs = (data?.documents ?? []).slice(0, 8).map((d: any) => ({
        name: d.place_name as string,
        address: (d.road_address_name || d.address_name) as string,
      }));
      setPlaceResults(docs);
      setShowPlaceResults(true);
    } catch {
      message.error('위치 검색 중 오류가 발생했습니다.');
    } finally {
      setSearchingPlace(false);
    }
  };

  const selectPlace = (p: { name: string; address: string }) => {
    setTempAddress(p.name ? `${p.address} (${p.name})` : p.address);
    setIsEditingAddress(false);
    setShowPlaceResults(false);
    setPlaceQuery("");
  };

  const API_BASE = process.env.NEXT_PUBLIC_API_ENDPOINT || 'http://localhost:4000/api/v1';

  // 세션에서 company 결정 (props 우선, 없으면 세션 기반)
  const effectiveCompany = companyFilter !== undefined ? companyFilter : (session?.user?.company ?? null);

  // 1. 신청 목록 가져오기 (발주사 필터 적용)
  // silent=true면 로딩 스피너도, 실패 토스트도 안 띄운다 — 15초마다 도는 자동 갱신용.
  // (자동 갱신 때마다 표가 깜빡이거나 네트워크가 잠깐 끊겼다고 에러창이 뜨면 업무에 방해됨)
  const fetchBookings = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const url = new URL(`${API_BASE}/external/request/list`);
      if (effectiveCompany) {
        url.searchParams.set('source', effectiveCompany);
      } else {
        // 전체(슈퍼관리자) 목록은 자체 신청(self-) 건도 기존처럼 같이 보여야 함 —
        // /list 기본값은 자체 신청을 제외하도록 바뀌어서 명시적으로 포함 요청
        url.searchParams.set('includeSelf', 'true');
      }
      const response = await fetch(url.toString());
      if (!response.ok) throw new Error();
      const result = await response.json();
      setData(result);
    } catch (err) {
      if (!silent) message.error("신청 목록 로드 실패");
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [API_BASE, effectiveCompany]);

  // 2. 진단사 목록 가져오기
  const fetchDrivers = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE}/drivers`);
      const result = await response.json();
      setDrivers(Array.isArray(result) ? result : []);
    } catch (err) {
      console.error("진단사 로드 실패", err);
    }
  }, [API_BASE]);

  // 3. 스마트옥션 매물 등록 여부 확인용 (bookingId → storeItemId)
  const fetchStoreItemMap = useCallback(async () => {
    try {
      const res = await fetch(`${CAVIOR_BASE}/api/admin/store-items`, { headers: INTERNAL_HEADERS });
      const items = res.ok ? await res.json() : [];
      const map: Record<number, string> = {};
      (Array.isArray(items) ? items : []).forEach((item: { bookingId?: number; id: string }) => {
        if (item.bookingId) map[item.bookingId] = item.id;
      });
      setStoreItemMap(map);
    } catch {
      // 매물 등록 상태 확인 실패해도 예약 목록 자체는 정상 표시
    }
  }, []);

  useEffect(() => {
    fetchBookings();
    fetchDrivers();
    // 스마트옥션 매물 컬럼은 슈퍼 관리자 뷰에서만 보이므로, 발주사 스코프 뷰에서는
    // 매물 조회 자체를 스킵 — 불필요한 API 호출과 store-items 데이터 노출을 줄임
    if (!effectiveCompany) fetchStoreItemMap();
  }, [fetchBookings, fetchDrivers, fetchStoreItemMap, effectiveCompany]);

  // 진단사 배정·진단일시 변경은 앱이나 다른 관리자 화면에서도 일어나는데, 지금까지는
  // 새로고침을 눌러야만 보였다 — 15초마다 조용히 다시 불러온다.
  // 상세 모달이나 셀 안에서 수정 중일 때는 건너뛴다(입력하던 값이 덮여 사라지지 않게).
  // 다른 탭을 보고 있을 때도 건너뛰고, 탭으로 돌아오면 바로 한 번 당겨온다.
  useEffect(() => {
    const canRefresh = () => !document.hidden && !isModalOpen && inlineEditingId === null;
    const timer = setInterval(() => {
      if (canRefresh()) fetchBookings(true);
    }, 15000);
    const onFocus = () => {
      if (canRefresh()) fetchBookings(true);
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [fetchBookings, isModalOpen, inlineEditingId]);

  // --- 자동차등록증 원본 확인 (대시보드 로그인 계정만 — 공개 리포트 페이지엔 개인정보 보호를 위해 안 올림) ---
  const [loadingRegId, setLoadingRegId] = useState<number | null>(null);
  const handleViewRegistration = async (record: IBooking) => {
    setLoadingRegId(record.id);
    try {
      const res = await fetch(`${API_BASE}/external/inspection/report/${record.id}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      const url = data?.images?.registration?.[0];
      if (!url) {
        message.warning('등록증 사진이 없습니다.');
        return;
      }
      window.open(url, '_blank');
    } catch {
      message.error('등록증 조회 실패');
    } finally {
      setLoadingRegId(null);
    }
  };

  // --- 명의이전 등록증 전송 모달(애니원모터스 전용) — 수정요청 모달과 동일한 흐름:
  // 버튼 클릭 → 모달에서 사진 선택(미리보기) + 전송 대상(딜러/고객) 체크 + 번호 확인 → 보내기 ---
  // 대상별로 건당 1회만 전송 가능 — 이미 보낸 대상은 체크박스가 자동으로 꺼진다.
  // 둘 다 선택하지 않고 사진만 새로 올리면 SMS 없이 사진만 교체된다(잘못 올린 등록증 정정용 —
  // 이미 보낸 단축링크가 새 사진으로 그대로 반영되므로 재전송할 필요가 없다).
  const [registrationTarget, setRegistrationTarget] = useState<IBooking | null>(null);
  const [registrationFile, setRegistrationFile] = useState<File | null>(null);
  const [registrationPreview, setRegistrationPreview] = useState<string | null>(null);
  const [isDraggingRegistration, setIsDraggingRegistration] = useState(false);
  const registrationFileInputRef = useRef<HTMLInputElement>(null);
  const [registrationMessage, setRegistrationMessage] = useState("이전된 차량등록증을 보내드립니다.");
  const [sendToDealer, setSendToDealer] = useState(false);
  const [sendToCustomer, setSendToCustomer] = useState(false);
  const [dealerPhone, setDealerPhone] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [uploadingRegistration, setUploadingRegistration] = useState(false);

  // --- 계약서 미작성 건 가격 재안내 문자 (애니원모터스 전용) ---
  // 이전등록증 전송과 같은 방식: 딜러/차주를 골라 대상별 1회만, 건당 50원 과금 장부 기록.
  // 미리보기 문구는 서버 bookings.service.ts의 PRICE_FOLLOWUP_MESSAGES와 같아야 한다
  // (실제 발송은 서버에 고정된 문구로 나가서 여기서 바꿔 보낼 수는 없다).
  const PRICE_FOLLOWUP_PREVIEW = [
    '안녕하세요, 고객님. 애니원모터스 대표 유진욱입니다. (010-7370-9569)',
    '',
    '지난번 검차 진행했던 차량 관련해서 편하게 의견 여쭙고자 연락드렸습니다.',
    '',
    '혹시 제가 제시해 드린 금액이 기대에 못 미치셨거나 조금 아쉬우셨을까요?',
    '',
    '검차량이 많다 보니 사고 이력이나 누유, 예상 수리비 산정 과정에서 시각 차이가 있었을 수 있습니다. 말씀해 주시는 부분은 꼼꼼히 다시 검토해 보고, 가격적인 부분도 조금이라도 더 올려서 차주님 기준에 최대한 맞춰보겠습니다.',
    '',
    '부담 갖지 마시고 편하게 의견 남겨주시면 감사하겠습니다.',
  ];
  const [followupTarget, setFollowupTarget] = useState<IBooking | null>(null);
  const [followupToDealer, setFollowupToDealer] = useState(false);
  const [followupToCustomer, setFollowupToCustomer] = useState(false);
  const [followupDealerPhone, setFollowupDealerPhone] = useState("");
  const [followupCustomerPhone, setFollowupCustomerPhone] = useState("");
  const [sendingFollowup, setSendingFollowup] = useState(false);

  const openFollowupModal = (record: IBooking) => {
    setFollowupTarget(record);
    // 실수로 대표 명의 문자가 나가지 않게 체크는 항상 꺼둔 채로 시작한다(등록증 전송과 동일)
    setFollowupToDealer(false);
    setFollowupToCustomer(false);
    setFollowupDealerPhone(record.contact || "");
    setFollowupCustomerPhone(record.customerContact || "");
  };

  const handleSendFollowup = async () => {
    if (!followupTarget) return;
    setSendingFollowup(true);
    try {
      const res = await fetch(`${API_BASE}/external/request/${followupTarget.id}/price-followup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sendToDealer: followupToDealer,
          sendToCustomer: followupToCustomer,
          dealerPhone: followupDealerPhone,
          customerPhone: followupCustomerPhone,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || '발송에 실패했습니다.');
      const failures: string[] = data?.sendFailures || [];
      if (failures.length > 0) message.error(`일부 전송에 실패했습니다 — ${failures.join(' / ')}`);
      else message.success('가격 재안내 문자를 보냈습니다.');
      setFollowupTarget(null);
      fetchBookings();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '발송에 실패했습니다.');
    } finally {
      setSendingFollowup(false);
    }
  };

  const confirmSendFollowup = () => {
    const count = Number(followupToDealer) + Number(followupToCustomer);
    Modal.confirm({
      title: '가격 재안내 문자를 보낼까요?',
      content: `${count}명에게 발송됩니다 (건당 50원, VAT 포함). 대상별로 한 번만 보낼 수 있어요.`,
      okText: '보내기',
      cancelText: '취소',
      onOk: handleSendFollowup,
    });
  };

  const openRegistrationModal = (record: IBooking) => {
    setRegistrationTarget(record);
    setRegistrationFile(null);
    setRegistrationPreview(null);
    setRegistrationMessage("이전된 차량등록증을 보내드립니다.");
    // 사무장님은 사진만 저장하고 전송은 담당자가 따로 하는 흐름이라, 열었을 때 체크박스를
    // 자동으로 켜두면 실수로 SMS가 나갈 수 있음 — 기본은 항상 꺼둔 채로 시작한다.
    setSendToDealer(false);
    setSendToCustomer(false);
    setDealerPhone(record.contact || "");
    setCustomerPhone(record.customerContact || "");
  };

  // 사진을 선택하는 즉시 SMS 전송 여부와 무관하게 바로 저장한다 — "올리기만 하고 창을
  // 닫아도 사라진다"는 문제를 막기 위해, 전송 확인 절차(OK 버튼→Modal.confirm)를 기다리지
  // 않고 선택 시점에 조용히 저장부터 해둔다. 이후 "보내기"는 이미 저장된 사진으로 SMS만 보냄.
  const handleSelectRegistrationFile = async (file: File) => {
    setRegistrationFile(file);
    setRegistrationPreview(URL.createObjectURL(file));
    if (!registrationTarget) return;
    setUploadingRegistration(true);
    try {
      const form = new FormData();
      form.append('photo', file);
      form.append('sendToDealer', 'false');
      form.append('sendToCustomer', 'false');
      const res = await fetch(`${API_BASE}/external/request/${registrationTarget.id}/transferred-registration`, {
        method: 'POST',
        body: form,
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      // 둘 다 미전송(sendToDealer/Customer=false)일 때 백엔드는 저장된 Booking을 그대로 반환함
      const savedUrl: string | undefined = data?.transferredRegistrationUrl;
      setRegistrationTarget(prev => prev && savedUrl ? { ...prev, transferredRegistrationUrl: savedUrl } : prev);
      message.success('사진을 저장했습니다.');
      fetchBookings();
      // 메뉴의 "등록증 전송 대기" 숫자를 바로 다시 세게 한다
      window.dispatchEvent(new Event('cavior:registration-changed'));
    } catch {
      message.error('사진 저장에 실패했습니다.');
    } finally {
      setUploadingRegistration(false);
    }
  };

  // 실제 전송 전, 선택한 대상만큼 비용이 나간다는 걸 한 번 더 확인시키고
  // 여기서 취소하면(Cancel) 업로드 자체가 실행되지 않도록 함
  const confirmSendRegistration = () => {
    if (!registrationTarget?.transferredRegistrationUrl && !registrationFile) return;
    if (!sendToDealer && !sendToCustomer) return; // 사진 저장은 선택 즉시 이미 끝남 — 여기는 전송 전용
    const count = (sendToDealer ? 1 : 0) + (sendToCustomer ? 1 : 0);
    const content = `${[sendToDealer && '딜러', sendToCustomer && '고객'].filter(Boolean).join(', ')}에게 SMS가 발송되어 총 ${count * 50}원(건당 50원, VAT 포함)의 비용이 청구됩니다. 계속하시겠습니까?`;
    Modal.confirm({
      title: '등록증 전송 안내',
      content,
      okText: '보내기',
      cancelText: '취소',
      onOk: handleSendRegistration,
    });
  };

  const handleSendRegistration = async () => {
    if (!registrationTarget || (!registrationFile && !registrationTarget.transferredRegistrationUrl)) return;
    setUploadingRegistration(true);
    try {
      const form = new FormData();
      if (registrationFile) form.append('photo', registrationFile);
      form.append('message', registrationMessage);
      form.append('sendToDealer', String(sendToDealer));
      form.append('sendToCustomer', String(sendToCustomer));
      form.append('dealerPhone', dealerPhone);
      form.append('customerPhone', customerPhone);
      const res = await fetch(`${API_BASE}/external/request/${registrationTarget.id}/transferred-registration`, {
        method: 'POST',
        body: form,
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      const failures: string[] = data?.sendFailures || [];
      if (!sendToDealer && !sendToCustomer) {
        message.success('사진을 교체했습니다.');
      } else if (failures.length > 0) {
        message.error(`일부 전송에 실패했습니다 — ${failures.join(' / ')}`);
      } else {
        message.success('등록증을 보냈습니다.');
      }
      setRegistrationTarget(null);
      fetchBookings();
      // 보낸 건은 전송 대기에서 빠지므로 메뉴 숫자를 바로 줄인다
      window.dispatchEvent(new Event('cavior:registration-changed'));
    } catch {
      message.error('업로드 중 오류가 발생했습니다.');
    } finally {
      setUploadingRegistration(false);
    }
  };

  // --- 진단사/매니저 수정 요청 (SMS) ---
  const openRequestModal = (record: IBooking) => {
    setRequestTarget(record);
    setRequestCategory(undefined);
    setRequestMessage("");
    // 기본값: 원래 배정된 진단사. 필요하면 매니저 등 다른 대상으로 바꿀 수 있음
    // assignedDriverId에는 drivers.id가 문자열로 들어간다(accountId 아님) — 여기서
    // accountId와 비교하고 있어서 기본 수신자가 한 번도 안 잡혔다.
    const assigned = drivers.find(d => String(d.id) === String(record.assignedDriverId));
    setRequestRecipientId(assigned?.id);
  };

  const handleSendRequest = async () => {
    if (!requestTarget) return;
    if (!requestRecipientId) { message.warning('받는 사람(진단사/매니저)을 선택해주세요.'); return; }
    setRequesting(true);
    try {
      const res = await fetch(`${API_BASE}/external/inspection/${requestTarget.id}/request-update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...INTERNAL_HEADERS },
        body: JSON.stringify({ message: requestMessage, category: requestCategory, recipientDriverId: requestRecipientId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || '요청 실패');
      message.success(`${data.driverName ?? '담당자'}에게 수정 요청 SMS를 보냈습니다.`);
      setRequestTarget(null);
    } catch (e: any) {
      message.error(e.message || '수정 요청 중 오류가 발생했습니다.');
    } finally {
      setRequesting(false);
    }
  };

  // 자체접수(source가 "self-{company}") ↔ 정상접수 전환 — source만 부분 수정
  const handleToggleSource = async (booking: IBooking) => {
    const isSelf = !!booking.source?.startsWith('self-');
    const nextSource = isSelf ? booking.source!.slice(5) : `self-${booking.source}`;
    try {
      await fetch(`${API_BASE}/external/request/${booking.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: nextSource })
      });
      message.success(isSelf ? "정상접수로 전환되었습니다." : "자체접수(외주)로 전환되었습니다.");
      setEditingBooking(prev => prev ? { ...prev, source: nextSource } : prev);
      fetchBookings();
    } catch (e) {
      message.error("전환 중 오류 발생");
    }
  };

  // --- 모달 열기 ---
  const openModal = (record: IBooking) => {
    setEditingBooking(record);
    setTempMemo(record.adminMemo || "");
    setTempStatus(record.status);
    setTempCarNumber(record.carNumber || "");
    setTempCarOwner(record.carOwner || "");
    setTempCarModel(record.carModel || "");
    setTempRequestType(record.requestType ?? null);
    setTempDealerName(record.dealerName || "");
    setTempContact(record.contact || "");
    setTempAddress(record.address || "");
    setIsEditingAddress(false);
    setPlaceQuery("");
    setShowPlaceResults(false);
    setSelectedDriver(record.assignedDriverId ? { id: String(record.assignedDriverId), name: record.assignedDriverName || "" } : null);
    // 가까운 진단사 후보 — 주소 기준이라 예약마다 다르다. 모달을 열 때 그 건으로 다시 받는다.
    setNearbyDrivers([]);
    setLoadingNearby(true);
    fetch(`${API_BASE}/external/request/${record.id}/nearby-drivers`)
      .then(r => (r.ok ? r.json() : []))
      .then(list => setNearbyDrivers(Array.isArray(list) ? list : []))
      .catch(() => setNearbyDrivers([]))
      .finally(() => setLoadingNearby(false));
    // 처리 이력 — 배정이 조용히 바뀌었을 때 추적할 수 있는 유일한 기록이다.
    setChangeLogs([]);
    setLoadingChangeLogs(true);
    fetch(`${API_BASE}/external/request/${record.id}/change-logs`)
      .then(r => (r.ok ? r.json() : []))
      .then(list => setChangeLogs(Array.isArray(list) ? list : []))
      .catch(() => setChangeLogs([]))
      .finally(() => setLoadingChangeLogs(false));
    setTempContractWriter(record.contractWriter || "");
    setTempVehicleTransferred(record.vehicleTransferred ?? false);
    setTempContractConfirmed(record.contractConfirmed ?? false);
    setTempContractDeposit(record.contractDeposit ?? null);
    setTempContractBalance(record.contractBalance ?? null);
    setTempOldDealerFee(record.oldDealerFee ?? null);
    setTempCustomerContact(record.customerContact || "");
    // 개인거래 등 일부 소스는 "YYYY-MM-DDTHH:mm" 형식으로 저장되어 있어 편집창에서도 통일해서 보여줌
    setTempPreferredDateTime((record.preferredDateTime || "").replace('T', ' '));
    // 오지/준오지/긴급 추가금은 아직 값이 없으면(처음 여는 경우) 기본 제안값을 미리 채워준다 —
    // 관리자가 그대로 저장하거나 수정할 수 있음. 이미 값이 저장돼 있으면 그 값 그대로 사용.
    // 오지·준오지·긴급 추가금 제안값 — 등급별로 다르다(일반은 +1만/+2만, 인증·에이전트는
    // 규정표 기준 +13,000/+25,000). settlement.tsx의 BONUS_BY_TIER, 앱 정산내역의
    // effectiveRemoteBonus와 반드시 같은 값이어야 세 화면 금액이 어긋나지 않는다.
    const bonusTier = drivers.find(d => String(d.id) === String(record.assignedDriverId))?.tier ?? 'general';
    const bonusRate = bonusTier === 'general'
      ? { semiRemote: 10000, remote: 20000, urgent: 10000 }
      : { semiRemote: 13000, remote: 25000, urgent: 13000 };
    // 묶음 건에는 오지/긴급 추가금을 붙이지 않는다(settlement.tsx의 effectiveRemoteBonus와
    // 같은 기준). 관리자가 직접 금액을 넣으면 그건 그대로 존중된다.
    const inBundle = record.bundleKey != null && (record.bundleSize ?? 1) > 1;
    const defaultRemoteBonus = inBundle ? 0 :
      (record.remoteTier === 'remote' ? bonusRate.remote : record.remoteTier === 'semi_remote' ? bonusRate.semiRemote : 0) +
      (record.isUrgent ? bonusRate.urgent : 0);
    setTempRemoteBonus(record.remoteBonus ?? (defaultRemoteBonus > 0 ? defaultRemoteBonus : null));
    setTempExtraFee(record.extraFee ?? null);
    setTempExtraFeeMemo(record.extraFeeMemo || "");
    setTempClaimDeduction(record.claimDeduction ?? null);
    // 에이전트 관리수당 — 에이전트가 지정 배정한 건(assignedByAgentId)만 해당. 배정 대상
    // 평가사 등급 기준 기본 제안값(일반 +1만원/진단평가사 +5천원)을 채워주되, 라운딩 이관
    // 등 등급으로 자동 판단이 안 되는 경우는 관리자가 직접 금액/메모를 입력한다.
    if (record.assignedByAgentId) {
      const assignedTier = drivers.find(d => String(d.id) === String(record.assignedDriverId))?.tier;
      const defaultAgentBonus = assignedTier === 'general' ? 10000 : assignedTier === 'certified' ? 5000 : null;
      setTempAgentBonus(record.agentBonus ?? defaultAgentBonus);
    } else {
      setTempAgentBonus(record.agentBonus ?? null);
    }
    setTempAgentBonusMemo(record.agentBonusMemo || "");
    setTempCompanyBillingAmount(record.companyBillingAmount ?? null);
    setTempCompanyExtraCharge(record.companyExtraCharge ?? null);
    setTempCompanyExtraChargeMemo(record.companyExtraChargeMemo || "");
    setIsModalOpen(true);
  };

  // --- 진단일시 테이블 인라인 편집 — 모달 안 열고 셀에서 바로 더블클릭→입력→저장 ---
  // 슈퍼관리자는 기존대로 항상 가능. 애니원 등 발주사 관리자는 진단평가사가 이미 배정된
  // 건만 가능(배정 전 건은 자동배정 매칭에 영향 줄 수 있어 제외) — 백엔드 PATCH .../status는
  // preferredDateTime만 단독으로 보내면 재배정/거리뱃지 재계산 등 다른 로직을 안 건드림.
  const canEditPreferredDateTime = (record: IBooking) => isSuperAdminView || !!record.assignedDriverId;

  const startInlineDateTimeEdit = (record: IBooking) => {
    if (!canEditPreferredDateTime(record)) return;
    setInlineEditingId(record.id);
    setInlineDateTimeValue((record.preferredDateTime || "").replace('T', ' '));
  };

  const saveInlineDateTime = async (record: IBooking) => {
    const value = inlineDateTimeValue.trim();
    if (!value || value === (record.preferredDateTime || "").replace('T', ' ')) {
      setInlineEditingId(null);
      return;
    }
    setSavingInlineDateTime(true);
    try {
      await fetch(`${API_BASE}/external/request/${record.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferredDateTime: value }),
      });
      message.success("진단일시가 변경되었습니다.");
      setInlineEditingId(null);
      fetchBookings();
    } catch {
      message.error("저장 중 오류가 발생했습니다.");
    } finally {
      setSavingInlineDateTime(false);
    }
  };

  // --- 예약 취소 (상세 모달 전용) ---
  // 상태 셀렉트에서도 "취소"를 고를 수 있지만 그건 다른 수정과 같이 저장돼서, 왜 취소했는지가
  // 안 남는다. 여기선 사유를 받아서 취소 로그에 관리자 아이디와 함께 남긴다.
  const [cancelReasonInput, setCancelReasonInput] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const handleAdminCancel = async () => {
    if (!editingBooking) return;
    setCancelling(true);
    try {
      const res = await fetch(`${API_BASE}/external/request/${editingBooking.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "CANCELLED",
          adminLogin: session?.user?.login,
          cancelReason: cancelReasonInput.trim() || "관리자 취소",
        }),
      });
      if (!res.ok) throw new Error();
      message.success("예약을 취소했습니다.");
      setIsModalOpen(false);
      setCancelReasonInput("");
      fetchBookings();
    } catch {
      message.error("취소 처리 중 오류가 발생했습니다.");
    } finally {
      setCancelling(false);
    }
  };

  // 자체접수(source가 "self-")는 "외주 처리 가능"으로 지정된 평가사만 앱에서 볼 수 있다 —
  // 백엔드 findAll()이 self- 건을 목록 응답에서 걸러내고(source 파라미터 없이 부를 때),
  // 앱은 canHandleOutsourced인 평가사만 includeSelf=true로 요청한다.
  // 지정 안 된 평가사에게 배정하면 DB에는 정상 저장되고 이 화면에도 "배정됨"으로 보이지만
  // 그 평가사 앱에는 아무것도 뜨지 않는다 — 배정된 줄 알고 진단일이 지나도록 방치된다
  // (2026-11, self-anyone-motors 수동배정 4건이 전부 이렇게 미확인으로 멈춰 있었다).
  // 그래서 "조용히 저장되는" 길을 막는다.
  const isSelfSource = (src?: string | null) => !!src?.startsWith('self-');
  const driverById = (driverId?: string | null) =>
    drivers.find(d => String(d.id) === String(driverId));
  const canHandleSelf = (driverId?: string | null) => !!driverById(driverId)?.canHandleOutsourced;
  const outsourcedDrivers = useMemo(() => drivers.filter(d => d.canHandleOutsourced), [drivers]);

  // --- 💾 저장 로직 ---
  const handleUpdate = async () => {
    if (!editingBooking) return;

    // 배정 초기화: selectedDriver가 null이고 기존에 배정돼 있었으면 PENDING 복원
    const wasAssigned = !!editingBooking.assignedDriverId;
    const isUnassigning = wasAssigned && !selectedDriver;
    // 담당자가 실제로 바뀌는 경우에만 배정 요청을 보낸다
    const willAssign = !!selectedDriver && selectedDriver.id !== editingBooking.assignedDriverId;

    // 자체접수 건을 "외주 처리 불가" 평가사에게 넘기려는 경우 — 저장 전에 막는다.
    // 아무것도 보내지 않고 돌아간다(상태·메모만 반쪽 저장되면 더 헷갈린다).
    // 이미 배정된 건의 메모만 고치는 경우는 막지 않는다(willAssign으로 구분).
    if (willAssign && isSelfSource(editingBooking.source) && !canHandleSelf(selectedDriver!.id)) {
      message.error({
        content: `${selectedDriver!.name} 평가사는 "외주 처리 가능" 지정이 안 돼 있어서 이 자체접수 건이 앱에 보이지 않습니다. 위 출처에서 "정상접수로 전환"하거나, 슈퍼관리자가 진단사 계정 관리에서 먼저 지정해 주세요.`,
        duration: 8,
      });
      return;
    }

    setIsUpdating(true);
    try {
      // 상태 + 메모 + 오더 기록 통합 저장
      const statusRes = await fetch(`${API_BASE}/external/request/${editingBooking.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: isUnassigning ? 'PENDING' : tempStatus,
          // 관리자가 취소한 건도 "누가 취소했는지"가 남아야 나중에 되짚을 수 있다
          adminLogin: session?.user?.login,
          adminMemo: tempMemo,
          carNumber: tempCarNumber.trim() || '미정',
          carModel: tempCarModel.trim() || null,
          carOwner: tempCarOwner.trim() || '미정',
          requestType: tempRequestType,
          dealerName: tempDealerName.trim(),
          contact: tempContact.trim(),
          address: tempAddress.trim(),
          contractWriter: tempContractWriter,
          vehicleTransferred: tempVehicleTransferred,
          contractConfirmed: tempContractConfirmed,
          purchasePrice: (tempContractDeposit || 0) + (tempContractBalance || 0),
          contractDeposit: tempContractDeposit,
          contractBalance: tempContractBalance,
          oldDealerFee: tempOldDealerFee,
          customerContact: tempCustomerContact.trim() || null,
          ...(isSuperAdminView ? {
            preferredDateTime: tempPreferredDateTime.trim() || editingBooking.preferredDateTime,
            remoteBonus: tempRemoteBonus,
            extraFee: tempExtraFee,
            extraFeeMemo: tempExtraFeeMemo.trim() || null,
            claimDeduction: tempClaimDeduction,
            agentBonus: tempAgentBonus,
            agentBonusMemo: tempAgentBonusMemo.trim() || null,
            companyBillingAmount: tempCompanyBillingAmount,
            companyExtraCharge: tempCompanyExtraCharge,
            companyExtraChargeMemo: tempCompanyExtraChargeMemo.trim() || null,
          } : {}),
          ...(isUnassigning ? { assignedDriverId: null, assignedDriverName: null } : {}),
        })
      });

      // 응답을 확인하지 않으면 403·500이 나도 아래 성공 토스트가 그대로 떴다 —
      // "저장했다는데 안 바뀌어 있다"가 되는 자리라 반드시 확인한다.
      if (!statusRes.ok) throw new Error(`서버 응답 ${statusRes.status}`);

      if (willAssign) {
        const assignRes = await fetch(`${API_BASE}/external/request/${editingBooking.id}/assign`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: selectedDriver!.id, name: selectedDriver!.name })
        });
        // 다른 수정은 이미 저장된 상태다 — 배정만 실패했다는 걸 분명히 알려야
        // 관리자가 "배정은 됐겠지" 하고 넘어가지 않는다.
        if (!assignRes.ok) {
          const reason = await assignRes.json().catch(() => null);
          message.error({
            content: `다른 수정은 저장됐지만 진단사 배정에 실패했습니다 — ${reason?.message || `서버 응답 ${assignRes.status}`}`,
            duration: 8,
          });
          fetchBookings();
          return;
        }
      }

      message.success("성공적으로 변경되었습니다.");
      setIsModalOpen(false);
      fetchBookings();
    } catch (e) {
      message.error(`저장에 실패했습니다 — ${(e as Error).message}. 변경사항이 반영되지 않았습니다.`);
    } finally {
      setIsUpdating(false);
    }
  };

  // 스케줄·활동중 여부와 무관하게 승인된 진단사 전원에게 강제 브로드캐스트 —
  // 자동배정이 실패한 당일 긴급 건을 위한 최후 수단(관리자 수동 트리거)
  const handleUrgentBroadcast = async () => {
    if (!editingBooking) return;
    setBroadcasting(true);
    try {
      await fetch(`${API_BASE}/external/request/${editingBooking.id}/urgent-broadcast`, {
        method: 'PATCH',
      });
      message.success("긴급·당일배정으로 전체 진단사에게 브로드캐스트했습니다.");
      fetchBookings();
    } catch (e) {
      message.error("브로드캐스트 중 오류 발생");
    } finally {
      setBroadcasting(false);
    }
  };

  // 계좌이체 신청 건은 입금 확인 전까지 자동배정/브로드캐스트가 보류돼 있다 —
  // 관리자가 실제 입금을 확인한 뒤 이 버튼을 눌러야 그제서야 배정이 진행된다.
  const handleConfirmDeposit = async () => {
    if (!editingBooking) return;
    setConfirmingDeposit(true);
    try {
      await fetch(`${API_BASE}/external/request/${editingBooking.id}/confirm-deposit`, {
        method: 'PATCH',
      });
      message.success("입금 확인 처리되었습니다. 배정을 진행합니다.");
      fetchBookings();
      setIsModalOpen(false);
    } catch (e) {
      message.error("입금 확인 처리 중 오류 발생");
    } finally {
      setConfirmingDeposit(false);
    }
  };

  // 슈퍼관리자 전용 — 주소/희망일시를 수정한 뒤 배정을 초기화하고 자동배정을 다시 태운다.
  // "장소변경+시간변경+배정초기화"를 손으로 반복하던 걸 버튼 하나로 묶은 것 — 사유 있는
  // 변경이므로 백엔드에서 기존 담당 진단사에게 페널티를 주지 않는다.
  const handleRetryAutoAssign = async () => {
    if (!editingBooking) return;
    setRetryingAutoAssign(true);
    try {
      await fetch(`${API_BASE}/external/request/${editingBooking.id}/retry-auto-assign`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: tempAddress.trim(),
          preferredDateTime: tempPreferredDateTime.trim(),
        }),
      });
      message.success("배정을 초기화하고 자동배정을 재시도했습니다.");
      setIsModalOpen(false);
      fetchBookings();
    } catch (e) {
      message.error("자동배정 재시도 중 오류 발생");
    } finally {
      setRetryingAutoAssign(false);
    }
  };

  // 계약상태를 상세 모달까지 안 들어가고 목록에서 태그 클릭 한 번으로 바로 토글 —
  // 체크박스 찾으러 상세 들어가는 게 불편하다는 피드백으로 추가. 즉시 반응하도록
  // 먼저 화면(data)을 낙관적으로 바꾸고, 실패하면 목록을 다시 불러와 원상복구한다.
  // 구매동행(카비어 검차) 완료 고객에게 리뷰 요청 SMS 발송 — 건당 1회만 가능(서버에서도 중복 차단)
  const [requestingReviewId, setRequestingReviewId] = useState<number | null>(null);
  const handleRequestReview = async (record: IBooking) => {
    setRequestingReviewId(record.id);
    try {
      const res = await fetch(`${API_BASE}/external/inspection/${record.id}/request-review`, {
        method: 'POST',
        headers: INTERNAL_HEADERS,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || '리뷰 요청 발송 실패');
      message.success("리뷰 요청 문자를 보냈습니다.");
      fetchBookings();
    } catch (e: any) {
      message.error(e.message || "리뷰 요청 발송 중 오류 발생");
    } finally {
      setRequestingReviewId(null);
    }
  };

  // 매입팀 화면 전용 인라인 저장 — 상세 모달을 열지 않고 목록의 입력칸에서 바로 고친다.
  // 계약금을 고칠 때는 이미 입력해둔 매입가를 같이 보내서, 백엔드의 "매입가=계약금+잔금"
  // 자동계산이 직접 적어둔 매입가를 덮어쓰지 않게 한다.
  const handleInlineSave = async (
    record: IBooking,
    field: 'contractDeposit' | 'purchasePrice' | 'oldDealerFee',
    value: number | null,
  ) => {
    if ((record[field] ?? null) === (value ?? null)) return; // 값이 그대로면 저장하지 않는다
    setData(prev => prev.map(b => (b.id === record.id ? { ...b, [field]: value } : b)));
    const body: Record<string, unknown> = { [field]: value };
    if (field === 'contractDeposit') body.purchasePrice = record.purchasePrice ?? null;
    try {
      const res = await fetch(`${API_BASE}/external/request/${record.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error();
    } catch {
      message.error('저장에 실패했습니다.');
      fetchBookings();
    }
  };

  // 매입팀이 매입가·구전을 다 채운 뒤 [매입완료]를 누르면 대표·사무장에게 브라우저 알림이 간다.
  // 알림 시점을 값 저장이 아니라 이 버튼으로 둔 이유: 매입가는 협의 중에 여러 번 고쳐지는데
  // 그때마다 알림이 가면 소음이 된다. 실수로 눌러서 알림이 나가는 것도 막으려고 확인을 받는다.
  const [purchaseCompleting, setPurchaseCompleting] = useState<number | null>(null);
  const [unbundling, setUnbundling] = useState<number | null>(null);
  const handlePurchaseComplete = async (record: IBooking) => {
    setPurchaseCompleting(record.id);
    try {
      const res = await fetch(`${API_BASE}/external/request/${record.id}/purchase-complete`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // 누른 본인에게는 알림이 가지 않게 계정 id를 함께 보낸다
        body: JSON.stringify({ userId: (session?.user as { id?: string } | undefined)?.id }),
      });
      if (!res.ok) throw new Error();
      message.success(`${record.carNumber} 매입완료 알림을 보냈습니다.`);
    } catch {
      message.error('알림 발송에 실패했습니다.');
    } finally {
      setPurchaseCompleting(null);
    }
  };

  // 묶음 해제 — 접수 담당자가 실수로 같은 장소에 두 번 신청한 경우처럼 자동 판정이
  // 틀렸을 때 쓴다. 해제한 건은 나중에 같은 장소로 새 접수가 들어와도 다시 묶이지 않는다.
  // 배정은 그대로 두므로 담당자를 바꿔야 하면 별도로 재배정해야 한다.
  const handleUnbundle = async (record: IBooking) => {
    setUnbundling(record.id);
    try {
      const res = await fetch(`${API_BASE}/external/request/${record.id}/unbundle`, { method: 'PATCH' });
      if (!res.ok) throw new Error();
      const data = await res.json() as { dissolved?: boolean };
      message.success(
        data.dissolved
          ? `${record.carNumber} 묶음을 해제했습니다(묶음 해산).`
          : `${record.carNumber}를 묶음에서 뺐습니다.`,
      );
      fetchBookings();
    } catch {
      message.error('묶음 해제에 실패했습니다.');
    } finally {
      setUnbundling(null);
    }
  };

  const handleToggleBoolField = async (
    record: IBooking,
    field: 'contractConfirmed' | 'vehicleTransferred' | 'purchasePriceSeen' | 'contractDepositSeen' | 'oldDealerFeeSeen',
    label: string,
  ) => {
    const next = !record[field];
    setData(prev => prev.map(b => b.id === record.id ? { ...b, [field]: next } : b));
    try {
      await fetch(`${API_BASE}/external/request/${record.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: next }),
      });
    } catch {
      message.error(`${label} 변경 중 오류 발생`);
      fetchBookings();
    }
  };

  // 자동배정 건이 진단사 앱 미확인(driverSeenAt 없음)으로 계속 남는 경우 — 관리자가 전화 등으로
  // 직접 확인시켰으면 여기서 수동으로 "확인" 처리(오클릭 시 다시 클릭하면 되돌릴 수 있음).
  const handleAdminConfirmSeen = async (record: IBooking) => {
    const next = record.driverSeenAt ? null : new Date().toISOString();
    setData(prev => prev.map(b => b.id === record.id ? { ...b, driverSeenAt: next } : b));
    try {
      await fetch(`${API_BASE}/external/request/${record.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driverSeenAt: next }),
      });
    } catch {
      message.error('확인 처리 중 오류 발생');
      fetchBookings();
    }
  };

  const statusConfig: any = {
    PENDING: { color: "orange", label: "대기중" },
    ASSIGNED: { color: "blue", label: "배정완료" },
    COMPLETED: { color: "green", label: "진단완료" },
    CANCELLED: { color: "red", label: "취소" },
  };

  /*
    상태 요약 한 칸의 기준.

    요약 바의 숫자와 목록 필터가 같은 함수를 쓰게 한다. 각자 조건을 적어 두면
    언젠가 한쪽만 고치고, 그러면 숫자와 목록이 어긋난다.
  */
  const matchesSummary = useCallback((item: IBooking, key: string): boolean => {
    switch (key) {
      // 접수는 됐는데 담당 평가사가 아직 없는 건.
      // (PENDING 이면 이미 취소가 아니므로 따로 거르지 않는다 — 취소는 CANCELLED 다.)
      case 'unassigned': return item.status === 'PENDING' && !item.assignedDriverId;
      // 날짜를 못 잡고 받은 건 — 평가사가 가기 전에 사람이 일정을 맞춰야 한다.
      case 'unconfirmed': return !!item.unconfirmed && item.status !== 'CANCELLED';
      case 'progress':   return item.status === 'ASSIGNED';
      case 'completed':  return item.status === 'COMPLETED';
      // 리포트가 실제로 붙은 건. 완료의 부분집합이라 숫자가 겹치는 게 정상이다.
      case 'reported':   return item.status === 'COMPLETED' && !!item.carHash;
      case 'cancelled':  return item.status === 'CANCELLED';
      default: return true;
    }
  }, []);

  /*
    요약 바에 올려보낼 건수.

    ⚠ 검색·기간 조건이 걸린 뒤의 수가 아니라 받아온 전체 기준이다. 기간을 좁힌 뒤에도
      "전체 미배정이 몇 건인지"가 보여야 놓치지 않는다.
  */
  useEffect(() => {
    if (!onCounts) return;
    onCounts({
      all: data.length,
      unassigned: data.filter((d) => matchesSummary(d, 'unassigned')).length,
      unconfirmed: data.filter((d) => matchesSummary(d, 'unconfirmed')).length,
      progress: data.filter((d) => matchesSummary(d, 'progress')).length,
      completed: data.filter((d) => matchesSummary(d, 'completed')).length,
      reported: data.filter((d) => matchesSummary(d, 'reported')).length,
      cancelled: data.filter((d) => matchesSummary(d, 'cancelled')).length,
    });
  }, [data, onCounts, matchesSummary]);

  // BookingSearch가 URL 쿼리로 넘긴 조건을 읽어 클라이언트 필터링
  const filteredData = useMemo(() => {
    const {
      searchType, searchText, status, adminMemo, searchDateType, dateStart, dateEnd,
      contractWriterMissing, registrationPending, unassigned, report, summary,
      source, requestType, assignedDriverName, assigned, scheduleConfirmed, hasReport,
    } = router.query;

    return data.filter((item) => {
      /*
        통합 검색.

        searchType 이 'all' 이면 여러 칸을 한 번에 훑는다 — 전화번호 뒷자리만 아는 것처럼
        "어디 있는지 모를 때"가 실제로 가장 흔하다. 특정 칸을 고르면 전처럼 그 칸만 본다.
      */
      if (searchText) {
        const text = String(searchText).toLowerCase();
        const hit = (v: unknown) => String(v ?? '').toLowerCase().includes(text);
        if (!searchType || searchType === 'all') {
          const any = hit(item.id) || hit(item.carNumber) || hit(item.carModel) || hit(item.dealerName)
            || hit(item.carOwner) || hit(item.contact) || hit(item.assignedDriverName);
          if (!any) return false;
        } else if (!hit(item[searchType as keyof IBooking])) {
          return false;
        }
      }

      // 상태 필터 (체크박스 복수 선택)
      if (status) {
        const statuses = Array.isArray(status) ? status : [status];
        if (!statuses.includes(item.status)) return false;
      }

      // 관리자 메모 필터
      if (adminMemo) {
        if (!item.adminMemo?.toLowerCase().includes(String(adminMemo).toLowerCase())) return false;
      }

      /*
        상세 필터.

        ⚠ 여기 없는 조건을 검색 폼에만 넣으면 "고르는 척만 하는 필터"가 된다 —
          눌러도 목록이 안 바뀌는데 아무도 그게 버그인 줄 모른다.
      */
      if (source && item.source !== source) return false;
      if (requestType && item.requestType !== requestType) return false;
      if (assignedDriverName && item.assignedDriverName !== assignedDriverName) return false;
      if (assigned === 'yes' && !item.assignedDriverId) return false;
      if (assigned === 'no' && item.assignedDriverId) return false;
      // unconfirmed 는 "일정이 아직 안 잡힌 건"이라 확정 여부와 뒤집힌 값이다.
      if (scheduleConfirmed === 'yes' && item.unconfirmed) return false;
      if (scheduleConfirmed === 'no' && !item.unconfirmed) return false;
      // 리포트는 진단이 끝나고 해시가 붙었을 때만 "등록됨"이다.
      if (hasReport === 'yes' && !(item.status === 'COMPLETED' && item.carHash)) return false;
      if (hasReport === 'no' && item.status === 'COMPLETED' && item.carHash) return false;

      // 날짜 필터
      if (dateStart || dateEnd) {
        const dateField =
          searchDateType === 'preferredDate' ? item.preferredDateTime
          // 완료일은 평가사가 처음 완료로 바꾼 시각이다. 나중에 리포트를 고쳐도 안 움직인다.
          : searchDateType === 'completedAt' ? item.firstCompletedAt
          : item.createdAt;
        // 완료일로 보는데 아직 안 끝난 건은 날짜 자체가 없다 — 범위에 안 들어가야 한다.
        if (!dateField) return false;
        const itemDate = dayjs(dateField).format('YYYY-MM-DD');
        if (dateStart && itemDate < String(dateStart)) return false;
        if (dateEnd && itemDate > String(dateEnd)) return false;
      }

      // 홈 카드의 "미배정"에서 넘어온 경우 — 담당 평가사가 아직 없는 건만.
      // 취소된 건은 배정할 일이 없으니 뺀다.
      if (unassigned === 'true' && (item.assignedDriverId || item.status === 'CANCELLED')) return false;

      // 리포트 있는 건만 — 진단완료 + carHash(리포트 해시)가 실제로 있는 건만.
      // 화면 안의 토글(reportOnly)과 메뉴에서 넘어온 report=true 둘 다 같은 기준으로 건다.
      // 메뉴만 걸어두고 여기를 안 고치면 눌러도 전체가 나와서 "되는 척"이 된다.
      if ((reportOnly || report === 'true') && !(item.status === 'COMPLETED' && item.carHash)) return false;

      /*
        상태 요약에서 누른 조건.

        기준은 booking-status-summary 의 집계와 반드시 같아야 한다 — 다르면 "미배정 3건"을
        눌렀는데 2건이 나오는, 설명할 수 없는 화면이 된다. 그래서 두 곳 모두
        matchesSummary() 한 함수를 쓴다.
      */
      if (summary && !matchesSummary(item, String(summary))) return false;

      // 매입가 적혀있는 건만 보기 토글
      if (purchasePriceOnly && item.purchasePrice == null) return false;

      // "계약서 미작성 목록" 메뉴 전용 — 계약서 작성자가 비어있는 건만
      if (contractWriterMissing === 'true' && item.contractWriter) return false;

      // "등록증 전송 대기" 메뉴 전용 — 사진은 저장했는데 딜러·고객 누구에게도 아직 안 보낸 건만.
      // 메뉴 옆 숫자(bookings.service.ts countRegistrationPending)와 같은 기준이어야 한다.
      if (registrationPending === 'true') {
        const hasPhoto = !!item.transferredRegistrationUrl;
        const anySent = !!item.registrationSentToDealerAt || !!item.registrationSentToCustomerAt;
        if (!hasPhoto || anySent || item.status === 'CANCELLED') return false;
      }

      return true;
    });
  }, [data, router.query, reportOnly, purchasePriceOnly, matchesSummary]);

  // 월 구분은 "언제 가는 건인지"가 기준이라 진단일시를 쓰고, 아직 일정이 없으면 접수일로 대신한다.
  const monthKeyOf = useCallback((item: IBooking) => {
    const raw = item.preferredDateTime || item.createdAt;
    if (!raw) return '';
    return String(raw).replace('T', ' ').slice(0, 7); // YYYY-MM
  }, []);


  // 정렬: 배정 안 된 건을 맨 위로 모으고(접수됐는데 아직 담당자가 없는 건이 제일 급하다),
  // 그 아래는 방문할 날짜가 가까운 순. 일정이 아직 없는 건은 맨 뒤로 보낸다.
  const sortedData = useMemo(() => {
    const byMonth = monthFilter === 'all'
      ? filteredData
      : filteredData.filter((item) => monthKeyOf(item) === monthFilter);

    const visitKey = (item: IBooking) => (item.preferredDateTime || '').replace('T', ' ');
    const unassigned = (item: IBooking) => item.status === 'PENDING' && !item.assignedDriverId;

    return [...byMonth].sort((a, b) => {
      if (unassigned(a) !== unassigned(b)) return unassigned(a) ? -1 : 1;
      const ka = visitKey(a);
      const kb = visitKey(b);
      if (!ka && !kb) return 0;
      if (!ka) return 1;
      if (!kb) return -1;
      return ka.localeCompare(kb);
    });
  }, [filteredData, monthFilter, monthKeyOf]);

  // 캘린더에서 고른 날짜의 건 전체 — 달력 칸엔 3건까지만 들어가서 아래에 펼쳐 보여준다.
  // 날짜를 한 번도 안 눌렀으면(selectedDayPicked=false) 펼치지 않는다.
  const selectedDayItems = useMemo(() => {
    if (!selectedDayPicked) return null;
    const day = selectedMonth.format('YYYY-MM-DD');
    return sortedData.filter(
      (b) => (b.preferredDateTime || b.createdAt || '').replace('T', ' ').slice(0, 10) === day,
    );
  }, [sortedData, selectedMonth, selectedDayPicked]);

  // 전체 기간을 볼 때만 월이 바뀌는 자리에 구분줄을 끼워 넣는다(한 달만 볼 땐 필요 없음).
  // 표 전체 폭을 차지하는 행이라, 첫 컬럼이 colSpan으로 나머지를 덮는 antd 방식을 쓴다.
  const tableData = useMemo(() => {
    // 컬럼 정렬(접수일순 등)을 켜면 구분줄까지 같이 정렬돼 뒤섞이므로 그땐 넣지 않는다
    if (monthFilter !== 'all' || isColumnSorted) return sortedData;
    const rows: IBooking[] = [];
    let lastMonth = '';
    for (const item of sortedData) {
      const key = monthKeyOf(item);
      if (key && key !== lastMonth) {
        lastMonth = key;
        const [y, m] = key.split('-');
        rows.push({
          id: `month-${key}` as unknown as number,
          __monthLabel: `${y}년 ${Number(m)}월`,
          __monthCount: sortedData.filter((r) => monthKeyOf(r) === key).length,
        } as unknown as IBooking);
      }
      rows.push(item);
    }
    return rows;
  }, [sortedData, monthFilter, monthKeyOf]);

  // 스마트옥션 매물 등록/수정은 슈퍼 관리자 전용 기능 — 발주사 계정에서 보는
  // 회사 스코프 목록(companyFilter가 있는 경우)에서는 컬럼 자체를 숨긴다.
  const isSuperAdminView = !effectiveCompany;
  // 고객 직접신청(구매동행) 건은 딜러 계약 진행 여부를 관리할 대상이 아니라서
  // 계약상태/매입가/구전 컬럼이 의미가 없음 — 이 화면에서만 숨긴다.
  const isDirectConsumerView = effectiveCompany === 'CARVIOR_INSPECTION';
  // 명의이전 등록증 직접 업로드는 애니원모터스 전용 요청 기능.
  // "자체 진단 목록"은 source가 "self-anyone-motors"로 들어와서 그대로 비교하면 애니원모터스로
  // 인식되지 않아 등록증 열이 안 나왔다 — 자체 접수 건도 명의이전 등록증은 똑같이 보내야 하므로
  // self- 접두사를 떼고 판단한다.
  const isAnyoneMotors = (effectiveCompany || '').replace(/^self-/, '') === 'anyone-motors';
  // 매입팀 전용 화면 여부 — 계정에 붙은 플래그(users.isPurchaseTeam)를 그대로 쓴다.
  // 회사 코드로 판별하면 같은 회사의 대표·사무장까지 같이 걸려서 안 된다.
  const isPurchaseTeam = !!(session?.user as { isPurchaseTeam?: boolean } | undefined)?.isPurchaseTeam;
  // 매입가/구전 확인·미확인 토글 — 같은 회사에 관리자 계정이 여러 개일 때, 이 권한이
  // 있는 계정(예: 사무장)만 토글 가능하고 나머지는 조회만 가능하게 제한할 수 있다.
  // 슈퍼관리자는 항상 가능.
  const canConfirmBilling = isSuperAdminView || !!session?.user?.canConfirmBilling;
  // 구전은 계약금/매입가와 달리 애니원모터스 계정이면(사무장 권한 여부와 무관하게) 누구나 토글 가능
  const canConfirmOldDealerFee = canConfirmBilling || isAnyoneMotors;
  /*
    매입·계약 금액(계약금·잔금·구전·계약 확인)을 고칠 수 있는 사람.

    전에는 상세를 연 사람이면 누구나 — 발주사 계정 포함 — 매입가와 구전을 바꿀 수 있었다.
    목록의 "확인 완료" 토글만 canConfirmBilling 으로 막혀 있어서, 정작 금액 자체는
    아무나 덮어쓸 수 있는 상태였다.

    숨기지 않고 읽기 전용으로 둔다 — 애니원 사무장처럼 이 칸을 실제로 쓰는 사람이 있어서
    감추면 업무가 멈추고, 금액이 안 보이면 "값이 비어 있나" 하고 전화가 온다.
    판별 집합은 구전과 똑같이 둔다(canConfirmBilling 또는 애니원).
  */
  const canEditContractMoney = canConfirmOldDealerFee;

  // "관리(상세)" 컬럼은 없앴다 — 이제 행 아무 데나 누르면 상세가 열린다.
  // 누르면 뭔가 동작하는 칸(버튼·입력칸·리포트 링크 등)은 행 클릭을 막아둔다(onRow 참고).
  let columns: ColumnsType<IBooking> = [
    {
      /*
        신청번호 — 전화로 "몇 번 건이요"를 주고받을 때 필요한데 목록에 없었다.
        화면에서 찾을 수 없으니 차량번호로 부를 수밖에 없었고, 같은 차가 두 번
        들어온 경우엔 그마저 안 통했다.
      */
      title: "신청번호",
      dataIndex: "id",
      align: "center",
      width: 80,
      sorter: (a, b) => a.id - b.id,
      render: (value: number, record: IBooking) => (
        <button
          onClick={(e) => { e.stopPropagation(); openModal(record); }}
          className="font-mono text-xs text-gray-500 hover:text-violet-600 hover:underline"
        >
          #{value}
        </button>
      ),
    },
    {
      // 배차는 "어디로 가는 건인지"로 묶어 생각한다 — 전체 주소는 상세에서 본다.
      title: "방문 지역",
      key: "region",
      align: "center",
      width: 110,
      render: (_: unknown, record: IBooking) => {
        const region = regionOf(record.address);
        return region
          ? <span className="text-xs text-gray-600" title={record.address}>{region}</span>
          : <span className="text-gray-300">-</span>;
      },
    },
    {
      title: "차량번호",
      dataIndex: "carNumber",
      align: "center",
      render: (value: string, record: IBooking) => (
        <div className="flex flex-col items-center gap-1">
          {/* 차량번호를 누르면 상세가 열린다 — 맨 왼쪽 "상세" 버튼까지 가지 않아도 되게 */}
          <button
            type="button"
            onClick={() => openModal(record)}
            className="font-bold text-blue-600 hover:underline cursor-pointer bg-transparent border-0 p-0"
            title="상세 보기"
          >
            {value}
          </button>
          {/* 묶음은 슈퍼관리자 전용이 아니다 — 발주사도 왜 이 건에 오지 할증이 안 붙었는지
              알아야 하므로 청구 근거로 함께 노출한다. */}
          {(record.bundleSize ?? 1) > 1 && (
            <div className="flex items-center gap-1">
              <Tag color="purple" className="m-0">
                🔗묶음 {record.bundleSize}건
              </Tag>
              {/* 해제는 청구·지급 금액이 바뀌는 조작이라 슈퍼관리자에게만 보인다 */}
              {isSuperAdminView && (
                <Popconfirm
                  title="이 건을 묶음에서 뺄까요?"
                  description="오지·긴급 할증이 다시 적용되고, 이후 같은 장소 접수와도 묶이지 않습니다."
                  okText="해제"
                  cancelText="취소"
                  onConfirm={() => handleUnbundle(record)}
                >
                  <Button size="small" type="text" loading={unbundling === record.id} className="px-1 text-xs text-gray-400">
                    해제
                  </Button>
                </Popconfirm>
              )}
            </div>
          )}
        </div>
      ),
    },
    // 오지/준오지/긴급후보 뱃지는 내부 운영(가격협상 판단 등) 참고용 — 발주사(Anyone모터스 등)
    // 회사 스코프 목록에는 노출하지 않고 슈퍼 관리자에게만 보여준다.
    ...(isSuperAdminView ? [{
      title: "표시",
      key: "flags",
      align: "center" as const,
      render: (_: unknown, record: IBooking) => {
        const tags: React.ReactNode[] = [];
        // 상품구분을 맨 앞에 — 비대면검차는 리포트가 딜러에게만 가고 정산도 직접지급이라
        // 목록에서 바로 구분돼야 한다(예전엔 맨 뒤 컬럼이라 스크롤해야 보였음).
        if (record.requestType === 'REMOTE_INSPECTION') {
          tags.push(<Tag key="remote-inspection" color="purple">💻비대면검차</Tag>);
        } else if (record.requestType === 'PURCHASE_ESCORT') {
          tags.push(<Tag key="purchase-escort" color="blue">🧑구매동행</Tag>);
        }
        if (record.paymentMethod === 'BANK_TRANSFER' && !record.depositConfirmed) {
          tags.push(
            <Tag key="pending-deposit" color="volcano">
              💰입금대기
            </Tag>,
          );
        }
        if (record.urgentCandidate && record.status === 'PENDING') {
          tags.push(
            <Tag key="urgent-candidate" color="gold">
              ⚡긴급후보
            </Tag>,
          );
        }
        if (record.remoteTier === 'remote') {
          tags.push(
            <Tag key="remote" color="red">
              🏔오지{record.nearestDriverKm != null ? ` (${record.nearestDriverKm}km)` : ''}
            </Tag>,
          );
        } else if (record.remoteTier === 'semi_remote') {
          tags.push(
            <Tag key="semi-remote" color="orange">
              🗺준오지{record.nearestDriverKm != null ? ` (${record.nearestDriverKm}km)` : ''}
            </Tag>,
          );
        }
        return tags.length > 0 ? <div className="flex flex-col gap-1 items-center">{tags}</div> : <span className="text-gray-300">-</span>;
      },
    }] : []),
    {
      title: "차량명",
      dataIndex: "carModel",
      align: "center",
      render: (value: string | null | undefined, record: IBooking) => {
        const specParts = [record.carSpecManufacturer, record.carSpecModel, record.carSpecBadge].filter(Boolean);
        // 예상시세는 매입 판단 참고용이라 SUPER_ADMIN에게만 노출(데모 단계, 진단사 앱과 동일 계산값을
        // 등급 선택 시점에 저장해둔 걸 그대로 보여줌 — 여기서 재계산하지 않음).
        const hasEstimate = isSuperAdminView && record.estPriceLow != null && record.estPriceHigh != null;
        return (
          <div className="flex flex-col items-center">
            <span>{value || <span className="text-gray-300">-</span>}</span>
            {specParts.length > 0 && (
              <span className="text-xs text-gray-400 mt-0.5">{specParts.join(" ")}</span>
            )}
            {hasEstimate && (
              <div className="mt-1 text-xs">
                <span className="text-gray-500">
                  시세 {record.estPriceLow!.toLocaleString()}~{record.estPriceHigh!.toLocaleString()}만
                </span>
                {record.estPriceDepLow != null && record.estPriceDepHigh != null && (
                  <div className="text-purple-500 font-semibold">
                    감가 {record.estPriceDepLow.toLocaleString()}~{record.estPriceDepHigh.toLocaleString()}만
                    {record.estPriceDepPct != null && ` (-${record.estPriceDepPct}%)`}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    // 시세(참고)는 슈퍼관리자뿐 아니라 발주사 계정도 볼 수 있음 — 페이지 안에서
    // 매입가 입력/등급 재선택 등 내부 전용 조작은 isSuperAdmin으로 추가 가드됨.
    {
      title: "시세(참고)",
      key: "specPrice",
      align: "center" as const,
      render: (_: unknown, record: IBooking) => (
        <Link href={`/booking/${record.id}/price`} target="_blank">
          <Button size="small">
            {record.carSpecManufacturer ? "시세 보기" : isSuperAdminView ? "등급 등록" : "미등록"}
          </Button>
        </Link>
      ),
    },
    {
      title: "딜러이름",
      dataIndex: "dealerName",
      align: "center",
      render: (value?: string) => value || <span className="text-gray-300">-</span>,
    },
    {
      title: "딜러번호",
      dataIndex: "contact",
      align: "center",
      render: (value?: string) => formatPhone(value) || <span className="text-gray-300">-</span>,
    },
    ...(isDirectConsumerView ? [{
      title: "매물링크",
      dataIndex: "listingUrl",
      align: "center" as const,
      render: (value?: string | null) =>
        value ? <a href={value} target="_blank" rel="noreferrer" className="text-blue-600 underline">보기</a> : <span className="text-gray-300">-</span>,
    }] : []),
    {
      title: "차주이름",
      dataIndex: "carOwner",
      align: "center",
      render: (value?: string) => value || <span className="text-gray-300">-</span>,
    },
    {
      title: "고객번호",
      dataIndex: "customerContact",
      align: "center",
      render: (value?: string | null) => formatPhone(value) || <span className="text-gray-300">-</span>,
    },
    {
      title: "진단 리포트",
      key: "report",
      width: 280,
      align: "center",
      render: (_, record) => (
        <div className="flex items-center justify-center gap-1.5">
          <Button
            size="small"
            type="primary"
            ghost
            disabled={record.status !== 'COMPLETED' || !record.carHash}
            icon={<Eye size={14} />}
            onClick={() => window.open(`/report/${record.carHash}`, '_blank')}
          >
            리포트 보기
          </Button>
          <Button
            size="small"
            disabled={record.status !== 'COMPLETED'}
            loading={loadingRegId === record.id}
            icon={<FileText size={14} />}
            onClick={() => handleViewRegistration(record)}
          >
            등록증 보기
          </Button>
          <Button
            size="small"
            disabled={record.status !== 'COMPLETED' || isReportEditExpired(record)}
            icon={<PenSquare size={14} />}
            onClick={() => router.push(`/report/edit?bookingId=${record.id}`)}
          >
            {isReportEditExpired(record) ? '수정마감' : '리포트 수정'}
          </Button>
          {record.source === 'CARVIOR_INSPECTION' && (
            <Button
              size="small"
              disabled={record.status !== 'COMPLETED' || !record.carHash || !!record.reviewRequestedAt}
              loading={requestingReviewId === record.id}
              onClick={() => handleRequestReview(record)}
            >
              {record.reviewRequestedAt ? '요청 완료' : '리뷰 요청'}
            </Button>
          )}
        </div>
      ),
    },
    {
      title: "배정 진단사",
      dataIndex: "assignedDriverName",
      align: "center",
      render: (value: string, record: IBooking) => {
        const assignedDriver = drivers.find(d => String(d.id) === String(record.assignedDriverId));
        const phone = assignedDriver?.phone;
        // 자체접수 건인데 담당 평가사가 "외주 처리 가능"이 아니면 그 평가사 앱에 이 건이
        // 아예 안 뜬다 — 배정은 저장돼 있으니 여기선 멀쩡해 보인다. 게다가 아래에서
        // 수동배정은 driverSeenAt을 보지 않고 무조건 "✅ 확인"으로 그리기 때문에, 그
        // 초록 태그가 이 상태를 덮어 가려버린다(그래서 2주 넘게 방치된 건이 있었다).
        // 그 경우엔 초록 태그를 걷어내고 경고를 띄운다.
        const appInvisible =
          !!record.assignedDriverId &&
          isSelfSource(record.source) &&
          !assignedDriver?.canHandleOutsourced;
        return (
          <div className="flex flex-col items-center gap-1">
            {value
              ? (
                <Popover
                  trigger="hover"
                  content={
                    phone ? (
                      <div className="flex items-center gap-2">
                        <a href={`tel:${phone}`} className="text-lg font-bold text-gray-900 hover:text-violet-600">
                          {phone}
                        </a>
                        <Button
                          size="small"
                          icon={<Copy size={13} />}
                          onClick={() => {
                            navigator.clipboard.writeText(phone);
                            message.success("번호가 복사되었습니다.");
                          }}
                        >
                          복사
                        </Button>
                      </div>
                    ) : (
                      <span className="text-gray-400">번호 없음</span>
                    )
                  }
                >
                  <Tag icon={<UserPlus size={12} />} color="blue">{value}</Tag>
                </Popover>
              )
              : <span className="text-gray-300">미배정</span>
            }
            {record.cancelledByDriverAt && (
              <Tag color="volcano" className="text-xs">🔄 재대기중</Tag>
            )}
            {/* 자동배정 알림톡을 놓칠 수 있어서 추가한 확인 여부 표시 — 배정 상태(ASSIGNED)일 때만
                의미가 있음(완료되면 어차피 이미 확인하고 진단까지 마친 것이므로 표시하지 않음).
                수동배정/셀프클레임은 진단사가 이미 그 순간에 인지한 배정이므로 배정 시각을
                그대로 "확인" 시각으로 표시 — driverSeenAt(앱에서 연락하기/시간변경 등 반응)은
                자동배정 건에만 의미가 있음. 자동배정 건은 진단사가 앱을 안 열어도(예: 관리자가
                전화로 직접 확인시킨 경우) 태그를 클릭하면 수동으로 확인 처리할 수 있다(다시
                클릭하면 되돌림) — driverSeenAt은 "앱에서 열었다"뿐 아니라 "어떤 식으로든
                확인됐다"는 의미로 확장해서 씀. */}
            {appInvisible && record.status === 'ASSIGNED' && (
              <Tooltip title="자체접수(외주) 건은 '외주 처리 가능'으로 지정된 평가사만 앱에서 볼 수 있습니다. 이 평가사 앱에는 이 건이 뜨지 않아 진단이 진행되지 않습니다 — 상세에서 '정상접수로 전환'하거나, 이 평가사를 외주 처리 가능으로 지정해 주세요.">
                <Tag color="red" className="text-xs cursor-help">⚠ 평가사 앱에 안 보임</Tag>
              </Tooltip>
            )}
            {value && record.status === 'ASSIGNED' && !appInvisible && (
              record.assignSource === 'manual' || record.assignSource === 'self'
                ? <Tag color="green" className="text-xs">✅ 확인 {record.assignedAt ? dayjs(record.assignedAt).format('MM/DD HH:mm') : ''}</Tag>
                : record.driverSeenAt
                  ? (
                    <Tag
                      color="green"
                      className="text-xs"
                      style={{ cursor: 'pointer' }}
                      onClick={(e) => { e.stopPropagation(); handleAdminConfirmSeen(record); }}
                    >
                      ✅ 확인 {dayjs(record.driverSeenAt).format('MM/DD HH:mm')}
                    </Tag>
                  )
                  : (
                    <Tag
                      color="red"
                      className="text-xs"
                      style={{ cursor: 'pointer' }}
                      onClick={(e) => { e.stopPropagation(); handleAdminConfirmSeen(record); }}
                    >
                      👀 미확인 (클릭해서 확인처리)
                    </Tag>
                  )
            )}
          </div>
        );
      },
    },
    {
      title: "계약서 작성자",
      dataIndex: "contractWriter",
      align: "center",
      render: (value: string) => value || <span className="text-gray-300">-</span>,
    },
    {
      title: "차량 이전",
      dataIndex: "vehicleTransferred",
      align: "center",
      render: (value: boolean, record: IBooking) => (
        <Tag
          color={value ? "blue" : "red"}
          style={{ cursor: "pointer", fontWeight: 700 }}
          onClick={(e) => { e.stopPropagation(); handleToggleBoolField(record, "vehicleTransferred", "차량 이전"); }}
        >
          {value ? "완료" : "미완료"}
        </Tag>
      ),
    },
    // 계약상태/매입가/구전은 딜러 계약 진행을 관리하기 위한 컬럼 — 고객 직접신청(구매동행)
    // 건은 딜러 계약 자체가 없어서 의미가 없으므로 이 화면에서는 숨긴다.
    ...(!isDirectConsumerView ? [{
      title: "계약상태",
      dataIndex: "contractConfirmed",
      align: "center" as const,
      render: (value: boolean, record: IBooking) => (
        <Tag
          color={value ? "blue" : "red"}
          style={{ cursor: "pointer", fontWeight: 700 }}
          onClick={(e) => { e.stopPropagation(); handleToggleBoolField(record, "contractConfirmed", "계약상태"); }}
        >
          {value ? "확인" : "미확인"}
        </Tag>
      ),
    },
    {
      title: "계약금",
      dataIndex: "contractDeposit",
      align: "center" as const,
      render: (value: number | null, record: IBooking) => {
        if (value == null) {
          return (
            <span className="text-gray-300 cursor-pointer underline" onClick={() => openModal(record)}>
              -
            </span>
          );
        }
        const done = record.contractDepositSeen ?? true;
        return (
          <div className="flex flex-col items-center gap-1">
            <span
              className={`font-bold cursor-pointer ${done ? "text-blue-600" : "text-red-600"}`}
              onClick={() => openModal(record)}
            >
              {value.toLocaleString()}만원
            </span>
            <Tag
              color={done ? "blue" : "red"}
              style={{ cursor: canConfirmBilling ? "pointer" : "default", fontWeight: 700 }}
              onClick={canConfirmBilling ? (e) => { e.stopPropagation(); handleToggleBoolField(record, "contractDepositSeen", "계약금"); } : undefined}
            >
              {done ? "완료" : "미완료"}
            </Tag>
          </div>
        );
      },
    },
    {
      title: "매입가",
      dataIndex: "purchasePrice",
      align: "center" as const,
      render: (value: number | null, record: IBooking) => {
        if (value == null) {
          return (
            <span className="text-gray-300 cursor-pointer underline" onClick={() => openModal(record)}>
              -
            </span>
          );
        }
        const done = record.purchasePriceSeen ?? true;
        return (
          <div className="flex flex-col items-center gap-1">
            <span
              className={`font-bold cursor-pointer ${done ? "text-blue-600" : "text-red-600"}`}
              onClick={() => openModal(record)}
            >
              {value.toLocaleString()}만원
            </span>
            <Tag
              color={done ? "blue" : "red"}
              style={{ cursor: canConfirmBilling ? "pointer" : "default", fontWeight: 700 }}
              onClick={canConfirmBilling ? (e) => { e.stopPropagation(); handleToggleBoolField(record, "purchasePriceSeen", "매입가"); } : undefined}
            >
              {done ? "완료" : "미완료"}
            </Tag>
          </div>
        );
      },
    },
    {
      title: "구전",
      dataIndex: "oldDealerFee",
      align: "center" as const,
      render: (value: number | null, record: IBooking) => {
        if (value == null) {
          return (
            <span className="text-gray-300 cursor-pointer underline" onClick={() => openModal(record)}>
              -
            </span>
          );
        }
        const done = record.oldDealerFeeSeen ?? true;
        return (
          <div className="flex flex-col items-center gap-1">
            <span className={`font-bold ${done ? "text-blue-600" : "text-red-600"}`}>{value.toLocaleString()}만원</span>
            <Tag
              color={done ? "blue" : "red"}
              style={{ cursor: canConfirmOldDealerFee ? "pointer" : "default", fontWeight: 700 }}
              onClick={canConfirmOldDealerFee ? (e) => { e.stopPropagation(); handleToggleBoolField(record, "oldDealerFeeSeen", "구전"); } : undefined}
            >
              {done ? "완료" : "미완료"}
            </Tag>
          </div>
        );
      },
    }] : []),
    {
      title: "상태",
      dataIndex: "status",
      align: "center",
      render: (status: string, record: IBooking) => {
        // 접수는 됐는데 담당 진단사가 아직 없는 건은 "대기중" 대신 빨간 미배정으로 — 목록에서
        // 바로 눈에 띄어야 배정을 놓치지 않는다(발주사 대표 요청).
        if (status === 'PENDING' && !record.assignedDriverId) {
          return <Tag color="red">🔴 미배정</Tag>;
        }
        const config = statusConfig[status] || { color: "default", label: status };
        return <Tag color={config.color}>{config.label}</Tag>;
      },
    },
    {
      title: "접수일",
      dataIndex: "createdAt",
      align: "center",
      // 눌러도 아무 일이 없다는 제보 — 정렬 기능 자체가 없었다(진단일시에만 있었음)
      sorter: (a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')),
      render: (value: ISO8601DateTime) => dayjs(value).format("YYYY-MM-DD"),
    },
    {
      title: "진단일시",
      dataIndex: "preferredDateTime",
      align: "center",
      // 소스마다 구분자가 다를 수 있어("YYYY-MM-DD HH:mm" vs "YYYY-MM-DDTHH:mm") 비교 전에 통일
      // 기본 정렬은 아래 sortedData에서 "미배정 먼저 → 진단일시 임박순"으로 한 번에 처리한다.
      // 여기 sorter는 관리자가 컬럼을 눌러 직접 정렬을 바꾸고 싶을 때만 쓰인다.
      sorter: (a, b) => (a.preferredDateTime || '').replace('T', ' ').localeCompare((b.preferredDateTime || '').replace('T', ' ')),
      // 이 칸은 더블클릭으로 바로 고치는 칸이라 행 클릭(상세 열기)에서 빼둔다 —
      // 안 빼면 첫 클릭에 모달이 떠서 더블클릭 수정이 아예 안 된다.
      onCell: () => ({ className: 'no-row-click' }),
      // 더블클릭하면 모달 없이 셀 안에서 바로 입력창으로 바뀜(슈퍼관리자만) — Enter/포커스아웃 시 저장
      render: (value: string | null, record) => {
        if (inlineEditingId === record.id) {
          return (
            <Input
              autoFocus
              size="small"
              value={inlineDateTimeValue}
              disabled={savingInlineDateTime}
              onChange={(e) => setInlineDateTimeValue(e.target.value)}
              onPressEnter={() => saveInlineDateTime(record)}
              onBlur={() => saveInlineDateTime(record)}
              placeholder="YYYY-MM-DD HH:mm"
              style={{ maxWidth: 160 }}
              onClick={(e) => e.stopPropagation()}
            />
          );
        }
        const editable = canEditPreferredDateTime(record);
        return (
          <div className="flex flex-col items-center gap-1">
            <span
              onDoubleClick={() => startInlineDateTimeEdit(record)}
              title={editable ? "더블클릭하여 수정" : undefined}
              className={
                (value ? "text-red-500 font-bold" : "text-gray-300") +
                (editable ? " cursor-pointer" : "")
              }
            >
              {value ? value.replace('T', ' ') : "-"}
            </span>
            {/* 날짜가 적혀 있어도 "확정된 약속"이 아닌 건이 있다 — 접수 당시 그 지역·시간에
                배정 가능한 진단사가 없었던 건. 그대로 두면 확정 예약으로 읽혀서 아무도
                연락하지 않는다. 일정을 잡고 나면 이 칸을 고치면서 표시를 내린다. */}
            {record.unconfirmed && (
              <Tag color="magenta" style={{ margin: 0 }} title={record.unconfirmedReason ?? undefined}>
                미확정
              </Tag>
            )}
          </div>
        );
      },
    },
    ...(isSuperAdminView ? [{
      title: "스마트옥션 매물",
      key: "storeItem",
      width: 130,
      align: "center" as const,
      render: (_: unknown, record: IBooking) => {
        const storeItemId = storeItemMap[record.id];
        return (
          <Button
            size="small"
            type={storeItemId ? "default" : "primary"}
            style={storeItemId ? undefined : { background: "#7c3aed", borderColor: "#7c3aed" }}
            disabled={record.status !== 'COMPLETED'}
            icon={<PenSquare size={14} />}
            onClick={() => router.push(
              storeItemId ? `/store/register?storeItemId=${storeItemId}` : `/store/register?bookingId=${record.id}`
            )}
          >
            {storeItemId ? "매물 수정" : "매물 등록"}
          </Button>
        );
      },
    }] : []),
    // 계약서 미작성 목록에서만 — 계약까지 가지 않은 건에 대표 명의로 가격 재안내 문자를 보낸다
    ...(isAnyoneMotors && router.query.contractWriterMissing === 'true' ? [{
      title: "가격 재안내",
      key: "priceFollowup",
      width: 120,
      align: "center" as const,
      render: (_: unknown, record: IBooking) => {
        // 회색: 아직 안 보냄 / 파랑: 딜러·차주 중 하나라도 보냄 / 둘 다 보냈으면 비활성
        const dealerSent = !!record.priceFollowupSentToDealerAt;
        const customerSent = !!record.priceFollowupSentToCustomerAt;
        return (
          <Button
            size="small"
            type={dealerSent || customerSent ? "primary" : "default"}
            disabled={dealerSent && customerSent}
            onClick={() => openFollowupModal(record)}
          >
            {dealerSent && customerSent ? "전송완료" : "재안내 문자"}
          </Button>
        );
      },
    }] : []),
    // 애니원모터스는 "수정 요청" 대신 명의이전 등록증을 직접 업로드하는 열을 씀
    ...(isAnyoneMotors ? [{
      title: "이전 등록증",
      key: "transferredRegistration",
      width: 150,
      align: "center" as const,
      render: (_: unknown, record: IBooking) => {
        // 빨강: 등록증 미업로드 / 초록: 등록증은 올렸지만 아직 아무도 전송 안 함 / 파랑: 딜러·고객 중 하나라도 전송됨
        const anySent = !!record.registrationSentToDealerAt || !!record.registrationSentToCustomerAt;
        const hasPhoto = !!record.transferredRegistrationUrl;
        const color = anySent ? '#1677ff' : hasPhoto ? '#52c41a' : '#ff4d4f';
        return (
          <Button
            size="small"
            style={{ backgroundColor: color, borderColor: color, color: '#fff' }}
            onClick={() => openRegistrationModal(record)}
          >
            등록증 보내기
          </Button>
        );
      },
    }] : [{
      title: "수정 요청",
      key: "requestUpdate",
      width: 120,
      align: "center" as const,
      render: (_: unknown, record: IBooking) => (
        <Button
          size="small"
          danger
          disabled={record.status !== 'COMPLETED'}
          icon={<MessageSquare size={14} />}
          onClick={() => openRequestModal(record)}
        >
          수정 요청
        </Button>
      ),
    }]),
    {
      title: "출처",
      dataIndex: "source",
      align: "center",
      render: (value: string) => value ? <Tag>{value}</Tag> : <span className="text-gray-300">-</span>,
    },
    // 탁송 배차용 — 평가사가 앱에서 표시한 값이라 읽기 전용이다. 맨 끝 컬럼.
    // 아직 카비어 내부 배차용으로만 쓰는 값이라 발주사 스코프 목록에는 노출하지 않는다
    // (오지/준오지 뱃지를 슈퍼관리자에게만 보여주는 것과 같은 기준).
    ...(isSuperAdminView ? [{
      title: "탁송",
      key: "transport",
      align: "center" as const,
      render: (_: unknown, record: IBooking) => {
        const tag = record.transportStatus ? TRANSPORT_TAG[record.transportStatus] : null;
        if (!tag) return <span className="text-gray-300">-</span>;
        const reasons = transportReasonText(record);
        const badge = <Tag color={tag.color}>{tag.label}</Tag>;
        return reasons ? <Tooltip title={reasons}>{badge}</Tooltip> : badge;
      },
    }] : []),
  ];

  // 매입팀 계정(isPurchaseTeam)은 매입가 판단만 하므로 그 업무에 필요한 컬럼만 남긴다 —
  // 배정/계약서 작성자/차량이전/계약상태/등록증/수정요청 같은 운영 컬럼은 가로로만 길어져서
  // 정작 봐야 할 매입가·구전이 화면 밖으로 밀린다. 남길 컬럼은 유저가 직접 지정한 목록이다.
  if (isPurchaseTeam) {
    // 남길 컬럼과 순서를 여기서 한 번에 정한다(배열 순서가 곧 화면 순서).
    // 이전 등록증을 진단 리포트보다 앞에 두는 건 매입팀이 등록증부터 확인하기 때문이다.
    const ORDER = [
      '관리', '차량번호', '차량명', '시세(참고)',
      '딜러이름', '딜러번호', '차주이름', '고객번호',
      '진단 리포트', '배정 진단사',
      '계약금', '매입가', '구전',
      '상태', '접수일', '진단일시', '출처',
    ];
    const titleOf = (c: unknown) => String((c as { title?: unknown }).title ?? '');
    columns = ORDER
      .map(t => columns.find(c => titleOf(c) === t))
      .filter((c): c is (typeof columns)[number] => !!c);

    // 금액 3종은 상세 모달을 열지 않고 목록에서 바로 고친다. 확인/미확인 배지는 대표·사무장이
    // "새로 적힌 값을 봤는지" 표시하는 장치라 적는 쪽인 매입팀 화면에선 뺀다.
    const MONEY: { title: string; field: 'contractDeposit' | 'purchasePrice' | 'oldDealerFee' }[] = [
      { title: '계약금', field: 'contractDeposit' },
      { title: '매입가', field: 'purchasePrice' },
      { title: '구전', field: 'oldDealerFee' },
    ];
    for (const { title, field } of MONEY) {
      const idx = columns.findIndex(c => titleOf(c) === title);
      if (idx === -1) continue;
      columns[idx] = {
        title: `${title} (만원)`,
        key: field,
        width: 120,
        align: 'center',
        render: (_: unknown, record: IBooking) => (
          <InputNumber
            size="small"
            style={{ width: '100%' }}
            defaultValue={record[field] ?? undefined}
            min={0}
            controls={false}
            formatter={v => (v ? `${v}`.replace(/B(?=(d{3})+(?!d))/g, ',') : '')}
            parser={v => Number((v ?? '').replace(/,/g, ''))}
            onBlur={e => {
              const raw = e.target.value.replace(/,/g, '').trim();
              handleInlineSave(record, field, raw === '' ? null : Number(raw));
            }}
            onPressEnter={e => (e.target as HTMLInputElement).blur()}
          />
        ),
      };
    }

    // 매입가·구전을 다 채우고 누르는 마무리 버튼 — 이 순간에만 알림이 나간다.
    // 금액 입력칸 바로 옆(= 상태 앞)에 둔다. 맨 오른쪽에 고정하면 금액을 치고 나서
    // 시선이 화면 끝까지 건너뛰어야 해서 손이 어색해진다.
    const purchaseCompleteColumn = {
      title: '관리',
      key: 'purchaseComplete',
      width: 120,
      align: 'center' as const,
      render: (_: unknown, record: IBooking) => (
        <Popconfirm
          title="매입완료 알림을 보낼까요?"
          description="대표·사무장에게 브라우저 알림이 갑니다."
          okText="보내기"
          cancelText="취소"
          onConfirm={() => handlePurchaseComplete(record)}
        >
          <Button type="primary" size="small" loading={purchaseCompleting === record.id}>
            매입완료
          </Button>
        </Popconfirm>
      ),
    };
    const statusIdx = columns.findIndex(c => titleOf(c) === '상태');
    if (statusIdx === -1) columns.push(purchaseCompleteColumn);
    else columns.splice(statusIdx, 0, purchaseCompleteColumn);
  }

  // 애니원모터스 사무장 계정은 리포트를 안 보고 등록증 전송이 주 업무라, 진단리포트보다
  // 이전 등록증 컬럼이 먼저 오게 위치를 바꿔준다(사무장 판별은 canConfirmBilling 재사용).
  if (isAnyoneMotors && canConfirmBilling) {
    const reportIdx = columns.findIndex(c => c.key === 'report');
    const regIdx = columns.findIndex(c => c.key === 'transferredRegistration');
    if (reportIdx !== -1 && regIdx !== -1) {
      [columns[reportIdx], columns[regIdx]] = [columns[regIdx], columns[reportIdx]];
    }
  }

  // (진단일시를 맨 앞으로 올리던 블록은 DEFAULT_COLUMN_ORDER 가 대신한다 —
  //  두 곳에서 순서를 건드리면 서로 덮어써서 결과를 예측할 수 없다.)

  // 사용자가 따로 맞춰 둔 게 없으면 기본 순서를 쓴다.
  if (!columnOrder || columnOrder.length === 0) {
    const keyed = new Map(columns.map(c => [colKey(c), c]));
    const front = DEFAULT_COLUMN_ORDER.map(k => keyed.get(k)).filter(Boolean) as typeof columns;
    const rest = columns.filter(c => !DEFAULT_COLUMN_ORDER.includes(colKey(c)));
    columns = [...front, ...rest];
  }

  // 사용자가 바꿔둔 컬럼 순서가 있으면 그대로 적용한다.
  // 저장된 목록에 없는 컬럼(새로 생긴 것·권한에 따라 나타나는 것)은 원래 자리 느낌으로 뒤에 붙인다.
  if (columnOrder && columnOrder.length > 0) {
    const keyed = new Map(columns.map(c => [colKey(c), c]));
    const ordered = columnOrder.map(k => keyed.get(k)).filter(Boolean) as typeof columns;
    const rest = columns.filter(c => !columnOrder.includes(colKey(c)));
    columns = [...ordered, ...rest];
  }

  // 숨긴 열을 빼기 전에 "고를 수 있는 열" 목록을 먼저 떠 둔다(권한에 따라 아예 없는 열은 애초에 목록에도 없어야 한다).
  const selectableColumnKeys = columns.map(colKey);
  // 전부 숨기면 표가 통째로 사라져 복구할 길이 없다 — 하나는 남긴다.
  const visibleColumns = columns.filter(c => !hiddenCols.includes(colKey(c)));
  if (visibleColumns.length > 0) {
    columns = visibleColumns;
  }

  // 월 구분줄은 예약이 아니라 표 안에 끼워 넣은 안내줄이라, 첫 컬럼이 나머지를 colSpan으로
  // 덮어 한 줄 전체를 쓰게 만든다(antd에서 전체폭 행을 그리는 표준 방식).
  const groupedColumns = columns.map((col, idx) => ({
    ...col,
    onCell: (record: IBooking, rowIndex?: number) => {
      if (record.__monthLabel) return { colSpan: idx === 0 ? columns.length : 0 } as object;
      // 컬럼이 원래 갖고 있던 onCell(진단일시의 no-row-click 등)은 그대로 살린다
      const original = (col as { onCell?: (r: IBooking, i?: number) => object }).onCell;
      return original ? original(record, rowIndex) : ({} as object);
    },
    // 제목 왼쪽의 손잡이(⋮⋮)를 보고 끌 수 있다는 걸 알게 한다
    title: (
      <span className="inline-flex items-center gap-1">
        <GripVertical size={12} className="opacity-30 shrink-0" />
        {col.title as React.ReactNode}
      </span>
    ),
    // 제목을 끌어다 놓으면 컬럼 순서가 바뀐다(사람마다 보는 순서가 달라서).
    onHeaderCell: () => ({
      draggable: true,
      onDragStart: (e: React.DragEvent) => {
        dragColKeyRef.current = colKey(col);
        setDraggingColKey(colKey(col));
        e.dataTransfer.effectAllowed = 'move';
        // 끌리는 동안 커서를 따라다니는 반투명 제목(브라우저 기본 고스트가 th 전체라 너무 큼)
        const ghost = document.createElement('div');
        ghost.textContent = String((col as { title?: unknown }).title ?? '');
        ghost.style.cssText =
          'position:absolute;top:-1000px;padding:4px 10px;background:#ede9fe;color:#5b21b6;' +
          'border:1px solid #c4b5fd;border-radius:6px;font-size:12px;font-weight:700;';
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 0, 0);
        setTimeout(() => ghost.remove(), 0);
      },
      onDragOver: (e: React.DragEvent) => {
        e.preventDefault();
        if (!dragColKeyRef.current || dragColKeyRef.current === colKey(col)) return;
        // 칸의 어느 쪽에 가까운지로 "왼쪽에 넣을지 오른쪽에 넣을지"를 정한다
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const side = e.clientX < rect.left + rect.width / 2 ? 'left' : 'right';
        setDropTarget((prev) =>
          prev?.key === colKey(col) && prev.side === side ? prev : { key: colKey(col), side },
        );
      },
      onDragEnd: () => { dragColKeyRef.current = null; setDraggingColKey(null); setDropTarget(null); },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        const side = dropTarget?.key === colKey(col) ? dropTarget.side : 'left';
        moveColumn(dragColKeyRef.current ?? '', colKey(col), side, columns.map(colKey));
        dragColKeyRef.current = null;
        setDraggingColKey(null);
        setDropTarget(null);
      },
      style: {
        cursor: 'grab',
        userSelect: 'none',
        // 끌고 있는 컬럼은 흐리게, 놓일 자리에는 보라색 세로선
        opacity: draggingColKey === colKey(col) ? 0.4 : undefined,
        boxShadow:
          dropTarget?.key === colKey(col)
            ? dropTarget.side === 'left'
              ? 'inset 3px 0 0 #7c3aed'
              : 'inset -3px 0 0 #7c3aed'
            : undefined,
      } as React.CSSProperties,
    }),
    render: (value: unknown, record: IBooking, index: number) => {
      if (record.__monthLabel) {
        return idx === 0
          ? <span className="font-bold text-gray-700">{record.__monthLabel} · {record.__monthCount}건</span>
          : null;
      }
      const original = (col as { render?: (v: unknown, r: IBooking, i: number) => React.ReactNode }).render;
      if (original) return original(value, record, index);
      return value as React.ReactNode;
    },
  })) as typeof columns;

  return (
    <div className="p-4 bg-white rounded-lg shadow-sm">
      <DefaultTableBtn className="justify-between mb-4">
        <div className="flex items-center gap-4">
          <span className="text-gray-500">전체 {filteredData.length}건</span>
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
            <Switch size="small" checked={reportOnly} onChange={setReportOnly} />
            리포트 있는 건만
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
            <Switch size="small" checked={purchasePriceOnly} onChange={setPurchasePriceOnly} />
            매입가 적힌 건만
          </label>
          {router.query.contractWriterMissing === 'true' && (
            <Tag color="orange" closable onClose={() => router.push(router.pathname)}>
              계약서 미작성 건만 표시 중
            </Tag>
          )}
          {router.query.registrationPending === 'true' && (
            <Tag color="green" closable onClose={() => router.push(router.pathname)}>
              등록증 전송 대기 건만 표시 중
            </Tag>
          )}
          {router.query.report === 'true' && (
            <Tag color="blue" closable onClose={() => router.push(router.pathname)}>
              리포트 등록된 건만 표시 중
            </Tag>
          )}
          {router.query.unassigned === 'true' && (
            <Tag color="red" closable onClose={() => router.push(router.pathname)}>
              미배정 건만 표시 중
            </Tag>
          )}
        </div>
        <div className="flex items-center gap-2">
          {/* 컬럼 제목을 끌어서 순서를 바꿀 수 있다는 걸 모르면 아무도 안 쓴다 — 안내를 같이 둔다 */}
          <span className="text-[11px] text-gray-400">컬럼 제목을 끌어서 순서를 바꿀 수 있어요</span>
          {columnOrder && columnOrder.length > 0 && (
            <Button size="small" onClick={resetColumnOrder}>컬럼 순서 초기화</Button>
          )}
          {/* 표시 열 — 29개가 넘는 칸을 다 켜 두면 가로로 한참 밀려서 상태·배정이 화면 밖으로 나간다. */}
          <Popover
            trigger="click"
            placement="bottomRight"
            content={
              <div className="max-h-80 overflow-auto pr-1" style={{ minWidth: 180 }}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] text-gray-400">체크를 끄면 그 열이 숨겨집니다</span>
                  {hiddenCols.length > 0 && (
                    <Button size="small" type="link" className="px-0" onClick={resetHiddenCols}>전체 표시</Button>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  {selectableColumnKeys.map(key => (
                    <Checkbox
                      key={key}
                      checked={!hiddenCols.includes(key)}
                      onChange={e => toggleColumn(key, e.target.checked)}
                    >
                      <span className="text-xs">{key}</span>
                    </Checkbox>
                  ))}
                </div>
              </div>
            }
          >
            <Button size="small">표시 열{hiddenCols.length > 0 ? ` (${hiddenCols.length}개 숨김)` : ''}</Button>
          </Popover>
          <Button type="primary" icon={<RefreshCw size={14} />} onClick={() => fetchBookings()} loading={isLoading}>새로고침</Button>
        </div>
      </DefaultTableBtn>

      {/* 월 선택 / 전체 기간 / 리스트·캘린더 전환 — 기준 날짜는 진단일시(없으면 접수일)라
          "언제 가는 건인지"로 묶인다. */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex flex-wrap items-center gap-3">
          <DatePicker
            picker="month"
            value={selectedMonth}
            onChange={(v) => v && setSelectedMonth(v)}
            allowClear={false}
            format="YYYY년 M월"
            disabled={allPeriod && viewMode === 'list'}
          />
          <Checkbox
            checked={allPeriod}
            disabled={viewMode === 'calendar'}
            onChange={(e) => setAllPeriod(e.target.checked)}
          >
            전체 기간
          </Checkbox>
          <Button size="small" onClick={() => { setSelectedMonth(dayjs()); setAllPeriod(false); }}>
            이번 달
          </Button>
          <span className="text-sm text-gray-500">
            {monthFilter === 'all' ? '전체' : selectedMonth.format('YYYY년 M월')} <b>{sortedData.length}</b>건
            <span className="ml-2 text-xs text-red-500">● 미배정</span>
            <span className="ml-1 text-xs text-blue-500">● 배정</span>
            <span className="ml-1 text-xs text-green-600">● 완료</span>
          </span>
        </div>
        <Segmented
          value={viewMode}
          onChange={(v) => setViewMode(v as 'list' | 'calendar')}
          options={[
            { label: '리스트', value: 'list' },
            { label: '캘린더', value: 'calendar' },
          ]}
        />
      </div>

      {/* 캘린더 — 진단일시 기준으로 그 날 방문할 건을 올려둔다. 건을 누르면 리스트에서
          누른 것과 같은 상세 창이 열린다. */}
      {viewMode === 'calendar' && (
        <div className="border border-gray-100 rounded-lg p-2 mb-4">
          <Calendar
            value={selectedMonth}
            onPanelChange={(v) => { setSelectedMonth(v); setSelectedDayPicked(false); }}
            onSelect={(v) => { setSelectedMonth(v); setSelectedDayPicked(true); }}
            cellRender={(current, info) => {
              if (info.type !== 'date') return info.originNode;
              const day = current.format('YYYY-MM-DD');
              const items = sortedData.filter(
                (b) => (b.preferredDateTime || b.createdAt || '').replace('T', ' ').slice(0, 10) === day,
              );
              if (items.length === 0) return null;
              return (
                <ul className="m-0 p-0 list-none">
                  {items.slice(0, 3).map((b) => {
                    const color =
                      b.status === 'CANCELLED' ? 'text-gray-400'
                        : b.status === 'COMPLETED' ? 'text-green-600'
                          : b.status === 'PENDING' && !b.assignedDriverId ? 'text-red-500'
                            : 'text-blue-500';
                    return (
                      <li
                        key={b.id}
                        className={`truncate text-xs cursor-pointer hover:underline ${color}`}
                        title={`${b.carModel || '차량 정보 없음'} · ${b.carNumber || ''} · ${b.assignedDriverName || '미배정'}`}
                        onClick={(e) => { e.stopPropagation(); openModal(b); }}
                      >
                        ● {b.carModel || b.carNumber || '차량 정보 없음'}
                      </li>
                    );
                  })}
                  {items.length > 3 && (
                    <li className="text-[11px] font-semibold text-violet-500">
                      +{items.length - 3}건 더 · 눌러서 전체 보기
                    </li>
                  )}
                </ul>
              );
            }}
          />
        </div>
      )}

      {/* 날짜를 누르면 그날 전체를 아래에 펼친다 — 칸에는 3건까지만 들어가서
          "+N건 더"가 뜨면 나머지를 볼 방법이 없었다. */}
      {viewMode === 'calendar' && selectedDayItems && (
        <div className="border border-gray-100 rounded-lg mb-4 overflow-hidden">
          <div className="px-4 py-3 bg-gray-50 border-b border-gray-100 flex items-center justify-between">
            <p className="text-sm font-bold text-gray-700">
              {selectedMonth.format('YYYY년 M월 D일 (ddd)')} · {selectedDayItems.length}건
              {selectedDayItems.some((b) => !b.assignedDriverId && b.status !== 'CANCELLED') && (
                <span className="ml-2 text-red-500">
                  · 미배정 {selectedDayItems.filter((b) => !b.assignedDriverId && b.status !== 'CANCELLED').length}건
                </span>
              )}
            </p>
            <span className="text-xs text-gray-400">건을 누르면 상세가 열립니다</span>
          </div>
          <div className="divide-y divide-gray-50 max-h-96 overflow-y-auto">
            {selectedDayItems.length === 0 ? (
              <p className="p-6 text-center text-sm text-gray-400">이 날짜에는 진단이 없습니다.</p>
            ) : (
              selectedDayItems.map((b) => {
                const unassigned = !b.assignedDriverId && b.status !== 'CANCELLED';
                return (
                  <div
                    key={b.id}
                    onClick={() => openModal(b)}
                    className={`px-4 py-2.5 flex items-center gap-3 cursor-pointer ${unassigned ? 'bg-red-50/60' : 'hover:bg-gray-50'}`}
                  >
                    <span className="text-sm font-bold text-gray-700 w-12 shrink-0">
                      {(b.preferredDateTime || '').replace('T', ' ').slice(11, 16) || '-'}
                    </span>
                    <Tag color={statusConfig[b.status]?.color} className="m-0 shrink-0">
                      {statusConfig[b.status]?.label ?? b.status}
                    </Tag>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-gray-900">{b.carNumber}</span>
                        {b.carModel && <span className="text-xs text-gray-500 truncate">{b.carModel}</span>}
                      </div>
                      <p className="text-xs text-gray-400 truncate">
                        {b.dealerName ? `${b.dealerName} · ` : ''}{b.address}
                      </p>
                    </div>
                    {unassigned
                      ? <Tag color="red" className="m-0 shrink-0 font-bold">🔴 미배정</Tag>
                      : <span className="text-xs text-gray-500 shrink-0">{b.assignedDriverName}</span>}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      <div className={viewMode === 'calendar' ? 'hidden' : 'overflow-x-auto'}>
        <DefaultTable<IBooking>
          columns={groupedColumns}
          dataSource={tableData}
          loading={isLoading}
          rowKey="id"
          pagination={{ pageSize, showSizeChanger: true, pageSizeOptions: [20, 50, 100, 200], showTotal: (t) => `${t}건` }}
          onChange={(pagination, _filters, sorter) => {
            const s = Array.isArray(sorter) ? sorter[0] : sorter;
            setIsColumnSorted(!!s?.order);
            // 건수를 바꾸면 그대로 기억한다(페이지 이동으로도 같이 불리므로 값이 바뀔 때만 저장).
            const next = pagination?.pageSize;
            if (next && next !== pageSize) {
              setPageSize(next);
              try {
                localStorage.setItem(pageSizeStorageKey, String(next));
              } catch {}
            }
          }}
          // antd 테이블은 배경색을 <tr>가 아니라 각 <td> 셀 단위로 칠해서, row 클래스에
          // 붙인 옅은 배경(bg-blue-50 등)이 셀 배경에 가려 안 보이는 문제가 있었음 —
          // 셀 배경까지 강제로 덮어써서 실제로 눈에 보이게 함.
          // 차량이전/계약상태 둘 중 하나만 완료면 초록, 둘 다 완료면 파랑.
          // 행 아무 데나 누르면 상세가 열린다("관리 > 상세" 버튼을 없앤 대신).
          // 단, 눌러서 뭔가 하는 칸(버튼·링크·입력칸·스위치·셀렉트, 그리고 더블클릭으로
          // 고치는 진단일시 칸)에서 시작된 클릭은 무시한다 — 안 그러면 리포트를 보려다
          // 모달이 같이 뜨고, 더블클릭 수정도 안 된다.
          onRow={(record) => ({
            onClick: (e) => {
              if (record.__monthLabel) return;
              const el = e.target as HTMLElement;
              if (
                el.closest(
                  'button, a, input, textarea, .no-row-click, .ant-select, .ant-switch, ' +
                  '.ant-input-number, .ant-picker, .ant-popover, .ant-dropdown, .ant-modal',
                )
              ) {
                return;
              }
              openModal(record);
            },
            style: record.__monthLabel ? undefined : { cursor: 'pointer' },
          })}
          rowClassName={(record) => {
            if (record.__monthLabel) return "[&>td]:!bg-gray-100 [&>td]:!py-1.5";
            // 미배정은 왼쪽에 빨간 띠를 세워 목록을 훑을 때 바로 걸리게 한다.
            const unassigned = record.status === 'PENDING' && !record.assignedDriverId;
            const mark = unassigned ? "[&>td:first-child]:!border-l-4 [&>td:first-child]:!border-l-red-500 " : "";
            const both = record.vehicleTransferred && record.contractConfirmed;
            const either = record.vehicleTransferred || record.contractConfirmed;
            return mark + (both ? "[&>td]:!bg-blue-50" : either ? "[&>td]:!bg-green-50" : "");
          }}
        />
      </div>

      <Modal
        /*
          제목에 신청번호를 같이 띄운다.

          전화로 "몇 번 건이요"를 주고받는데 상세를 열어도 번호가 어디에도 없었다 —
          같은 차가 두 번 들어온 경우엔 차량번호로도 구분이 안 된다.
        */
        title={
          editingBooking ? (
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="font-mono text-sm text-gray-400">#{editingBooking.id}</span>
              <span>{editingBooking.carNumber}</span>
              {editingBooking.carModel && (
                <span className="text-sm font-normal text-gray-400">{editingBooking.carModel}</span>
              )}
              {editingBooking.createdAt && (
                <span className="text-xs font-normal text-gray-400">
                  접수 {String(editingBooking.createdAt).replace('T', ' ').slice(0, 16)}
                </span>
              )}
            </div>
          ) : '검차 신청 상세'
        }
        open={isModalOpen}
        onOk={handleUpdate}
        onCancel={() => setIsModalOpen(false)}
        confirmLoading={isUpdating}
        width={1040}
        // 내용이 길어도 창이 화면 밖으로 넘치지 않게 — 넘치는 부분만 안쪽에서 스크롤된다
        styles={{ body: { maxHeight: "calc(100vh - 220px)", overflowY: "auto" } }}
        // 왼쪽 끝에 "예약 취소"를 따로 둔다 — 저장 버튼 옆에 붙이면 잘못 누르기 쉽다.
        // float 대신 flex로 둔다. float는 부모 높이를 늘리지 않아서, 입력칸+버튼이
        // 푸터 밖으로 흘러나가 창 아래쪽에 딱 붙어 보였다.
        footer={
          <div className="flex items-end justify-between gap-4 pb-1">
            {editingBooking?.status === "CANCELLED" ? (
              <span className="text-xs font-semibold text-red-500 leading-8">
                이미 취소된 예약입니다
              </span>
            ) : (
              // 사유 입력칸은 버튼 위에 늘 보이게 둔다 — 팝업 안에 숨겨두면
              // 적는 자리가 있는 줄 모르고 그냥 눌러서 사유 없는 취소 로그가 쌓인다.
              <div className="text-left" style={{ width: 300 }}>
                <Input
                  size="small"
                  placeholder="취소 사유 (예: 고객 변심, 중복 접수)"
                  value={cancelReasonInput}
                  onChange={(e) => setCancelReasonInput(e.target.value)}
                  className="mb-1.5"
                />
                <Popconfirm
                  title="이 예약을 취소할까요?"
                  description={
                    <div style={{ width: 250 }}>
                      <p className="text-xs text-gray-500">
                        배정된 평가사에게 사유와 함께 앱 알림이 갑니다.
                      </p>
                      <p className="text-xs text-gray-400 mt-1">
                        사유: {cancelReasonInput.trim() || "관리자 취소"}
                      </p>
                    </div>
                  }
                  okText="예약 취소"
                  okButtonProps={{ danger: true, loading: cancelling }}
                  cancelText="닫기"
                  onConfirm={handleAdminCancel}
                >
                  <Button danger size="small" block>예약 취소</Button>
                </Popconfirm>
              </div>
            )}

            <div className="flex items-center gap-2">
              <Button onClick={() => setIsModalOpen(false)}>닫기</Button>
              <Button type="primary" loading={isUpdating} onClick={handleUpdate}>
                변경사항 저장
              </Button>
            </div>
          </div>
        }
      >
        {/* 세로로 길어 스크롤을 계속 올렸다 내렸다 해야 해서 두 칸으로 나눴다.
            왼쪽은 "지금 이 건을 어떻게 처리할지"(주소·차량·상태·배정),
            오른쪽은 "기록으로 남기는 것"(오더 기록·정산·메모). 좁은 화면에선 한 칸으로 접힌다. */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-4 py-4 items-start">
          <div className="space-y-4 min-w-0">
          {/* 기본 정보 */}
          <div className="p-3 bg-gray-50 rounded-lg text-sm space-y-2">
            <div>
              <label className="block text-xs font-bold text-gray-400 mb-1">주소</label>
              {!isEditingAddress ? (
                <div className="flex items-start justify-between gap-2 bg-gray-50 rounded px-3 py-2">
                  <span className="text-sm text-gray-700">{tempAddress || <span className="text-gray-300">주소 없음</span>}</span>
                  <Button size="small" onClick={() => setIsEditingAddress(true)}>변경</Button>
                </div>
              ) : (
                <div>
                  <div className="flex gap-2">
                    <Input
                      value={placeQuery}
                      onChange={e => setPlaceQuery(e.target.value)}
                      onPressEnter={searchPlace}
                      placeholder="장소를 입력한 후 검색을 눌러주세요 (예: 도이치오토월드)"
                    />
                    <Button onClick={searchPlace} loading={searchingPlace}>검색</Button>
                    <Button onClick={() => { setIsEditingAddress(false); setShowPlaceResults(false); }}>취소</Button>
                  </div>
                  {showPlaceResults && placeResults.length > 0 && (
                    <div className="mt-2 border rounded overflow-hidden divide-y max-h-48 overflow-y-auto">
                      {placeResults.map((p, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => selectPlace(p)}
                          className="w-full text-left px-3 py-2 hover:bg-gray-50 transition-colors"
                        >
                          <p className="text-sm font-bold text-gray-800">{p.name}</p>
                          <p className="text-xs text-gray-400 mt-0.5">{p.address}</p>
                        </button>
                      ))}
                    </div>
                  )}
                  {/* 시골 지번주소 등 카카오 검색에 안 잡히는 주소를 위한 폴백 —
                      /inspection 고객 페이지와 동일하게 입력한 텍스트를 그대로 등록 가능 */}
                  {showPlaceResults && placeQuery.trim() && (
                    placeResults.length === 0 ? (
                      <div className="mt-2 bg-purple-50 border border-purple-100 rounded p-3">
                        <p className="text-xs text-purple-700 mb-2">
                          검색 결과가 없어요. 시골 지번주소 등은 검색에 안 잡힐 수 있어서, 입력하신 주소를 그대로 등록할 수 있어요.
                        </p>
                        <Button
                          type="primary"
                          size="small"
                          block
                          onClick={() => selectPlace({ name: '', address: placeQuery.trim() })}
                        >
                          &ldquo;{placeQuery.trim()}&rdquo; 그대로 등록하기
                        </Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => selectPlace({ name: '', address: placeQuery.trim() })}
                        className="w-full text-left px-3 py-2 mt-2 border border-dashed rounded text-sm text-gray-600 hover:bg-gray-50 transition-colors"
                      >
                        검색결과에 없나요? <span className="font-bold text-gray-900">&ldquo;{placeQuery.trim()}&rdquo;</span> 그대로 등록하기
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
            {/*
              일정 확정 여부를 글자로도 적는다.

              ⚠ 지금 시스템에는 날짜 칸이 preferredDateTime 하나뿐이다. 고객이 요청한
                시각과 평가사가 확정한 시각이 같은 칸을 쓰므로, 일정이 바뀌면 원래
                요청이 덮어써져 사라진다. 그래서 여기서 "요청 일시"와 "확정 일시"를
                나눠 보여줄 수가 없다 — 없는 걸 있는 척하면 더 나쁘다.
                두 시각을 나누려면 컬럼을 하나 더 만들어야 한다(4단계).
            */}
            {editingBooking?.unconfirmed ? (
              <div className="rounded-lg border border-fuchsia-200 bg-fuchsia-50 px-3 py-2 text-[11px] leading-relaxed text-fuchsia-800">
                <b>일정 미확정</b> — 날짜를 못 잡고 받은 건입니다. 평가사가 가기 전에 고객과 일정을 맞춰야 합니다.
                {editingBooking.unconfirmedReason && (
                  <span className="block mt-0.5 text-fuchsia-600">사유: {editingBooking.unconfirmedReason}</span>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-gray-400">일정 확정됨 — 아래 시각으로 방문합니다.</p>
            )}
            {isSuperAdminView ? (
              <div className="flex items-center gap-2">
                <label className="text-gray-500 shrink-0">진단시작시간</label>
                <Input
                  value={tempPreferredDateTime}
                  onChange={(e) => setTempPreferredDateTime(e.target.value)}
                  placeholder="YYYY-MM-DD HH:mm"
                  className="max-w-[220px]"
                />
                <span className="text-xs text-gray-300">재배정 로직에 영향을 주니 신중하게 변경(슈퍼관리자 전용)</span>
              </div>
            ) : null}
            {isSuperAdminView && (
              <div className="mt-1">
                <Button
                  size="small"
                  loading={retryingAutoAssign}
                  onClick={handleRetryAutoAssign}
                >
                  🔁 수정한 주소/시간으로 배정 초기화 후 자동배정 재시도
                </Button>
                <p className="text-[11px] text-gray-400 mt-1">
                  주소·진단시작시간을 위에서 수정한 뒤 눌러주세요. 배정을 초기화하고 새 조건에 맞는 진단사를 다시 찾습니다 — 기존 담당자에게 페널티가 가지 않습니다.
                </p>
              </div>
            )}
            {!isSuperAdminView && (
              <p className="text-gray-500">진단시작시간: {editingBooking?.preferredDateTime || "-"}</p>
            )}
            <p className="text-gray-500">
              진단완료일시: {editingBooking?.firstCompletedAt ? dayjs(editingBooking.firstCompletedAt).format("YYYY-MM-DD HH:mm") : "-"}
              {(() => {
                const duration = formatDuration(editingBooking?.preferredDateTime, editingBooking?.firstCompletedAt);
                return duration ? <span className="text-gray-400"> (소요시간: {duration})</span> : null;
              })()}
            </p>
            {isSuperAdminView && editingBooking?.transportStatus && (
              <p className="text-gray-500 flex items-start gap-2">
                탁송 가능 여부:
                <span>
                  <Tag color={TRANSPORT_TAG[editingBooking.transportStatus]?.color}>
                    {TRANSPORT_TAG[editingBooking.transportStatus]?.label}
                  </Tag>
                  {transportReasonText(editingBooking) && (
                    <span className="text-gray-500">{transportReasonText(editingBooking)}</span>
                  )}
                  {editingBooking.transportCheckedAt && (
                    <span className="text-gray-400 text-[11px] block mt-0.5">
                      평가사 표시: {dayjs(editingBooking.transportCheckedAt).format("YYYY-MM-DD HH:mm")}
                    </span>
                  )}
                </span>
              </p>
            )}
            {editingBooking?.source && (
              <p className="text-gray-400 flex items-center gap-2">
                출처: <Tag>{editingBooking.source}</Tag>
                <Popconfirm
                  title={editingBooking.source.startsWith('self-') ? "정상접수로 전환할까요?" : "자체접수(외주)로 전환할까요?"}
                  description="담당 진단사 배정은 그대로 유지됩니다. 필요하면 아래에서 다시 배정하세요."
                  onConfirm={() => handleToggleSource(editingBooking)}
                  okText="전환"
                  cancelText="취소"
                >
                  <Button size="small">
                    {editingBooking.source.startsWith('self-') ? "정상접수로 전환" : "자체접수(외주)로 전환"}
                  </Button>
                </Popconfirm>
              </p>
            )}
          </div>

          {/* 차량번호 / 차주 성함 — 간편신청에서 "미정"으로 들어온 건 여기서 채워넣기 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-gray-400 mb-1">차량번호</label>
              <Input
                value={tempCarNumber}
                onChange={e => setTempCarNumber(e.target.value)}
                placeholder="차량번호"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 mb-1">차주 성함</label>
              <Input
                value={tempCarOwner}
                onChange={e => setTempCarOwner(e.target.value)}
                placeholder="차주 성함"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">차량명</label>
            <Input
              value={tempCarModel}
              onChange={e => setTempCarModel(e.target.value)}
              placeholder="예: 그랜저 IG"
            />
          </div>

          {/* 상태 변경 */}
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">상태 변경</label>
            <Select
              className="w-full"
              value={tempStatus}
              onChange={setTempStatus}
              options={Object.keys(statusConfig).map(key => ({ value: key, label: statusConfig[key].label }))}
            />
          </div>

          {/* 진단사 배정 */}
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">진단사 배정</label>
            {/* 자체접수 건은 외주 지정된 평가사만 앱에서 볼 수 있다 — 저장할 때 막히기 전에
                왜 못 고르는지부터 보여준다. 지정된 사람이 아무도 없으면 그것도 알려준다. */}
            {isSelfSource(editingBooking?.source) && (
              <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
                <b>자체접수(외주) 건입니다.</b> &ldquo;외주 처리 가능&rdquo;으로 지정된 평가사만 앱에서 이 건을 볼 수 있어서,
                나머지 평가사는 아래에서 고를 수 없게 해두었습니다. 지정 안 된 평가사에게 배정하면 이 화면에는
                배정된 것으로 보이지만 그 평가사 앱에는 아무것도 뜨지 않습니다.
                {outsourcedDrivers.length === 0 ? (
                  <> {" "}지금 지정된 평가사가 <b>한 명도 없습니다</b> — 위 출처의 &ldquo;정상접수로 전환&rdquo;을 쓰거나,
                  슈퍼관리자가 진단사 계정 관리에서 먼저 지정해 주세요.</>
                ) : (
                  <> {" "}지정된 평가사: <b>{outsourcedDrivers.map(d => d.name).join(", ")}</b></>
                )}
              </div>
            )}
            <div className="flex gap-2">
              {/* value는 문자열, options의 value도 문자열로 맞춘다.
                  숫자 value에 문자열 value를 물리면 antd가 짝을 못 찾아서 이름 대신
                  숫자(진단사 id)를 그대로 그렸다 — 그게 "고르면 숫자로 나오던" 증상이다. */}
              <Select
                className="flex-1"
                placeholder="이름으로 검색하거나 아래 가까운 진단사에서 고르세요"
                value={selectedDriver?.id}
                onChange={(val, opt: any) =>
                  setSelectedDriver({
                    id: String(val),
                    name: driverById(String(val))?.name ?? String(opt?.label ?? ""),
                  })
                }
                options={drivers.map(d => ({
                  value: String(d.id),
                  label: isSelfSource(editingBooking?.source) && !d.canHandleOutsourced
                    ? `${d.name} (외주 불가 — 앱에 안 보임)`
                    : d.name,
                  disabled: isSelfSource(editingBooking?.source) && !d.canHandleOutsourced,
                }))}
                showSearch
                optionFilterProp="label"
                filterOption={(input, option) =>
                  String(option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                allowClear
                onClear={() => setSelectedDriver(null)}
              />
              {selectedDriver && (
                <Button
                  danger
                  onClick={() => {
                    setSelectedDriver(null);
                    setTempStatus('PENDING');
                  }}
                >
                  배정 초기화
                </Button>
              )}
            </div>

            {/* 가까운 진단사 칩 — 누르면 위 선택칸에 담기고, "변경사항 저장"으로 확정된다.
                한 번 클릭에 바로 배정하지 않는 건, 잘못 눌러도 되돌릴 수 있게 하려는 것이다
                (배정되는 순간 그 진단사 폰으로 알림이 간다). */}
            {(loadingNearby || nearbyDrivers.length > 0) && (
              <div className="mt-2">
                <p className="text-xs text-gray-400 mb-1">
                  가까운 진단사 {loadingNearby && <span className="text-gray-300">불러오는 중…</span>}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {nearbyDrivers.map(d => {
                    const picked = String(d.id) === selectedDriver?.id;
                    // 자체접수 건에 외주 미지정 평가사 — 칩으로도 담을 수 없게
                    const blocked = isSelfSource(editingBooking?.source) && !canHandleSelf(String(d.id));
                    return (
                      <button
                        key={d.id}
                        type="button"
                        disabled={blocked}
                        onClick={() => setSelectedDriver({ id: String(d.id), name: d.name })}
                        title={[
                          d.phone,
                          d.isActive ? "활동중" : "비활동",
                          d.locationFresh ? "위치 최신" : "위치 오래됨",
                          d.regionMatch ? "담당지역" : "담당지역 아님",
                          blocked ? "외주 처리 미지정 — 자체접수 건이 앱에 안 보임" : null,
                        ].filter(Boolean).join(" · ")}
                        className={[
                          "px-2.5 py-1 rounded-full border text-xs transition-colors",
                          blocked
                            ? "border-gray-100 bg-gray-50 text-gray-300 line-through cursor-not-allowed"
                            : picked
                            ? "border-blue-500 bg-blue-50 text-blue-600 font-semibold"
                            : "border-gray-200 text-gray-600 hover:border-blue-300 hover:bg-blue-50/40",
                        ].join(" ")}
                      >
                        {/* 활동중이 아니면 바로 옆에 있어도 당장 못 갈 수 있다 — 점으로 구분해둔다 */}
                        <span className={d.isActive && d.locationFresh ? "text-green-500" : "text-gray-300"}>●</span>{" "}
                        {d.name}
                        {d.km != null && <span className="text-gray-400"> {d.km}km</span>}
                        {d.regionMatch && <span className="text-gray-300"> · 담당</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {editingBooking?.cancelledByDriverAt && (
              <p className="text-xs text-orange-500 mt-1">
                🔄 진단사 취소로 재대기 중 ({dayjs(editingBooking.cancelledByDriverAt).format('MM/DD HH:mm')})
              </p>
            )}
            {isSuperAdminView && editingBooking?.urgentCandidate && editingBooking?.status === 'PENDING' && (
              <p className="text-xs text-amber-600 mt-1">
                ⚡ 지역 맞는 진단사는 있지만 활동중인 사람이 없는 당일 건입니다 — 긴급·당일배정 브로드캐스트를 검토해주세요.
              </p>
            )}
            {isSuperAdminView && editingBooking?.remoteTier && (
              <p className="text-xs text-red-500 mt-1">
                {editingBooking.remoteTier === 'remote' ? '🏔 오지' : '🗺 준오지'} 지역입니다(
                {editingBooking.assignedDriverId
                  ? `배정된 진단사(${editingBooking.assignedDriverName || '-'}) 기준 편도 약 ${editingBooking.nearestDriverKm}km`
                  : `가장 가까운 진단사 편도 약 ${editingBooking.nearestDriverKm}km`}
                ) — 필요시 발주사와 가격협상 후 관리자메모에 직접 기록해주세요.
              </p>
            )}
            {(isSuperAdminView || isDirectConsumerView) && editingBooking?.paymentMethod === 'BANK_TRANSFER' && !editingBooking?.depositConfirmed && (
              <div className="mt-2">
                <Button
                  type="primary"
                  block
                  loading={confirmingDeposit}
                  onClick={handleConfirmDeposit}
                >
                  💰 입금 확인 → 배정 진행
                </Button>
                <p className="text-[11px] text-gray-400 mt-1">
                  검차 신청 시 계좌이체를 선택한 건입니다. 실제 입금을 확인한 뒤 눌러주세요 — 그 전까지는 진단사에게 자동배정/알림이 가지 않습니다.
                </p>
              </div>
            )}
            {editingBooking?.status === 'PENDING' && (
              <div className="mt-2">
                <Button
                  danger
                  block
                  loading={broadcasting}
                  disabled={editingBooking?.isUrgent}
                  onClick={handleUrgentBroadcast}
                >
                  {editingBooking?.isUrgent ? '✅ 긴급·당일배정 브로드캐스트 완료' : '🚨 긴급·당일배정으로 전체 브로드캐스트'}
                </Button>
                <p className="text-[11px] text-gray-400 mt-1">
                  스케줄·활동중 여부와 무관하게 승인된 진단사 전원에게 즉시 알림을 보냅니다. 자동배정이 안 되는 당일 긴급 건에만 사용하세요.
                </p>
              </div>
            )}
          </div>

          {/* 매물 참고자료 — 배정을 정하는 자리 바로 아래에 둔다.
              어떤 차인지(교환 이력·침수 등)를 보고 누구를 보낼지 판단하게 된다. */}
          {editingBooking && (
            <ListingReference
              bookingId={editingBooking.id}
              listingUrl={editingBooking.listingUrl}
              data={editingBooking.listingData}
              onRefreshed={next =>
                setEditingBooking(prev => (prev ? { ...prev, listingData: next } : prev))
              }
            />
          )}

          </div>

          <div className="space-y-4 min-w-0">
          {/* 오더 기록 구분선 */}
          <div className="border-t pt-4 lg:border-t-0 lg:pt-0">
            <p className="text-xs font-bold text-gray-400 mb-3 uppercase tracking-wider">오더 기록</p>

            {/* 상품구분 — 비대면검차로 두면 완료 리포트가 고객이 아니라 딜러에게만 발송된다.
                발송 번호를 저장 전에 눈으로 확인할 수 있게 바로 아래에 띄워준다(딜러번호 칸은
                실제로는 "신청자 번호"라, 고객 직접신청 건이면 고객 번호가 들어있을 수 있음) */}
            <div className="mb-3">
              <label className="block text-xs font-bold text-gray-400 mb-1">상품구분</label>
              <Select
                className="w-full"
                value={tempRequestType}
                onChange={value => setTempRequestType(value)}
                placeholder="미지정 (기존 방식대로 발송)"
                allowClear
                options={[
                  { value: 'PURCHASE_ESCORT', label: '구매동행 — 리포트 고객 발송' },
                  { value: 'REMOTE_INSPECTION', label: '비대면검차 — 리포트 딜러 발송' },
                ]}
              />
              {tempRequestType === 'REMOTE_INSPECTION' && (() => {
                // 백엔드와 동일한 우선순위: dealerContact(접수 시 받은 딜러 번호) → contact(신청자 번호)
                const bookingDealerContact = (editingBooking?.dealerContact || "").trim();
                const reportPhone = bookingDealerContact || tempContact.trim();
                return (
                  <p className="text-xs mt-1">
                    {reportPhone ? (
                      <span className="text-blue-600">
                        완료 시 리포트 발송 → <b>{formatPhone(reportPhone)}</b>
                        {!bookingDealerContact && <span className="text-gray-400"> (딜러번호 칸 값)</span>}
                        {' '}· 고객에게는 발송되지 않습니다
                      </span>
                    ) : (
                      <span className="text-red-500">딜러 연락처가 없어 리포트가 발송되지 않습니다</span>
                    )}
                  </p>
                );
              })()}
            </div>

            {/* 딜러이름 / 딜러번호 */}
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1">딜러이름</label>
                <Input
                  value={tempDealerName}
                  onChange={e => setTempDealerName(e.target.value)}
                  placeholder="딜러이름"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1">딜러번호</label>
                <Input
                  value={tempContact}
                  onChange={e => setTempContact(e.target.value)}
                  placeholder="딜러번호"
                />
              </div>
            </div>

            {/* 고객번호 — 접수 시 받은 contact(신청자 번호)와 별개로, 계약 진행 중 확인한 실제 차주 연락처 */}
            <div className="mb-3">
              <label className="block text-xs font-bold text-gray-400 mb-1">고객번호 (차주 연락처)</label>
              <Input
                value={tempCustomerContact}
                onChange={e => setTempCustomerContact(e.target.value)}
                placeholder="01012345678"
              />
            </div>

            {/* 계약서 작성자 */}
            <div className="mb-3">
              <label className="block text-xs font-bold text-gray-400 mb-1">계약서 작성자</label>
              <Input
                value={tempContractWriter}
                onChange={e => setTempContractWriter(e.target.value)}
                placeholder="작성자 성함"
              />
            </div>

            {/* 매입가 = 계약금 + 잔금 */}
            <div className="mb-3">
              <label className="block text-xs font-bold text-gray-400 mb-1">매입가 (만원) — 계약금 + 잔금</label>
              <div className="flex gap-2 items-center">
                <InputNumber
                  className="w-full"
                  value={tempContractDeposit}
                  onChange={val => setTempContractDeposit(val)}
                  disabled={!canEditContractMoney}
                  placeholder="계약금"
                  min={0}
                  formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
                />
                <span className="text-gray-400">+</span>
                <InputNumber
                  className="w-full"
                  value={tempContractBalance}
                  onChange={val => setTempContractBalance(val)}
                  disabled={!canEditContractMoney}
                  placeholder="잔금"
                  min={0}
                  formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
                />
              </div>
              <p className="text-xs text-gray-400 mt-1">
                합계: {((tempContractDeposit || 0) + (tempContractBalance || 0)).toLocaleString()}만원
              </p>
              {!canEditContractMoney && (
                <p className="text-[11px] text-gray-400 mt-0.5">
                  매입·계약 금액은 청구 확인 권한이 있는 계정만 고칠 수 있습니다. (보기 전용)
                </p>
              )}
            </div>

            {/* 구전 금액 */}
            <div className="mb-3">
              <label className="block text-xs font-bold text-gray-400 mb-1">구전 (만원)</label>
              <InputNumber
                className="w-full"
                value={tempOldDealerFee}
                onChange={val => setTempOldDealerFee(val)}
                disabled={!canEditContractMoney}
                placeholder="예: 50"
                min={0}
                formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
              />
            </div>

            <Checkbox
              checked={tempVehicleTransferred}
              onChange={e => setTempVehicleTransferred(e.target.checked)}
            >
              차량 이전 완료
            </Checkbox>

            {/* 계약 확인은 금액을 확정하는 행위라 금액 칸과 같은 권한으로 묶는다.
                차량 이전 완료는 현장 진행 상황이라 그대로 열어 둔다. */}
            <Checkbox
              className="ml-4"
              checked={tempContractConfirmed}
              disabled={!canEditContractMoney}
              onChange={e => setTempContractConfirmed(e.target.checked)}
            >
              계약 확인 완료
            </Checkbox>
          </div>

          {/*
            발주사 청구 — 슈퍼관리자 전용.

            원래 이 칸이 "진단사 정산" 섹션 안에 끼어 있었다. 그래서 바로 옆의
            "기타 비용/인센티브"나 "추가금"에 금액을 넣으면 발주사에도 청구되는 줄 알고
            넣었다가, 정산서에는 한 푼도 안 올라가는 일이 실제로 있었다(2026-12-02).
            두 돈은 방향이 반대다 — 하나는 회사가 평가사에게 주는 돈이고,
            다른 하나는 회사가 발주사에게 받는 돈이다. 섹션을 갈라 둔다.
          */}
          {isSuperAdminView && (
            <div className="border-t pt-4">
              <p className="text-xs font-bold text-gray-400 mb-1 uppercase tracking-wider">발주사 청구</p>
              <p className="text-[11px] text-gray-400 mb-3">회사가 발주사에게 <b>받는</b> 금액입니다.</p>

              <div className="mb-3">
                <label className="block text-xs font-bold text-gray-400 mb-1">
                  발주사 청구액 — 이 건의 <span className="text-gray-600">총액</span> (VAT포함, 원)
                  {editingBooking?.remoteTier === 'remote' && (
                    <span className="ml-1 text-[11px] font-normal text-red-500">오지건 — 단가표상 117,000~127,000원 협의, 직접 입력 필요</span>
                  )}
                </label>
                <InputNumber
                  className="w-full"
                  value={tempCompanyBillingAmount}
                  onChange={val => setTempCompanyBillingAmount(val)}
                  placeholder="예: 120000 (오지·수입차 등 협의 금액)"
                  min={0}
                  step={1000}
                  formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
                />
                {/* 비워두면 얼마가 청구되는지를 숫자로 보여준다 — "자동계산됩니다"라고만
                    적어두면 얼마인지 몰라서 더 받아야 할 건을 그냥 넘긴다. */}
                {editingBooking && (
                  <p className="mt-1 text-[11px] text-gray-500">
                    {tempCompanyBillingAmount != null ? (
                      <>이 건은 <b className="text-gray-800">{tempCompanyBillingAmount.toLocaleString()}원</b>으로 청구됩니다(직접 입력).</>
                    ) : (
                      <>비워두면 단가표대로 <b className="text-gray-800">{billingListPrice(editingBooking).toLocaleString()}원</b>이 청구됩니다.</>
                    )}
                  </p>
                )}

              </div>

              {/* 단가를 바꾸는 게 아니라 "더" 받는 칸. 주차비·톨비 같은 실비가 여기로 온다.
                  위 칸에 총액을 계산해 적게 두면 언젠가 틀린 금액이 청구서에 올라간다. */}
              <div className="mb-3 rounded border border-blue-100 bg-blue-50/60 p-3">
                <label className="block text-xs font-bold text-blue-700 mb-1">
                  추가 청구 (원)
                  <span className="ml-1 font-normal text-[11px] text-blue-500">주차비·톨비 등 — 위 금액에 그대로 더해집니다</span>
                </label>
                <InputNumber
                  className="w-full mb-2"
                  value={tempCompanyExtraCharge}
                  onChange={val => setTempCompanyExtraCharge(val)}
                  placeholder="예: 4500"
                  min={0}
                  step={500}
                  formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
                />
                <Input
                  value={tempCompanyExtraChargeMemo}
                  onChange={e => setTempCompanyExtraChargeMemo(e.target.value)}
                  placeholder="무엇에 대한 금액인지 (예: 주차비, 왕복 톨비) — 청구서에 같이 나갑니다"
                />
                {/* 발주사가 실제로 얼마를 내게 되는지 한 줄로 보여준다. */}
                {editingBooking && !!tempCompanyExtraCharge && (
                  <p className="mt-1.5 text-[11px] font-bold text-blue-700">
                    이 건 청구액 {(tempCompanyBillingAmount ?? billingListPrice(editingBooking)).toLocaleString()}원
                    {' + '}{tempCompanyExtraCharge.toLocaleString()}원
                    {' = '}{((tempCompanyBillingAmount ?? billingListPrice(editingBooking)) + tempCompanyExtraCharge).toLocaleString()}원
                  </p>
                )}
                {!tempCompanyExtraCharge && tempCompanyExtraChargeMemo.trim() && (
                  <p className="mt-1.5 text-[11px] font-bold text-red-500">
                    사유만 있고 금액이 비어 있습니다 — 이대로 저장하면 청구되지 않습니다.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* 진단사 정산 — 슈퍼관리자 전용 */}
          {isSuperAdminView && (
            <div className="border-t pt-4">
              <p className="text-xs font-bold text-gray-400 mb-1 uppercase tracking-wider">진단사 정산</p>
              {/* 이 한 줄이 없어서 기타비를 넣고 발주사에 청구된 줄 알았던 일이 있었다. */}
              <p className="text-[11px] text-gray-400 mb-3">
                회사가 평가사에게 <b>주는</b> 금액입니다. 아래 칸들은 <b className="text-gray-500">발주사 청구액과 무관</b>합니다 —
                발주사에도 더 받으셔야 하면 위 &ldquo;발주사 청구&rdquo;에 따로 적어주세요.
              </p>

              <div className="mb-3">
                <label className="block text-xs font-bold text-gray-400 mb-1">
                  오지/준오지/긴급 추가금 (원)
                  {editingBooking?.remoteTier && (
                    <span className="ml-1 text-[11px] font-normal text-red-500">
                      {editingBooking.remoteTier === 'remote' ? '오지' : '준오지'}
                      {editingBooking.isUrgent ? ' · 긴급' : ''} 건 — 기본값 제안됨
                    </span>
                  )}
                </label>
                <InputNumber
                  className="w-full"
                  value={tempRemoteBonus}
                  onChange={val => setTempRemoteBonus(val)}
                  placeholder="예: 20000"
                  min={0}
                  step={1000}
                  formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
                />
              </div>

              <div className="mb-3">
                <label className="block text-xs font-bold text-gray-400 mb-1">
                  평가사 추가 지급 — 톨비·주차비·인센티브 (원)
                  {/* 발주사에게 받는 돈으로 오해하고 여기 적는 일이 있었다. 어디로 가는 돈인지 칸 옆에 적어 둔다. */}
                  <span className="ml-1 font-normal text-[11px] text-orange-500">평가사에게 더 주는 금액</span>
                </label>
                <InputNumber
                  className="w-full mb-2"
                  value={tempExtraFee}
                  onChange={val => setTempExtraFee(val)}
                  placeholder="예: 10000 (유류비, 톨비, 고생하신 것에 대한 성과급 등)"
                  min={0}
                  step={1000}
                  formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
                />
                <Input
                  value={tempExtraFeeMemo}
                  onChange={e => setTempExtraFeeMemo(e.target.value)}
                  placeholder="무엇에 대한 금액인지 메모 (예: 왕복 톨비, 고생하셔서 인센티브 등)"
                />
                {/* 금액을 지우고 메모만 남겨두면 넣은 줄 알고 넘어간다 — 실제로 그랬다. */}
                {!tempExtraFee && tempExtraFeeMemo.trim() && (
                  <p className="mt-1 text-[11px] font-bold text-red-500">
                    메모만 있고 금액이 비어 있습니다 — 이대로 저장하면 지급액에 반영되지 않습니다.
                  </p>
                )}
                {/* 이 돈을 발주사에게도 받아야 하는 경우가 실제로 있다(주차비·톨비 등 실비).
                    어디로 가야 하는지 길을 적어 두지 않으면 또 여기에만 적고 끝난다. */}
                <p className="mt-1 text-[11px] text-gray-400">
                  발주사에게도 받으셔야 하면 위 <b className="text-blue-600">&ldquo;추가 청구&rdquo;</b>에 같은 금액을 한 번 더 적으세요
                  (여기는 평가사에게 주는 돈, 거기는 발주사에게 받는 돈이라 각각 적어야 합니다).
                </p>
              </div>

              <div className="mb-3">
                <label className="block text-xs font-bold text-gray-400 mb-1">클레임 차감액 (원)</label>
                <InputNumber
                  className="w-full"
                  value={tempClaimDeduction}
                  onChange={val => setTempClaimDeduction(val)}
                  placeholder="예: 30000"
                  min={0}
                  step={1000}
                  formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
                />
              </div>

              {editingBooking?.assignedByAgentId && (
                <div className="mb-3 bg-violet-50 border border-violet-100 rounded p-3">
                  <label className="block text-xs font-bold text-violet-500 mb-1">
                    에이전트 관리수당 (원) — 배정한 에이전트 본인 몫, 실제 진단자 정산과 별개
                  </label>
                  <InputNumber
                    className="w-full mb-2"
                    value={tempAgentBonus}
                    onChange={val => setTempAgentBonus(val)}
                    placeholder="예: 10000 (일반 배정 +1만/진단평가사 배정 +5천 기본 제안)"
                    min={0}
                    step={1000}
                    formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
                  />
                  <Input
                    value={tempAgentBonusMemo}
                    onChange={e => setTempAgentBonusMemo(e.target.value)}
                    placeholder="메모 (예: 일반평가사 배정, 라운딩 이관 등)"
                  />
                </div>
              )}

              {(() => {
                const assignedDriver = drivers.find(d => String(d.id) === String(editingBooking?.assignedDriverId));
                const baseFee = assignedDriver?.tier ? BASE_FEE_BY_TIER[assignedDriver.tier] : null;
                if (baseFee == null) return null;
                const total = baseFee + (tempRemoteBonus || 0) + (tempExtraFee || 0) - (tempClaimDeduction || 0);
                return (
                  <p className="text-xs text-gray-500 bg-gray-50 rounded px-3 py-2">
                    기본 진단비 {baseFee.toLocaleString()}원 + 추가금 {(tempRemoteBonus || 0).toLocaleString()}원
                    + 기타 {(tempExtraFee || 0).toLocaleString()}원 − 클레임 {(tempClaimDeduction || 0).toLocaleString()}원
                    {' = '}<b className="text-gray-800">평가사 지급 총액 {total.toLocaleString()}원</b>
                  </p>
                );
              })()}
            </div>
          )}

          {/* 접수 시 입력된 요청사항 — adminMemo에 아직 반영 안 된 과거 건(이 기능 배포 이전 접수)만
              표시. 배포 이후 접수 건은 백엔드에서 접수 시점에 이미 관리자 메모로 복사해서 넣어준다. */}
          {editingBooking?.additionalMemo && !tempMemo.includes(editingBooking.additionalMemo) && (
            <div>
              <label className="block text-xs font-bold text-amber-500 mb-1">⚠️ 접수 시 입력된 요청사항 (원본, 관리자 메모에 미반영)</label>
              <p className="text-xs text-gray-600 bg-amber-50 rounded px-3 py-2 whitespace-pre-wrap">{editingBooking.additionalMemo}</p>
            </div>
          )}

          {/*
            리포트·서류.

            전에는 목록에만 있어서, 상세를 열어 둔 채로는 리포트를 못 열었다 — 창을 닫고
            목록에서 그 줄을 다시 찾아야 했다.

            ⚠ 버튼이 꺼져 있으면 왜 꺼졌는지 같이 적는다. 이유 없이 회색이면 고장인지
              아직 때가 아닌지 알 수 없고, 그러면 전화가 온다.
          */}
          {editingBooking && (
            <div className="border-t pt-4">
              <p className="text-xs font-bold text-gray-400 mb-2 uppercase tracking-wider">리포트 · 서류</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="small"
                  type="primary"
                  ghost
                  disabled={editingBooking.status !== 'COMPLETED' || !editingBooking.carHash}
                  icon={<Eye size={14} />}
                  onClick={() => window.open(`/report/${editingBooking.carHash}`, '_blank')}
                >
                  리포트 보기
                </Button>
                <Button
                  size="small"
                  disabled={editingBooking.status !== 'COMPLETED'}
                  loading={loadingRegId === editingBooking.id}
                  icon={<FileText size={14} />}
                  onClick={() => handleViewRegistration(editingBooking)}
                >
                  등록증 보기
                </Button>
                <Button
                  size="small"
                  disabled={editingBooking.status !== 'COMPLETED' || isReportEditExpired(editingBooking)}
                  icon={<PenSquare size={14} />}
                  onClick={() => router.push(`/report/edit?bookingId=${editingBooking.id}`)}
                >
                  {isReportEditExpired(editingBooking) ? '수정마감' : '리포트 수정'}
                </Button>
              </div>
              <p className="text-[11px] text-gray-400 mt-1.5">
                {editingBooking.status !== 'COMPLETED'
                  ? '검차가 아직 끝나지 않아 리포트를 열 수 없습니다.'
                  : !editingBooking.carHash
                    ? '검차는 끝났지만 리포트가 아직 등록되지 않았습니다.'
                    : isReportEditExpired(editingBooking)
                      ? '리포트 수정 기간이 지났습니다. 보기만 가능합니다.'
                      : '리포트가 등록되어 있습니다.'}
              </p>
            </div>
          )}

          {/* 관리자 메모 */}
          <div className="border-t pt-4">
            <p className="text-xs font-bold text-gray-400 mb-2 uppercase tracking-wider">메모</p>
            <label className="block text-xs font-bold text-gray-400 mb-1">관리자 메모</label>
            <Input.TextArea value={tempMemo} onChange={e => setTempMemo(e.target.value)} rows={3} placeholder="진단사에게 전달할 내용을 입력하세요." />
          </div>

          {/* 처리 이력 — 읽기 전용.
              배정이 조용히 바뀌거나 사라졌을 때 "누가 언제" 를 되짚을 수 있는 유일한 자리다.
              기록이 없다고 아무 일도 없었다는 뜻은 아니다(2026-12-15 이전 건은 기록 자체가 없다). */}
          <div className="border-t pt-4">
            <p className="text-xs font-bold text-gray-400 mb-2 uppercase tracking-wider">처리 이력</p>
            {loadingChangeLogs ? (
              <p className="text-[11px] text-gray-400">불러오는 중...</p>
            ) : changeLogs.length === 0 ? (
              <p className="text-[11px] text-gray-400">기록된 변경이 없습니다. (2026-12-15 이전 변경은 기록되지 않았습니다)</p>
            ) : (
              <ul className="space-y-1">
                {changeLogs.map(log => (
                  <li key={log.id} className="text-[11px] text-gray-600 flex flex-wrap gap-x-1.5">
                    <span className="text-gray-400 tabular-nums">{formatChangeLogTime(log.createdAt)}</span>
                    <span className="font-bold text-gray-700">{CHANGE_LOG_FIELD_LABEL[log.field] ?? log.field}</span>
                    <span>
                      {changeLogValue(log.field, log.beforeValue)}
                      <span className="text-gray-400 mx-0.5">→</span>
                      <span className="font-bold">{changeLogValue(log.field, log.afterValue)}</span>
                    </span>
                    <span className="text-gray-400">{log.actor ? `· ${log.actor}` : "· 기록 없음"}</span>
                    {log.reason ? <span className="text-gray-400">· {log.reason}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
          </div>
        </div>
      </Modal>

      {/* 진단사/매니저 수정 요청 모달 */}
      <Modal
        title={`수정 요청 — ${requestTarget?.carNumber}`}
        open={!!requestTarget}
        onOk={handleSendRequest}
        onCancel={() => setRequestTarget(null)}
        confirmLoading={requesting}
        okText="SMS 보내기"
        okButtonProps={{ danger: true }}
        cancelText="취소"
      >
        <div className="py-2 space-y-3">
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">받는 사람</label>
            <Select
              className="w-full"
              placeholder="진단사 또는 진단매니저 선택"
              value={requestRecipientId}
              onChange={setRequestRecipientId}
              options={drivers.map(d => ({
                value: d.id,
                label: String(d.id) === requestTarget?.assignedDriverId ? `${d.name} (배정 진단사)` : d.name,
              }))}
              showSearch
              optionFilterProp="label"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">사진 카테고리 (선택)</label>
            <Select
              className="w-full"
              allowClear
              placeholder="어느 부분인지 선택"
              value={requestCategory}
              onChange={setRequestCategory}
              options={[
                { value: '외관', label: '외관' },
                { value: '실내', label: '실내' },
                { value: '엔진룸', label: '엔진룸' },
                { value: '휠', label: '휠' },
                { value: '하부', label: '하부' },
                { value: '계기판', label: '계기판' },
                { value: '손상', label: '손상' },
                { value: '기타', label: '기타' },
              ]}
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">전달할 내용 (선택)</label>
            <Input.TextArea
              value={requestMessage}
              onChange={e => setRequestMessage(e.target.value)}
              rows={3}
              placeholder="예: 2번째 사진이 흐릿해서 재촬영이 필요해요. (비워두면 기본 안내문구로 발송)"
            />
          </div>
          <p className="text-[11px] text-gray-400">
            링크 없이 짧은 안내 SMS만 발송돼요 — 받는 사람이 앱에서 직접 &ldquo;진단 내역 보기 → 수정하기&rdquo;로 들어가서 확인해야 해요.
          </p>
        </div>
      </Modal>

      {/* 계약서 미작성 건 가격 재안내 문자 모달 (애니원모터스 전용) */}
      <Modal
        title={`가격 재안내 문자 — ${followupTarget?.carNumber}`}
        open={!!followupTarget}
        onOk={confirmSendFollowup}
        onCancel={() => setFollowupTarget(null)}
        confirmLoading={sendingFollowup}
        okText="보내기"
        okButtonProps={{ disabled: !followupToDealer && !followupToCustomer }}
        cancelText="닫기"
      >
        <div className="py-2 space-y-3">
          <Alert
            type="info"
            showIcon
            message="보낼 대상을 체크하고 보내기를 누르세요. 건당 50원(VAT 포함)이며 대상별로 한 번만 보낼 수 있어요."
          />
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Checkbox
                checked={followupToDealer}
                disabled={!!followupTarget?.priceFollowupSentToDealerAt}
                onChange={e => setFollowupToDealer(e.target.checked)}
              >
                딜러에게 전송{followupTarget?.priceFollowupSentToDealerAt ? ' (전송완료)' : ''}
              </Checkbox>
              <Input
                size="small"
                value={followupDealerPhone}
                onChange={e => setFollowupDealerPhone(e.target.value)}
                disabled={!followupToDealer || !!followupTarget?.priceFollowupSentToDealerAt}
                placeholder="딜러 연락처"
                className="max-w-[160px]"
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                checked={followupToCustomer}
                disabled={!!followupTarget?.priceFollowupSentToCustomerAt}
                onChange={e => setFollowupToCustomer(e.target.checked)}
              >
                차주에게 전송{followupTarget?.priceFollowupSentToCustomerAt ? ' (전송완료)' : ''}
              </Checkbox>
              <Input
                size="small"
                value={followupCustomerPhone}
                onChange={e => setFollowupCustomerPhone(e.target.value)}
                disabled={!followupToCustomer || !!followupTarget?.priceFollowupSentToCustomerAt}
                placeholder="차주 연락처"
                className="max-w-[160px]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">보낼 문구 (수정 불가)</label>
            <div className="whitespace-pre-wrap text-sm bg-gray-50 border border-gray-200 rounded-lg p-3 max-h-64 overflow-y-auto">
              {PRICE_FOLLOWUP_PREVIEW.join('\n')}
            </div>
          </div>
        </div>
      </Modal>

      {/* 명의이전 등록증 전송 모달 (애니원모터스 전용) */}
      <Modal
        title={`등록증 전송 — ${registrationTarget?.carNumber}`}
        open={!!registrationTarget}
        onOk={confirmSendRegistration}
        onCancel={() => setRegistrationTarget(null)}
        confirmLoading={uploadingRegistration}
        okText="보내기"
        okButtonProps={{ disabled: !sendToDealer && !sendToCustomer }}
        cancelText="닫기"
      >
        <div className="py-2 space-y-3">
          <Alert
            type="info"
            showIcon
            message="사진은 선택하는 즉시 자동으로 저장돼요. 딜러/고객에게 SMS로 전달하고 싶을 때만 아래 체크하고 보내기를 누르세요(건당 50원, VAT 포함, 대상별 1회만 전송 가능)."
          />
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Checkbox
                checked={sendToDealer}
                disabled={!!registrationTarget?.registrationSentToDealerAt}
                onChange={e => setSendToDealer(e.target.checked)}
              >
                딜러에게 전송{registrationTarget?.registrationSentToDealerAt ? ' (전송완료)' : ''}
              </Checkbox>
              <Input
                size="small"
                value={dealerPhone}
                onChange={e => setDealerPhone(e.target.value)}
                disabled={!sendToDealer || !!registrationTarget?.registrationSentToDealerAt}
                placeholder="딜러 연락처"
                className="max-w-[160px]"
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                checked={sendToCustomer}
                disabled={!!registrationTarget?.registrationSentToCustomerAt}
                onChange={e => setSendToCustomer(e.target.checked)}
              >
                고객에게 전송{registrationTarget?.registrationSentToCustomerAt ? ' (전송완료)' : ''}
              </Checkbox>
              <Input
                size="small"
                value={customerPhone}
                onChange={e => setCustomerPhone(e.target.value)}
                disabled={!sendToCustomer || !!registrationTarget?.registrationSentToCustomerAt}
                placeholder="고객 연락처"
                className="max-w-[160px]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">이전된 자동차등록증 사진</label>
            {/* 등록증은 글씨가 작아서 모달 안 썸네일로는 번호를 못 읽는다 — 사진을 클릭하면
                antd Image 프리뷰(확대/축소·회전)로 크게 본다. 예전엔 사진을 클릭하면 파일
                선택창이 떠서 확대가 아예 불가능했고, 실수로 클릭하면 잘 올려둔 사진을 다시
                고르게 되는 문제도 있었다. 그래서 "교체"는 드래그앤드롭과 아래 [파일 올리기]
                버튼 두 가지로만 하고, 사진 클릭은 확대 전용으로 분리했다. */}
            <div
              onDragOver={e => { e.preventDefault(); setIsDraggingRegistration(true); }}
              onDragLeave={() => setIsDraggingRegistration(false)}
              onDrop={e => {
                e.preventDefault();
                setIsDraggingRegistration(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleSelectRegistrationFile(file);
              }}
              className={`rounded border border-dashed transition-colors mb-2 ${
                isDraggingRegistration ? 'border-violet-500 bg-violet-50' : 'border-gray-200'
              }`}
            >
              {registrationPreview || registrationTarget?.transferredRegistrationUrl ? (
                <Image
                  src={registrationPreview || registrationTarget?.transferredRegistrationUrl || ''}
                  alt={registrationPreview ? '등록증 미리보기' : '보낸 등록증'}
                  wrapperClassName="w-full"
                  className="w-full max-h-64 object-contain rounded"
                  preview={{ mask: '클릭하면 확대' }}
                />
              ) : (
                <div
                  onClick={() => registrationFileInputRef.current?.click()}
                  className="w-full h-32 flex items-center justify-center text-gray-300 text-sm cursor-pointer hover:bg-gray-50 rounded"
                >
                  사진을 여기로 끌어다 놓거나, 아래 [파일 올리기] 버튼을 눌러주세요
                </div>
              )}
            </div>
            <Button
              size="small"
              onClick={() => registrationFileInputRef.current?.click()}
              className="mb-2"
            >
              {registrationPreview || registrationTarget?.transferredRegistrationUrl ? '사진 변경 (파일 올리기)' : '파일 올리기'}
            </Button>
            <input
              ref={registrationFileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={e => {
                const file = e.target.files?.[0];
                if (file) handleSelectRegistrationFile(file);
              }}
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">전달할 내용</label>
            <Input.TextArea
              value={registrationMessage}
              onChange={e => setRegistrationMessage(e.target.value)}
              rows={2}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default React.memo(BookingList);
