import { getDefaultLayout, IDefaultLayoutPage, IPageHeader } from "@/components/layout/default-layout";
import { ISO8601DateTime } from "@/types/common";
import { Button, DatePicker, InputNumber, Popconfirm, Select, Table, Tag, message } from "antd";
import { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { FileDown, Search } from "lucide-react";
import { useSession } from "next-auth/react";
import React, { useState } from "react";
import * as XLSX from "xlsx";
import { BANK_LINE } from "@/lib/bank";

// 발주사 청구 단가표(VAT포함, 원) — 기본/준오지/오지/긴급은 고정 단가.
// 수입차 등 단가표에 아예 없는 예외건만 관리자가 booking.companyBillingAmount에
// 직접 입력한 값으로 대체한다. 준오지와 긴급이 겹쳐도 더 높은 단가 하나만 적용
// (둘 다 97,000원이라 실질적으로 동일). 오지는 협의 범위(117,000~127,000원)였던 걸
// 117,000원으로 통일.
const BASE_PRICE = 77_000;
const SEMI_REMOTE_OR_URGENT_PRICE = 97_000;
const REMOTE_PRICE = 117_000;
const EXPORT_VIDEO_SURCHARGE = 15_000;
const VAT_RATE = 0.1;

// 등급별 기본 진단비(원, VAT포함) — booking-list.tsx 진단사 정산 미리보기와 동일 기준.
// 여기서 어긋나면 대시보드에서 건별로 보던 금액이랑 이 월별 합계가 안 맞게 되니 두 곳 다 같이 고칠 것.
const BASE_FEE_BY_TIER: Record<string, number> = { general: 50000, certified: 60000, agent: 65000 };
const WITHHOLDING_RATE = 0.033; // 3.3% 사업소득 원천징수

// 진단사 추가금(원) — 등급별로 다르다. 규정표의 "평가사 지급 기준"(준오지 73,000 /
// 오지 85,000)은 인증 등급 기준이라 인증·에이전트에는 그 차액(+13,000 / +25,000)을 쓰고,
// 일반 등급은 그보다 낮은 +10,000 / +20,000을 적용한다.
// 규정을 바꾸면 booking-list.tsx의 제안값과 ChavatarApp settlement-history.tsx도 같이
// 고쳐야 세 화면 금액이 어긋나지 않는다.
const BONUS_BY_TIER: Record<string, { semiRemote: number; remote: number; urgent: number }> = {
  general:   { semiRemote: 10000, remote: 20000, urgent: 10000 }, // 준오지 60,000 / 오지 70,000
  certified: { semiRemote: 13000, remote: 25000, urgent: 13000 }, // 준오지 73,000 / 오지 85,000
  agent:     { semiRemote: 13000, remote: 25000, urgent: 13000 }, // 준오지 78,000 / 오지 90,000
};
const TIER_LABEL: Record<string, string> = { general: '일반', certified: '인증', agent: '에이전트' };

interface ISettlementRow {
  id: number;
  no: number;
  dealerName: string;
  preferredDateTime: string;
  region: string;
  address: string;
  carModel: string;
  carNumber: string;
  assignedDriverName: string;
  grossPriceInclVat: number; // 단가(VAT포함) — 추가 청구 전 금액
  extraCharge: number; // 이 건에 더 붙인 추가 청구(VAT포함, 주차비·톨비 등)
  extraChargeMemo: string | null;
  claimDeduction: number; // 안심케어 클레임 확정 시 진단사 지급액에서 차감할 금액(원) — 정보 표시용, 발주사 청구액엔 미반영
  priceInclVat: number; // 발주사 청구액(VAT포함)
  priceExclVat: number; // 위 값의 공급가액(VAT제외) — 화면에 1차로 노출할 값
  rowVat: number;
  remoteTier?: 'semi_remote' | 'remote' | null;
  isUrgent: boolean;
  isExportBooking: boolean;
  isManualPrice: boolean; // companyBillingAmount로 수동 입력된 예외건인지
  isFreeClaim: boolean; // 클레임 보상으로 발주사 청구를 0원 처리한 건(= "취소해준 건")
  listPriceInclVat: number; // 무료처리와 무관한 단가표 정가 — 무료로 포기한 매출을 계산하는 데 씀
  source: string;
}

interface IBooking {
  id: number;
  carNumber: string;
  carModel?: string | null;
  dealerName: string;
  contact: string;
  address: string;
  preferredDateTime: string;
  status: string;
  assignedDriverId?: string | null;
  assignedDriverName?: string | null;
  remoteTier?: 'semi_remote' | 'remote' | null;
  isUrgent?: boolean;
  isExportBooking?: boolean;
  companyBillingAmount?: number | null;
  claimDeduction?: number | null;
  remoteBonus?: number | null;
  extraFee?: number | null;
  // 건별 추가 청구(VAT포함) — 단가를 덮어쓰는 companyBillingAmount와 달리 "더하는" 값이다.
  companyExtraCharge?: number | null;
  companyExtraChargeMemo?: string | null;
  // 묶음 진단 — 서버가 판정해서 내려준다(bookings.service.ts attachBundleInfo).
  // 한 번 이동해서 여러 대를 보는 것 자체가 효율이라, 묶음 건에는 오지/긴급 할증을
  // 아예 붙이지 않는다(대표건도 예외 없음).
  bundleKey?: string | null;
  bundleSize?: number;
  contractWriter?: string;
  source?: string;
  // 상품구분 — 구매동행/비대면검차. 둘 다 현장 직접지급 건이라 진단사 월지급액에서 제외된다.
  requestType?: 'PURCHASE_ESCORT' | 'REMOTE_INSPECTION' | null;
  createdAt: ISO8601DateTime;
}

// 수출건/구매동행/비대면검차는 비용을 받는 즉시 진단사에게 직접 지급하고 있어서, 월정산
// 지급액에 다시 넣으면 이중지급이 된다. 진단사 앱 settlement-history.tsx의 isDirectPaidBooking과
// 반드시 같은 기준이어야 한다 — 다르면 진단사에게 보이는 금액과 실지급액이 어긋난다.
const isDirectPaidBooking = (b: IBooking) =>
  !!b.isExportBooking ||
  b.source === 'CARVIOR_INSPECTION' ||
  b.requestType === 'PURCHASE_ESCORT' ||
  b.requestType === 'REMOTE_INSPECTION';

interface IDriver {
  id: number;
  name: string;
  tier?: string | null;
}

interface IPayrollRow {
  driverId: string;
  driverName: string;
  tier: string;
  count: number; // 월정산으로 지급할 건수(직접지급 건은 빠져 있음)
  directPaidCount: number; // 수출/구매동행/비대면검차 — 이미 직접 지급해서 이 정산에서 뺀 건수
  claimTotal: number; // 이번 달 이 진단사한테 걸린 클레임 차감 합계(원) — 얼마나 깎였는지 바로 보이게
  freeCount: number; // 이 진단사 담당 건 중 클레임 보상으로 발주사에 무료처리된 건수
  bonusTotal: number; // 오지·준오지·긴급 추가금 합계 — 지급기준액이 어떻게 나온 건지 보이게
  grossTotal: number; // 기본진단비+추가금+기타-클레임 합계(세전, VAT포함 기준)
  withholding: number; // 3.3% 원천징수액
  netTotal: number; // 실지급액
}

// 주소에서 시/도 or 시/군/구 추출
function extractRegion(address: string): string {
  if (!address) return '-';
  const parts = address.split(' ');
  return parts.slice(0, 2).join(' ');
}

// 이 건의 청구액에 뭐가 적용됐는지 한눈에 보이게 — 엑셀 텍스트 열용
function remoteTierLabel(r: Pick<ISettlementRow, 'remoteTier' | 'isUrgent' | 'isExportBooking' | 'isManualPrice' | 'extraCharge'>): string {
  const parts: string[] = [];
  if (r.remoteTier === 'remote') parts.push('오지');
  if (r.remoteTier === 'semi_remote') parts.push('준오지');
  if (r.isUrgent) parts.push('긴급');
  if (r.isExportBooking) parts.push('수출');
  if (r.isManualPrice) parts.push('수동입력');
  if ((r.extraCharge ?? 0) > 0) parts.push('추가청구');
  return parts.length > 0 ? parts.join('+') : '기본';
}

// 발주사 청구 단가 계산(VAT포함, 클레임 차감 전 그로스 금액) — 수입차 등 단가표에 없는
// 예외건만 companyBillingAmount 수동 입력값을 쓰고, 나머지는 전부 고정 단가로 계산된다.
function computeGrossPrice(b: IBooking): { grossPrice: number; isManualPrice: boolean } {
  if (b.companyBillingAmount != null) {
    return { grossPrice: b.companyBillingAmount, isManualPrice: true };
  }
  return { grossPrice: computeListPrice(b), isManualPrice: false };
}

// 자동 적용 시작 시점(방문예정일 기준). 8월 이전 건은 이미 그 달 기준으로 정산·지급이
// 끝났으므로 소급하지 않고 저장된 값만 쓴다 — 이 값을 앞당기면 지난달 지급액이 소급해서
// 올라가 보이므로 실제 소급 지급을 결정한 게 아니면 건드리지 말 것.
// 대시보드와 앱(settlement-history.tsx)이 같은 기준이어야 평가사가 보는 금액이 어긋나지 않는다.
const BONUS_AUTO_FROM = '2026-08';

// 등급별 차등은 9월부터다. 8월은 등급 구분 없이 규정표 그대로(준오지 +13,000 / 오지 +25,000)
// 적용한다 — 8월 정산 기준을 바꾸지 않기로 했고, 등급을 나눈 건 9월부터의 결정이라서다.
const TIER_SPLIT_FROM = '2026-09';
const BONUS_BEFORE_TIER_SPLIT = { semiRemote: 13000, remote: 25000, urgent: 13000 };

// 오지/준오지/긴급 추가금(진단사 지급분) — 금액은 위 BONUS_BY_TIER 참고(등급별로 다름).
// 발주사 청구는 remoteTier만 보고 자동 할증되는데 진단사 추가금은 관리자가 예약 수정 모달을
// 열어 저장해야만 들어가는 수동 값이라 계속 누락됐다(8월 해당 28건 중 20건 미입력).
// null(=관리자가 손대지 않음)이면 이 기본값을 자동 적용하고, 0은 "일부러 0원"이라 존중한다.
export function effectiveRemoteBonus(
  b: {
    remoteTier?: 'semi_remote' | 'remote' | null;
    isUrgent?: boolean;
    remoteBonus?: number | null;
    preferredDateTime?: string;
    bundleKey?: string | null;
    bundleSize?: number;
  },
  tier?: string | null,
): number {
  // 관리자가 직접 넣은 금액은 묶음이든 아니든 그대로 존중한다(현장 사정으로 더 챙겨준 경우 등).
  if (b.remoteBonus != null) return b.remoteBonus;
  // 묶음 건에는 오지/긴급 추가금을 붙이지 않는다 — 한 번 이동해서 여러 대를 보는 것
  // 자체가 효율이라 이동 할증 사유가 없다는 기준(발주사 청구도 같은 기준으로 낮춘다).
  if (b.bundleKey != null && (b.bundleSize ?? 1) > 1) return 0;
  const visitedAt = b.preferredDateTime || '';
  if (visitedAt < BONUS_AUTO_FROM) return 0; // 그 이전 달은 이미 정산이 끝나서 손대지 않는다
  const rate =
    visitedAt < TIER_SPLIT_FROM
      ? BONUS_BEFORE_TIER_SPLIT
      : BONUS_BY_TIER[tier || 'general'] ?? BONUS_BY_TIER.general;
  return (b.remoteTier === 'remote' ? rate.remote : b.remoteTier === 'semi_remote' ? rate.semiRemote : 0) + (b.isUrgent ? rate.urgent : 0);
}

// 무료처리(companyBillingAmount=0) 여부와 무관한 단가표 "정가". 무료로 해준 건이 원래
// 얼마짜리였는지를 알아야 회사가 포기한 매출을 계산할 수 있어서 따로 분리했다.
function computeListPrice(b: IBooking): number {
  // 묶음 진단은 오지/긴급 할증을 적용하지 않는다 — 한 장소로 한 번 이동해서 여러 대를
  // 보는 구조라 건별 이동 부담이 없다고 보고, 전 건을 기본 단가로 청구한다.
  // 수출 촬영 할증은 차마다 실제로 하는 작업이라 그대로 붙는다.
  const inBundle = b.bundleKey != null && (b.bundleSize ?? 1) > 1;
  if (!inBundle && b.remoteTier === 'remote') return REMOTE_PRICE;
  let base = BASE_PRICE;
  if (!inBundle && (b.remoteTier === 'semi_remote' || b.isUrgent)) base = SEMI_REMOTE_OR_URGENT_PRICE;
  if (b.isExportBooking) base += EXPORT_VIDEO_SURCHARGE;
  return base;
}

const SettlementPage: IDefaultLayoutPage = () => {
  const { data: session } = useSession();
  const [selectedMonth, setSelectedMonth] = useState<dayjs.Dayjs | null>(dayjs());
  const [selectedSource, setSelectedSource] = useState<string | undefined>(
    session?.user?.company || undefined
  );
  const [rows, setRows] = useState<ISettlementRow[]>([]);
  const [payrollRows, setPayrollRows] = useState<IPayrollRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [etcCost, setEtcCost] = useState<number | null>(null);
  // 진단사별로 청구 내역을 걸러보는 용도 — 조회 결과 안에서만 필터링(재조회 없음)
  const [selectedDriver, setSelectedDriver] = useState<string | undefined>(undefined);

  const API_BASE = process.env.NEXT_PUBLIC_API_ENDPOINT || 'http://localhost:4000/api/v1';
  const INTERNAL_HEADERS = { 'x-internal-key': process.env.NEXT_PUBLIC_STORE_ITEMS_INTERNAL_KEY ?? '' };

  // 기타비용은 예전엔 이 state로만 있어서 새로 조회할 때마다 0으로 초기화됐음 — 발주사+정산월
  // 조합으로 백엔드에 저장해서 다시 조회해도 값이 유지되게 함.
  const saveEtcCost = async (source: string | undefined, month: dayjs.Dayjs | null, amount: number | null) => {
    if (!source || !month) return;
    try {
      await fetch(`${API_BASE}/admin/settlement-extra-cost`, {
        method: 'PATCH',
        headers: { ...INTERNAL_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, month: month.format('YYYY-MM'), amount: amount ?? 0 }),
      });
    } catch {
      message.error('기타비용 저장에 실패했습니다.');
    }
  };

  const handleEtcCostChange = (value: number | null) => {
    setEtcCost(value);
    saveEtcCost(selectedSource, selectedMonth, value);
  };

  // 클레임 보상으로 발주사와 "이 건 무료" 협의한 경우 — companyBillingAmount를 0원으로
  // 직접입력(기존 booking-list.tsx 수정모달에 있던 필드와 동일)해서 이 건 청구액만 0으로
  // 만든다. 취소하면 다시 null로 돌려서 단가표 자동계산으로 복귀.
  const handleSetFreeClaim = async (id: number, free: boolean) => {
    try {
      const res = await fetch(`${API_BASE}/external/request/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyBillingAmount: free ? 0 : null }),
      });
      if (!res.ok) throw new Error();
      message.success(free ? '클레임으로 무료 처리했습니다.' : '무료 처리를 취소했습니다.');
      handleSearch(false);
    } catch {
      message.error('처리에 실패했습니다.');
    }
  };

  // resetFilter=false면 진단사 필터를 유지한 채로 목록만 새로고침 — "클레임 무료처리"
  // 토글 뒤에 재조회할 때 필터가 매번 풀리던 문제 때문에 분리함(월/발주사 바꿔서 진짜
  // 새로 조회할 때만 true).
  const handleSearch = async (resetFilter = true) => {
    if (!selectedMonth) {
      message.warning("월을 선택해주세요.");
      return;
    }
    setIsLoading(true);
    try {
      const url = new URL(`${API_BASE}/external/request/list`);
      if (selectedSource) url.searchParams.set('source', selectedSource);

      const [res, driversRes] = await Promise.all([
        fetch(url.toString()),
        fetch(`${API_BASE}/drivers`),
      ]);
      if (!res.ok) throw new Error();
      const all: IBooking[] = await res.json();
      const driversData = driversRes.ok ? await driversRes.json() : [];
      const drivers: IDriver[] = Array.isArray(driversData) ? driversData : driversData.data || [];
      const tierById = new Map(drivers.map(d => [String(d.id), d.tier || 'general']));
      const nameById = new Map(drivers.map(d => [String(d.id), d.name]));

      // 저장해둔 기타비용 불러오기(발주사+정산월 기준) — "전체" 조회일 땐 특정 발주사 하나로
      // 안 좁혀져서 저장/조회 대상이 모호하므로 스킵(입력만 가능, 저장은 소스 선택 시에만)
      if (selectedSource) {
        try {
          const etcRes = await fetch(
            `${API_BASE}/admin/settlement-extra-cost?source=${encodeURIComponent(selectedSource)}&month=${selectedMonth.format('YYYY-MM')}`,
            { headers: INTERNAL_HEADERS },
          );
          if (etcRes.ok) {
            const etcData = await etcRes.json();
            setEtcCost(etcData.amount || null);
          }
        } catch {}
      } else {
        setEtcCost(null);
      }

      // 선택한 월 + COMPLETED 상태만 필터 — 접수일이 아니라 방문예정일(preferredDateTime)
      // 기준으로 잡아야 실제로 그 달에 수행한 진단 건과 청구 내역이 일치한다.
      const monthStr = selectedMonth.format('YYYY-MM');
      const filtered = all
        .filter(
          (b) =>
            b.status === 'COMPLETED' &&
            (b.preferredDateTime || '').startsWith(monthStr)
        )
        // 방문일자 최근순(내림차순) 정렬
        .sort((a, b) => (b.preferredDateTime || '').localeCompare(a.preferredDateTime || ''));

      setRows(
        filtered.map((b, i) => {
          const { grossPrice, isManualPrice } = computeGrossPrice(b);
          // 클레임 차감은 진단사 지급액(아래 "진단사 지급금액" 섹션)에서만 반영한다 — 발주사
          // 청구액과는 별개 흐름. 발주사한테 무료로 해주기로 한 건은 이 건의
          // companyBillingAmount를 관리자가 직접 0원으로 입력해서 처리(적용사항 태그는
          // 클레임이 걸려있었다는 정보용으로만 남겨둠, 금액엔 영향 없음).
          const claimDeduction = b.claimDeduction || 0;
          // 건별 추가 청구(주차비·톨비 등)는 단가에 그대로 더해진다. VAT는 아래에서
          // 단가와 똑같이 총액 기준으로 역산되므로, 4,500을 적으면 발주사는 4,500원을 더 낸다.
          const extraCharge = b.companyExtraCharge || 0;
          const priceInclVat = grossPrice + extraCharge;
          const priceExclVat = Math.round(priceInclVat / (1 + VAT_RATE));
          const rowVat = priceInclVat - priceExclVat;
          return {
            id: b.id,
            no: i + 1,
            dealerName: b.dealerName,
            preferredDateTime: b.preferredDateTime,
            region: extractRegion(b.address),
            address: b.address,
            carModel: b.carModel || '-',
            carNumber: b.carNumber,
            assignedDriverName: b.assignedDriverName || '-',
            grossPriceInclVat: grossPrice,
            extraCharge,
            extraChargeMemo: b.companyExtraChargeMemo || null,
            claimDeduction,
            priceInclVat,
            priceExclVat,
            rowVat,
            remoteTier: b.remoteTier,
            isUrgent: !!b.isUrgent,
            isExportBooking: !!b.isExportBooking,
            isManualPrice,
            isFreeClaim: b.companyBillingAmount === 0,
            listPriceInclVat: computeListPrice(b),
            source: b.source || '-',
          };
        })
      );

      // 진단사 지급금액 — 같은 발주사 필터(selectedSource) 범위 안에서 진단사별로 합산.
      // "전체" 조회면 자연히 전체 발주사 기준 지급액이 된다.
      const byDriver = new Map<string, { count: number; grossTotal: number; claimTotal: number; freeCount: number; bonusTotal: number; directPaidCount: number }>();
      for (const b of filtered) {
        if (!b.assignedDriverId) continue;
        const driverId = String(b.assignedDriverId);
        const prev = byDriver.get(driverId) || { count: 0, grossTotal: 0, claimTotal: 0, freeCount: 0, bonusTotal: 0, directPaidCount: 0 };
        // 직접지급 건은 금액·건수 모두 지급액 집계에서 빼되, 몇 건이었는지는 따로 세서
        // 화면에 보여준다(진단은 했는데 지급액에 안 잡히는 이유를 알 수 있어야 함).
        if (isDirectPaidBooking(b)) {
          byDriver.set(driverId, { ...prev, directPaidCount: prev.directPaidCount + 1 });
          continue;
        }
        const tier = tierById.get(driverId) || 'general';
        const baseFee = BASE_FEE_BY_TIER[tier] ?? BASE_FEE_BY_TIER.general;
        const claim = b.claimDeduction || 0;
        const bonus = effectiveRemoteBonus(b, tier);
        const gross = baseFee + bonus + (b.extraFee || 0) - claim;
        byDriver.set(driverId, {
          count: prev.count + 1,
          grossTotal: prev.grossTotal + gross,
          claimTotal: prev.claimTotal + claim,
          freeCount: prev.freeCount + (b.companyBillingAmount === 0 ? 1 : 0),
          bonusTotal: prev.bonusTotal + bonus,
          directPaidCount: prev.directPaidCount,
        });
      }
      const payroll: IPayrollRow[] = Array.from(byDriver.entries()).map(([driverId, { count, grossTotal, claimTotal, freeCount, bonusTotal, directPaidCount }]) => {
        const withholding = Math.round(grossTotal * WITHHOLDING_RATE);
        return {
          driverId,
          driverName: nameById.get(driverId) || `#${driverId}`,
          tier: tierById.get(driverId) || 'general',
          count,
          freeCount,
          bonusTotal,
          claimTotal,
          grossTotal,
          withholding,
          directPaidCount,
          netTotal: grossTotal - withholding,
        };
      });
      payroll.sort((a, b) => b.netTotal - a.netTotal);
      setPayrollRows(payroll);
      if (resetFilter) setSelectedDriver(undefined); // 새로 조회할 때만 이전 필터 초기화
    } catch {
      message.error("데이터 로드 실패");
    } finally {
      setIsLoading(false);
    }
  };

  // 진단사 필터용 — 이번 조회 결과에 실제로 등장한 이름만 뽑는다(전체 진단사 목록 아님)
  const driverOptions = Array.from(new Set(rows.map(r => r.assignedDriverName).filter(n => n && n !== '-'))).sort();
  const displayRows = selectedDriver ? rows.filter(r => r.assignedDriverName === selectedDriver) : rows;
  const displayPayrollRows = selectedDriver ? payrollRows.filter(r => r.driverName === selectedDriver) : payrollRows;

  // --- 집계 --- 단가표 금액은 전부 VAT포함 기준이라, 합계(VAT포함)를 먼저 구하고 공급가액/
  // 부가세는 거꾸로 역산한다(1.1로 나눔) — 건별로 반올림하면 합계가 어긋날 수 있어 총액
  // 기준으로 한 번만 반올림한다. 클레임 차감은 진단사 지급액에서만 반영되므로 여기 합계에는
  // 안 들어간다 — 무료로 해주기로 한 건은 그 건의 companyBillingAmount를 0원으로 입력해서 처리.
  const totalClaimDeduction = rows.reduce((sum, r) => sum + r.claimDeduction, 0);
  const totalInclVat = rows.reduce((sum, r) => sum + r.priceInclVat, 0);
  const supplyTotal = Math.round(totalInclVat / (1 + VAT_RATE));
  const vat = totalInclVat - supplyTotal;
  const grandTotal = totalInclVat + (etcCost || 0);

  // --- 클레임 손익 ---
  // 클레임이 나면 돈이 두 군데서 움직이는데 화면상 서로 떨어져 있어서 "그래서 회사는 얼마
  // 손해냐"가 한눈에 안 보였다. 두 가지를 여기서 합쳐준다.
  //   (1) 발주사 무료처리: 그 건 청구를 0원으로 → 회사가 매출을 포기. 단, 포기하는 건
  //       "청구액(VAT포함)"이 아니라 "공급가액"이다. 부가세는 원래 국가에 낼 돈이라 회사 손해가 아님.
  //   (2) 진단사 클레임 차감: 진단사에게 줄 돈이 줄어듦 → 회사 원가 회수.
  // 무료로 해줘도 진단사에게 줄 진단비는 그대로 나가므로, 1건 무료의 실제 타격은 마진
  // (1만원)이 아니라 공급가액 전액(7만원)이다 — 이걸 착각해서 "몇 건 갈음하면 되지?"를
  // 잘못 계산하기 쉬워서, 포기 매출을 건수·금액으로 같이 보여준다.
  const freeRows = rows.filter(r => r.isFreeClaim);
  const freeSupplyTotal = freeRows.reduce((sum, r) => sum + Math.round(r.listPriceInclVat / (1 + VAT_RATE)), 0);
  // 양수면 회사 부담, 음수면 회사에 남는 금액
  const claimNetBurden = freeSupplyTotal - totalClaimDeduction;

  // --- 엑셀 내보내기 ---
  const handleExport = () => {
    if (rows.length === 0) {
      message.warning("조회된 데이터가 없습니다.");
      return;
    }

    const monthLabel = selectedMonth?.format('YYYY년 MM월') ?? '';

    // 데이터 행
    const dataRows = rows.map((r) => ({
      'No.': r.no,
      '상사명/딜러명': r.dealerName,
      '방문일자': r.preferredDateTime,
      '지역': r.region,
      '방문장소': r.address,
      '차종': r.carModel,
      '차량번호': r.carNumber,
      '담당 진단사': r.assignedDriverName,
      '적용사항': remoteTierLabel(r),
      '클레임차감': r.claimDeduction || '',
      '추가청구': r.extraCharge || '',
      '추가청구 사유': r.extraChargeMemo || '',
      '청구금액(VAT제외)': r.priceExclVat,
      '청구금액(VAT포함)': r.priceInclVat,
    }));

    // 합계 행 — 청구금액(VAT포함) 열에 이어서 적는다
    const summaryRows = [
      {},
      { '상사명/딜러명': '총 건수', '청구금액(VAT포함)': `${rows.length}건` },
      // 클레임 손익(포기 매출/진단사 차감/회사 부담)은 원가가 드러나는 내부 숫자라 엑셀에는
      // 넣지 않는다 — 이 파일은 발주사에 그대로 보내는 청구서다. 화면에서는 슈퍼관리자에게만 보인다.
      { '상사명/딜러명': '공급가액(검차비)', '청구금액(VAT포함)': supplyTotal },
      { '상사명/딜러명': '부가세', '청구금액(VAT포함)': vat },
      { '상사명/딜러명': '검차비 합계(VAT포함)', '청구금액(VAT포함)': totalInclVat },
      { '상사명/딜러명': '기타비용(추가 청구, 부가세 없음)', '청구금액(VAT포함)': etcCost || 0 },
      {},
      { '상사명/딜러명': '★ 총 입금해주실 금액', '청구금액(VAT포함)': grandTotal },
      { '상사명/딜러명': '★ 입금계좌번호', '차량번호': BANK_LINE },
    ];

    const ws = XLSX.utils.json_to_sheet([...dataRows, ...summaryRows]);

    // 열 너비 설정
    ws['!cols'] = [
      { wch: 6 },   // No.
      { wch: 18 },  // 상사명
      { wch: 18 },  // 방문일자
      { wch: 12 },  // 지역
      { wch: 40 },  // 방문장소
      { wch: 12 },  // 차종
      { wch: 14 },  // 차량번호
      { wch: 10 },  // 담당 진단사
      { wch: 14 },  // 적용사항
      { wch: 12 },  // 클레임차감
      { wch: 12 },  // 추가청구
      { wch: 20 },  // 추가청구 사유
      { wch: 16 },  // 청구금액(VAT제외)
      { wch: 16 },  // 청구금액(VAT포함)
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${monthLabel} 정산`);
    XLSX.writeFile(wb, `카비어_정산_${selectedMonth?.format('YYYYMM')}.xlsx`);
  };

  // --- 진단사 지급금액 엑셀 내보내기(세무용, 3.3% 원천징수) ---
  const handleExportPayroll = () => {
    if (payrollRows.length === 0) {
      message.warning("조회된 데이터가 없습니다.");
      return;
    }
    const monthLabel = selectedMonth?.format('YYYY년 MM월') ?? '';
    const dataRows = payrollRows.map((r) => ({
      '진단사명': r.driverName,
      '등급': TIER_LABEL[r.tier] || r.tier,
      '완료건수': r.count,
      '직접지급건수': r.directPaidCount || '',
      '오지긴급추가금': r.bonusTotal || '',
      '무료처리건수': r.freeCount || '',
      '클레임차감': r.claimTotal || '',
      '지급기준액': r.grossTotal,
      '3.3% 원천징수': r.withholding,
      '실지급액': r.netTotal,
    }));
    const ws = XLSX.utils.json_to_sheet(dataRows);
    ws['!cols'] = [{ wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${monthLabel} 진단사 지급`);
    XLSX.writeFile(wb, `카비어_진단사지급_${selectedMonth?.format('YYYYMM')}.xlsx`);
  };

  const isSuperAdmin = session?.user?.role === 'SUPER_ADMIN';

  const payrollColumns: ColumnsType<IPayrollRow> = [
    { title: '진단사명', dataIndex: 'driverName', width: 120 },
    { title: '등급', dataIndex: 'tier', width: 90, render: (v: string) => TIER_LABEL[v] || v },
    { title: '완료건수', dataIndex: 'count', width: 90, align: 'right' },
    {
      title: '직접지급',
      dataIndex: 'directPaidCount',
      width: 100,
      align: 'right',
      // 수출/구매동행/비대면검차 — 비용 받는 즉시 이미 지급한 건이라 완료건수·지급액에서 빠져 있다.
      // 진단은 했는데 왜 지급액에 안 잡히는지 여기서 확인할 수 있어야 해서 별도 열로 둔다.
      render: (v: number) => v > 0 ? <span className="text-teal-600">{v}건</span> : <span className="text-gray-300">-</span>,
    },
    {
      title: '오지·긴급 추가금',
      dataIndex: 'bonusTotal',
      width: 130,
      align: 'right',
      render: (v: number) => v > 0 ? <span className="text-blue-600">+₩{v.toLocaleString()}</span> : <span className="text-gray-300">-</span>,
    },
    {
      title: '무료처리',
      dataIndex: 'freeCount',
      width: 90,
      align: 'right',
      // 이 진단사가 진단한 건 중 발주사에 무료로 나간 건수 — 진단사에게는 진단비가 그대로
      // 지급되므로 지급액에는 영향이 없다. "이 사람 때문에 몇 건이 무료로 나갔나"를 보는 열.
      render: (v: number) => v > 0 ? <span className="text-purple-600">{v}건</span> : <span className="text-gray-300">-</span>,
    },
    {
      title: '클레임차감',
      dataIndex: 'claimTotal',
      width: 120,
      align: 'right',
      render: (v: number) => v > 0 ? <span className="text-purple-600">-₩{v.toLocaleString()}</span> : <span className="text-gray-300">-</span>,
    },
    { title: '지급기준액', dataIndex: 'grossTotal', width: 130, align: 'right', render: (v: number) => `₩${v.toLocaleString()}` },
    { title: '3.3% 원천징수', dataIndex: 'withholding', width: 130, align: 'right', render: (v: number) => `-₩${v.toLocaleString()}` },
    {
      title: '실지급액',
      dataIndex: 'netTotal',
      width: 150,
      align: 'right',
      render: (v: number) => <b className={v < 0 ? 'text-red-600' : ''}>₩{v.toLocaleString()}</b>,
    },
  ];

  const columns: ColumnsType<ISettlementRow> = [
    { title: 'No.', dataIndex: 'no', width: 55, align: 'center' },
    { title: '상사명/딜러명', dataIndex: 'dealerName', width: 140 },
    { title: '방문일자', dataIndex: 'preferredDateTime', width: 130 },
    { title: '지역', dataIndex: 'region', width: 100 },
    { title: '방문장소', dataIndex: 'address', ellipsis: true },
    { title: '차종', dataIndex: 'carModel', width: 100 },
    { title: '차량번호', dataIndex: 'carNumber', width: 120 },
    { title: '담당 진단사', dataIndex: 'assignedDriverName', width: 100 },
    {
      title: '적용사항',
      key: 'applied',
      width: 150,
      align: 'center',
      render: (_, r) => {
        const isFreeClaim = r.isManualPrice && r.grossPriceInclVat === 0;
        return (
          <div className="flex flex-wrap gap-1 justify-center">
            {r.remoteTier === 'remote' && <Tag color="volcano">오지</Tag>}
            {r.remoteTier === 'semi_remote' && <Tag color="orange">준오지</Tag>}
            {r.isUrgent && <Tag color="red">긴급</Tag>}
            {r.isExportBooking && <Tag color="blue">수출</Tag>}
            {r.isManualPrice && !isFreeClaim && <Tag>수동입력</Tag>}
            {/* 단가에 더 붙은 금액 — 왜 이 건만 금액이 다른지 목록에서 바로 보여야 한다 */}
            {r.extraCharge > 0 && (
              <Tag color="geekblue" title={r.extraChargeMemo ?? undefined}>
                +{r.extraCharge.toLocaleString()}
              </Tag>
            )}
            {r.claimDeduction > 0 && <Tag color="purple" title="발주사 청구액엔 미반영, 진단사 지급액에서만 차감">클레임(지급액차감) -₩{r.claimDeduction.toLocaleString()}</Tag>}
            {!r.remoteTier && !r.isUrgent && !r.isExportBooking && !r.isManualPrice && r.claimDeduction === 0 && (
              <span className="text-gray-300 text-xs">기본</span>
            )}
            {isFreeClaim ? (
              <Popconfirm title="이 건 클레임 무료 처리를 취소할까요?" okText="취소하기" cancelText="닫기" onConfirm={() => handleSetFreeClaim(r.id, false)}>
                <Tag color="magenta" style={{ cursor: 'pointer' }}>클레임 무료처리 ✕</Tag>
              </Popconfirm>
            ) : (
              <Popconfirm title="이 건을 클레임으로 무료 처리(청구액 0원)할까요?" okText="무료처리" cancelText="취소" onConfirm={() => handleSetFreeClaim(r.id, true)}>
                <Button size="small" type="dashed">+클레임 처리</Button>
              </Popconfirm>
            )}
          </div>
        );
      },
    },
    {
      title: '청구금액 (VAT제외)',
      dataIndex: 'priceExclVat',
      width: 150,
      align: 'right',
      render: (v: number, r) => (
        <div>
          <div className="font-semibold">₩{v.toLocaleString()}</div>
          <div className="text-xs text-gray-400">+VAT ₩{r.rowVat.toLocaleString()}</div>
        </div>
      ),
    },
    ...(isSuperAdmin
      ? [{
          title: '출처',
          dataIndex: 'source',
          width: 120,
          render: (v: string) => <Tag>{v}</Tag>,
        }]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* 검색 조건 */}
      <div className="bg-white rounded-lg shadow-sm p-5 flex flex-wrap items-end gap-4">
        <div>
          <label className="block text-xs font-bold text-gray-400 mb-1">정산 월 (방문예정일 기준)</label>
          <DatePicker
            picker="month"
            value={selectedMonth}
            onChange={setSelectedMonth}
            format="YYYY년 MM월"
          />
        </div>

        {isSuperAdmin && (
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">발주사</label>
            <Select
              style={{ width: 160 }}
              placeholder="전체"
              allowClear
              value={selectedSource}
              onChange={setSelectedSource}
              options={[
                { label: '전체', value: undefined },
                { label: '애니원 모터스', value: 'anyone-motors' },
                // 발주사 추가 시 여기에 추가
              ]}
            />
          </div>
        )}

        {rows.length > 0 && (
          <div>
            <label className="block text-xs font-bold text-gray-400 mb-1">진단사</label>
            <Select
              style={{ width: 140 }}
              placeholder="전체"
              allowClear
              value={selectedDriver}
              onChange={setSelectedDriver}
              options={[
                { label: '전체', value: undefined },
                ...driverOptions.map(name => ({ label: name, value: name })),
              ]}
            />
          </div>
        )}

        <div>
          {/*
            예약 수정 모달에도 "기타 비용"이 있는데 그쪽은 평가사에게 주는 돈이다.
            이름이 똑같아서, 발주사에 청구하려고 모달 쪽에 넣었다가 청구서에는
            한 푼도 안 올라가는 일이 있었다(2026-12-02). 이름을 갈라 둔다.

            그리고 이 칸은 발주사를 고르기 전까지 disabled다(금액을 발주사+월 조합으로
            저장하니까). 왜 안 눌리는지는 안 적혀 있어서, 칸이 흐린 채로 그냥
            지나쳐 버린다 — 이유를 칸 밑에 적어 둔다.
          */}
          <label className="block text-xs font-bold text-gray-400 mb-1">
            발주사 추가 청구 (원)
          </label>
          <InputNumber
            style={{ width: 160 }}
            value={etcCost}
            onChange={handleEtcCostChange}
            placeholder={selectedSource ? '예: 4500' : '발주사를 먼저 고르세요'}
            min={0}
            disabled={!selectedSource}
            formatter={val => val ? `${Number(val).toLocaleString()}` : ''}
          />
          {selectedSource ? (
            <p className="mt-1 text-[11px] text-blue-500" style={{ maxWidth: 260 }}>
              받을 금액 그대로 적으세요 — 부가세를 붙이지 않고 그대로 총액에 더합니다.
              적는 즉시 저장됩니다(조회 다시 눌러 확인).
            </p>
          ) : (
            <p className="mt-1 text-[11px] font-bold text-orange-500" style={{ maxWidth: 260 }}>
              ← 위 &ldquo;발주사&rdquo;를 &lsquo;전체&rsquo;가 아닌 특정 발주사로 골라야 입력할 수 있습니다.
            </p>
          )}
        </div>

        <Button
          type="primary"
          icon={<Search size={14} />}
          onClick={() => handleSearch()}
          loading={isLoading}
        >
          조회
        </Button>

        <Button
          icon={<FileDown size={14} />}
          onClick={handleExport}
          disabled={rows.length === 0}
        >
          엑셀 다운로드
        </Button>
      </div>

      {/* 테이블 */}
      <div className="bg-white rounded-lg shadow-sm p-5">
        <Table
          columns={columns}
          dataSource={displayRows}
          rowKey="id"
          loading={isLoading}
          pagination={false}
          summary={() =>
            rows.length > 0 ? (
              <Table.Summary fixed>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={9} align="right">
                    총 건수{selectedDriver ? ` (${selectedDriver} 필터 적용 중, 전체 ${rows.length}건)` : ''}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    {displayRows.length}건
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                {/* 클레임 손익은 원가(진단사 지급액)가 드러나는 내부 숫자라 슈퍼관리자에게만 —
                    발주사 계정으로 이 화면을 보면 청구 관련 줄만 보인다. */}
                {isSuperAdmin && (totalClaimDeduction > 0 || freeRows.length > 0) && (
                  <>
                    <Table.Summary.Row className="text-purple-600">
                      <Table.Summary.Cell index={0} colSpan={9} align="right">
                        (클레임 ①) 발주사 무료처리 {freeRows.length}건 — 포기한 매출(공급가액)
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={1} align="right">
                        -₩{freeSupplyTotal.toLocaleString()}
                      </Table.Summary.Cell>
                    </Table.Summary.Row>
                    <Table.Summary.Row className="text-purple-600">
                      <Table.Summary.Cell index={0} colSpan={9} align="right">
                        (클레임 ②) 진단사 지급액에서 차감 — 발주사 청구액엔 미반영
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={1} align="right">
                        +₩{totalClaimDeduction.toLocaleString()}
                      </Table.Summary.Cell>
                    </Table.Summary.Row>
                    <Table.Summary.Row className={`font-bold ${claimNetBurden > 0 ? 'text-red-600 bg-red-50' : 'text-green-700 bg-green-50'}`}>
                      <Table.Summary.Cell index={0} colSpan={9} align="right">
                        = 클레임으로 인한 회사 {claimNetBurden > 0 ? '부담' : '이득'} (① − ②)
                        {freeRows.length > 0 && (
                          <span className="font-normal text-gray-500 ml-1">
                            · 무료 1건당 마진(1만원)이 아니라 공급가액 전액이 빠집니다(진단사 진단비는 그대로 지급)
                          </span>
                        )}
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={1} align="right">
                        ₩{Math.abs(claimNetBurden).toLocaleString()}
                      </Table.Summary.Cell>
                    </Table.Summary.Row>
                  </>
                )}
                <Table.Summary.Row className="font-bold bg-gray-50">
                  <Table.Summary.Cell index={0} colSpan={9} align="right">
                    공급가액 (검차비, VAT제외)
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    ₩{supplyTotal.toLocaleString()}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={9} align="right">
                    부가세 (나중에 추가)
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    ₩{vat.toLocaleString()}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={9} align="right">
                    검차비 합계 (VAT포함)
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    ₩{totalInclVat.toLocaleString()}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                {/* 기타비용은 부가세 계산에 들어가지 않는다 — 적은 금액이 그대로 총액에
                    더해진다. 부가세 줄 바로 밑에 두면 VAT가 붙는 것처럼 읽혀서 아래로 내렸다. */}
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={9} align="right">
                    기타비용 (발주사 추가 청구)
                    <span className="font-normal text-gray-400 ml-1">· 부가세 계산 없이 그대로 더해집니다</span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    ₩{(etcCost || 0).toLocaleString()}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                <Table.Summary.Row className="font-bold text-blue-600">
                  <Table.Summary.Cell index={0} colSpan={9} align="right">
                    ★ 총 입금해주실 금액
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    ₩{grandTotal.toLocaleString()}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={10} align="center" className="text-gray-500 text-xs">
                    ★ 입금계좌번호: {BANK_LINE}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              </Table.Summary>
            ) : null
          }
        />
      </div>

      {/* 진단사 지급금액 (세무용, 슈퍼관리자 전용) — 위 표와 같은 발주사/월 필터를 그대로 적용 */}
      {isSuperAdmin && (
        <div className="bg-white rounded-lg shadow-sm p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-gray-700">진단사 지급금액</h3>
            <Button
              size="small"
              icon={<FileDown size={14} />}
              onClick={handleExportPayroll}
              disabled={payrollRows.length === 0}
            >
              엑셀 다운로드
            </Button>
          </div>
          <p className="text-xs text-gray-400 mb-3">
            지급기준액 = 등급별 기본 진단비(일반 5만/인증 6만/에이전트 6.5만) + 오지·준오지·긴급 추가금 + 평가사 추가 지급(예약 수정창의 톨비·주차비·인센티브) − 클레임 차감(진단사 페널티). 위 청구 표와 같은 발주사/월 필터 기준입니다.
            <br />
            <b className="text-gray-500">위 청구 표의 &ldquo;발주사 추가 청구&rdquo;와는 다른 돈입니다</b> — 이쪽은 회사가 평가사에게 주는 금액입니다.
          </p>
          <Table columns={payrollColumns} dataSource={displayPayrollRows} rowKey="driverId" loading={isLoading} pagination={false} />
        </div>
      )}
    </div>
  );
};

SettlementPage.getLayout = getDefaultLayout;
SettlementPage.pageHeader = { title: "월별 정산 관리" };

export default SettlementPage;
