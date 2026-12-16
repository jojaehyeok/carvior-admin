import { Divider } from "antd";
import { Banknote, BarChart2, Building2, Car, Headphones, Home, Monitor, Package2, Settings, ShoppingBag, Star, Users } from "lucide-react";
import { useSession } from "next-auth/react";
import React, { useEffect, useState } from "react";
import { useRouter } from "next/router";
import Menu, { IMenu } from "./nav";

const API = process.env.NEXT_PUBLIC_API_ENDPOINT;

// 전용 페이지(자체 브랜딩 타이틀 등)가 따로 있는 발주사만 여기 추가하면 됨.
// 없으면 동적 라우트(/diagnosis/[company])로 자동 연결된다.
const COMPANY_BOOKING_PAGES: Record<string, string> = {
  "anyone-motors": "/diagnosis/anyone-motors",
  "gwangmyeong-motors": "/diagnosis/gwangmyeong-motors",
};

// 발주사를 거치지 않고 /inspection(구매동행 검차 서비스)에서 고객이 직접 신청한 건 —
// 등록된 발주사 계정이 없어 /users/admins 목록엔 안 잡히니 "발주사 관리" 맨 앞에 고정으로 붙인다.
// source=CARVIOR_INSPECTION만 넘기면 기존 동적 라우트(/diagnosis/[company])가 그대로 필터링해줌.
const CARVIOR_DIRECT_LINK: IMenu = {
  id: "company-carvior-direct",
  name: "카비어(고객 직접신청)",
  link: { path: "/diagnosis/CARVIOR_INSPECTION" },
};

/*
  슈퍼 관리자 메뉴 — 업무 흐름 순서로 묶는다(2026-12-15 개편).

  순서의 뜻: 들어온 걸 보고(대시보드) → 검차를 돌리고(검차 관리) → 발주사별로 확인하고
  → 사람을 관리하고 → 검차가 끝난 차를 처리하고(차량·계약) → 돈을 맞추고(정산) →
  나머지. 위에서부터 하루 업무 순서다.

  ⚠ 여기 적는 path 는 전부 이미 있는 화면이어야 한다. 없는 화면을 메뉴에 걸면
  눌렀을 때 404 가 나고, 그건 "기능이 있는 줄 알았는데 없다"가 되어 제일 나쁘다.
  스펙에 있지만 화면이 없는 것들(알림 설정·운영 기준·매입 계약·차량 이전 등)은
  일부러 뺐다 — 화면이 생기면 그때 추가한다.
*/
const superAdminMenuData: IMenu[] = [
  {
    id: "home",
    name: "대시보드",
    icon: <Home className="w-5 h-5" />,
    link: { path: "/" },
  },
  {
    id: "diagnosis",
    name: "검차 관리",
    icon: <Package2 className="w-5 h-5" />,
    submenu: [
      {
        id: "bookingList",
        name: "전체 검차 신청",
        link: { path: "/diagnosis/bookings" },
        // 아래 "검차 리포트"와 경로가 같고 쿼리만 다르다. 기본 판정(isEqualPath)은 링크에
        // 걸린 쿼리 키만 보므로, 쿼리가 없는 이 항목은 리포트 목록을 보고 있을 때도 같이
        // 켜져 보인다 — 발주사 메뉴에서 이미 겪은 문제라 같은 방식으로 막는다.
        isActive: (router, link) => router.pathname === link?.path && router.query.report !== "true",
      },
      {
        // 미배정 건을 먼저 보는 화면. 목록·지도 전환은 3단계에서 붙인다.
        id: "assignment",
        name: "배정 관리",
        link: { path: "/diagnosis/map" },
      },
      {
        id: "schedule",
        name: "일정 관리",
        link: { path: "/diagnosis/schedule" },
      },
      {
        // 리포트가 실제로 등록된 건만. 전에는 목록 안의 토글이라 메뉴에서 찾을 수 없었다.
        id: "reportList",
        name: "검차 리포트",
        link: { path: "/diagnosis/bookings", query: { report: "true" } },
      },
      {
        // 헛걸음 보상 판단(노쇼 증빙 사진·판정)과 취소 사유 누적을 한 화면에서 본다
        id: "cancelLogs",
        name: "취소·변경 이력",
        link: { path: "/diagnosis/cancel-logs" },
      },
    ],
  },
  {
    // submenu는 빈 배열로 시작해서 MainMenu가 /users/admins 조회 결과로 채운다 —
    // "발주사 승인"에서 새 발주사 계정을 승인하면 코드 수정 없이 여기 바로 추가됨.
    //
    // 고객·파트너 관리 안에 넣고 싶지만 메뉴가 2단까지만 되어서 따로 둔다. 3단계에서
    // "전체 검차 신청"의 발주사 필터로 흡수하면 이 그룹은 없어질 수 있다.
    id: "companyList",
    name: "발주사별 접수",
    icon: <Building2 className="w-5 h-5" />,
    submenu: [],
  },
  {
    id: "partners",
    name: "고객·파트너 관리",
    icon: <Users className="w-5 h-5" />,
    submenu: [
      { id: "companyApproval", name: "발주사 승인", link: { path: "/admin/companies" } },
      { id: "dealerApproval", name: "딜러 승인", link: { path: "/admin/dealers" } },
      { id: "officeManagers", name: "사무장 승인", link: { path: "/admin/office-managers" } },
      { id: "driverList", name: "평가사 관리", link: { path: "/diagnosis/drivers" } },
      { id: "bizShops", name: "상사 개설 신청", link: { path: "/admin/biz-shops" } },
    ],
  },
  {
    id: "vehicles",
    name: "차량·계약 관리",
    icon: <Car className="w-5 h-5" />,
    submenu: [
      // 검차는 했는데 실제 차주를 못 찾은 차 — 차주 연락·판매의사 확인용
      { id: "unmatchedVehicles", name: "미매칭 검차차량", link: { path: "/vehicles/unmatched" } },
      { id: "saleListings", name: "판매 매물", link: { path: "/sale-listings" } },
      // 낙찰 이후 거래 — 차량 거래대금을 다룬다(검차비와 다른 돈이다)
      { id: "saleTransactions", name: "거래 이력", link: { path: "/sale-transactions" } },
    ],
  },
  {
    // ⚠ 이 그룹은 검차 서비스 요금만 다룬다. 차량 매입대금(매입가·계약금·구전)은
    // 신청 상세의 금액 항목이고, 차량 거래대금은 위 "거래 이력"이다 — 섞지 말 것.
    id: "settlement",
    name: "정산 관리",
    icon: <Banknote className="w-5 h-5" />,
    submenu: [
      { id: "inspectionSettlement", name: "검차비 정산", link: { path: "/store/settlement" } },
    ],
  },
  {
    id: "support",
    name: "고객지원",
    icon: <Headphones className="w-5 h-5" />,
    submenu: [
      { id: "consultation", name: "상담 신청", link: { path: "/diagnosis/consultations" } },
      { id: "reports", name: "신고 관리", link: { path: "/admin/reports" } },
      { id: "cs", name: "CS · 리뷰", link: { path: "/review" } },
    ],
  },
  {
    id: "analytics",
    name: "분석·데이터",
    icon: <BarChart2 className="w-5 h-5" />,
    submenu: [
      { id: "exportDashboard", name: "수출 대시보드", link: { path: "/export" } },
      { id: "exportModels", name: "차량 데이터", link: { path: "/export/models" } },
      { id: "exportUpload", name: "데이터 업로드", link: { path: "/export/upload" } },
      { id: "exportSimulator", name: "매입가 시뮬레이터", link: { path: "/export/simulator" } },
      { id: "exportSettings", name: "수출 설정", link: { path: "/export/settings" } },
    ],
  },
  {
    id: "extras",
    name: "부가서비스",
    icon: <ShoppingBag className="w-5 h-5" />,
    submenu: [
      { id: "store", name: "스마트옥션 관리", link: { path: "/store/management" } },
      { id: "rental", name: "렌트카 승계 (베타)", link: { path: "/rental/management" } },
    ],
  },
  {
    id: "settings",
    name: "시스템 설정",
    icon: <Settings className="w-5 h-5" />,
    submenu: [
      { id: "adminAccount", name: "관리자 계정·권한", link: { path: "/admin/accounts" } },
      // 보관 기간(3년)과 삭제 정책은 이번 개편에서 건드리지 않는다 — 자리만 옮겼다.
      { id: "complianceRecords", name: "보관 자료 (매매정보 3년)", link: { path: "/admin/compliance" } },
    ],
  },
];

/**
 * 발주사(COMPANY_ADMIN) 공통 메뉴 — 자사 의뢰만 조회/배정/CS 확인 가능.
 * bookingPath를 지정 안 하면 동적 라우트(/diagnosis/[company])로 자동 연결되므로,
 * "관리자 계정 관리"에서 새 발주사 계정을 만들면 코드 배포 없이 바로 메뉴가 동작한다.
 */
// options.registration — 등록증 보내기 기능을 쓰는 발주사(현재 애니원모터스)만 "등록증 전송 대기" 메뉴를 붙인다.
const buildCompanyMenu = (
  company: string,
  bookingPath?: string,
  options?: { registration?: boolean; cancelLogs?: boolean },
): IMenu[] => [
  {
    id: "home",
    name: "홈",
    icon: <Home className="w-5 h-5" />,
    link: { path: "/" },
  },
  {
    id: "diagnosis",
    name: "진단 관리",
    icon: <Package2 className="w-5 h-5" />,
    submenu: [
      {
        id: "companyNewRequest",
        name: "신규 접수",
        link: { path: "/diagnosis/new-request" },
      },
      {
        id: "companyBookingList",
        name: "진단 신청목록",
        link: { path: bookingPath ?? `/diagnosis/${company}` },
        // 바로 아래 "계약서 미작성 목록"과 경로가 같고 쿼리만 다르다. 기본 판정(isEqualPath)은
        // 링크에 걸린 쿼리 키만 검사해서, 쿼리가 없는 이 항목은 빈 배열 every()가 항상 true라
        // 미작성 목록을 보고 있을 때도 같이 활성으로 칠해졌다 — 그래서 두 개가 동시에 켜져 보였다.
        // 이 항목은 "필터 없는 전체 목록"이므로 그 쿼리가 없을 때만 활성으로 본다.
        isActive: (router, link) =>
          router.pathname === link?.path && !router.query.contractWriterMissing && !router.query.registrationPending,
      },
      {
        id: "companyContractWriterMissing",
        name: "계약서 미작성 목록",
        link: { path: bookingPath ?? `/diagnosis/${company}`, query: { contractWriterMissing: "true" } },
      },
      // 등록증 사진은 저장했는데 아직 딜러·고객 누구에게도 안 보낸 건만 모아 보는 목록.
      // 옆 숫자(badge)는 MainMenu가 채운다 — 사진을 저장하면 늘고 보내면 줄어든다.
      ...(options?.registration ? [{
        id: "companyRegistrationPending",
        name: "등록증 전송 대기",
        link: { path: bookingPath ?? `/diagnosis/${company}`, query: { registrationPending: "true" } },
      }] : []),
      {
        id: "companySelfDiagnosisList",
        name: "자체 진단 목록",
        link: { path: `/diagnosis/self-diagnosis/${company}` },
      },
      {
        id: "companyMap",
        name: "실시간 지도 배정",
        link: { path: "/diagnosis/map" },
      },
      // 취소 로그는 전체가 아니라 자사 의뢰(source) 건만 보인다 — 페이지가 발주사 계정이면
      // source를 붙여서 조회한다. 쓰는 발주사에만 켠다.
      ...(options?.cancelLogs ? [{
        id: "companyCancelLogs",
        name: "취소 로그",
        link: { path: "/diagnosis/cancel-logs" },
      }] : []),
    ],
  },
  {
    id: "cs",
    name: "CS / 리뷰",
    icon: <Star className="w-5 h-5" />,
    link: { path: "/review" },
  },
];

/**
 * company → 메뉴 데이터 매핑
 * 전용 페이지(예: /diagnosis/anyone-motors)가 따로 있는 발주사만 여기 추가하면 됨.
 * 없으면 아래 MainMenu에서 buildCompanyMenu(company)로 동적 라우트에 자동 연결됨.
 */
const COMPANY_MENUS: Record<string, IMenu[]> = {
  "anyone-motors": buildCompanyMenu("anyone-motors", "/diagnosis/anyone-motors", { registration: true, cancelLogs: true }),
  "gwangmyeong-motors": buildCompanyMenu("gwangmyeong-motors", "/diagnosis/gwangmyeong-motors"),
};

const devMenuData: IMenu[] = [
  {
    id: "dev",
    name: "사용 가이드",
    icon: <Monitor className="w-5 h-5" />,
    submenu: [
      { name: "폼", link: { path: "/sample/form" } },
    ],
  },
];

const MainMenu = () => {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const company = session?.user?.company;
  const [companyLinks, setCompanyLinks] = useState<IMenu[]>([]);
  const router = useRouter();
  const [registrationPendingCount, setRegistrationPendingCount] = useState(0);
  const [reportPendingCount, setReportPendingCount] = useState(0);

  // "등록증 전송 대기" 옆 숫자. 화면을 옮길 때마다 다시 세고, 예약목록에서 사진을 저장하거나
  // 등록증을 보내면 cavior:registration-changed 신호를 받아 바로 다시 센다 — 그래야 보내는 순간
  // 숫자가 줄어든다. 등록증 보내기를 쓰는 발주사(애니원모터스) 계정에서만 부른다.
  useEffect(() => {
    if (role !== "COMPANY_ADMIN" || company !== "anyone-motors") return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`${API}/external/request/registration-pending-count?source=${encodeURIComponent(company)}`);
        const data = await res.json();
        if (!cancelled) setRegistrationPendingCount(Number(data?.count) || 0);
      } catch {
        // 숫자는 참고용이라 실패해도 메뉴는 그대로 둔다
      }
    };
    load();
    window.addEventListener("cavior:registration-changed", load);
    return () => {
      cancelled = true;
      window.removeEventListener("cavior:registration-changed", load);
    };
  }, [role, company, router.asPath]);

  // "신고 관리" 옆 숫자 — 접수 상태로 남은 신고 건수. 화면을 옮길 때마다 다시 센다.
  // 슈퍼 관리자만 보는 메뉴라 발주사 계정에서는 부르지 않는다.
  useEffect(() => {
    if (role === "COMPANY_ADMIN") return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API}/admin/reports/pending-count`, {
          headers: { "x-internal-key": process.env.NEXT_PUBLIC_STORE_ITEMS_INTERNAL_KEY ?? "" },
        });
        const data = await res.json();
        if (!cancelled) setReportPendingCount(Number(data?.count) || 0);
      } catch {
        // 숫자는 참고용이라 실패해도 메뉴는 그대로 둔다
      }
    })();
    return () => { cancelled = true; };
  }, [role, router.asPath]);

  // 슈퍼 관리자 세션에서만 필요 — 등록된 발주사 관리자 계정 목록을 조회해서
  // "발주사 관리" 서브메뉴를 채운다. "발주사 승인 관리"에서 새 계정을 승인하면
  // 메뉴 코드를 손대지 않아도 다음 로드 때 여기 자동으로 나타난다.
  useEffect(() => {
    if (role === "COMPANY_ADMIN") return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API}/users/admins`);
        const data = await res.json();
        // 같은 발주사 코드로 계정을 여러 개 만드는 경우(예: 사무장 전용 계정)가 있어서,
        // "발주사 관리" 메뉴에는 회사당 하나만 — 가장 먼저 생성된(원본) 계정 기준으로 노출한다.
        const admins: { name: string; company: string; createdAt?: string }[] = (Array.isArray(data) ? data : [])
          .filter((u: { company?: string | null }) => !!u.company);
        const earliestByCompany = new Map<string, { name: string; company: string; createdAt?: string }>();
        for (const u of admins) {
          const existing = earliestByCompany.get(u.company);
          if (!existing || (u.createdAt && existing.createdAt && u.createdAt < existing.createdAt)) {
            earliestByCompany.set(u.company, u);
          }
        }
        const links: IMenu[] = Array.from(earliestByCompany.values()).map((u) => ({
          id: `company-${u.company}`,
          name: u.name || u.company,
          link: { path: COMPANY_BOOKING_PAGES[u.company] ?? `/diagnosis/${u.company}` },
        }));
        if (!cancelled) setCompanyLinks(links);
      } catch {
        if (!cancelled) setCompanyLinks([]);
      }
    })();
    return () => { cancelled = true; };
  }, [role]);

  let menuData: IMenu[];
  if (role === "COMPANY_ADMIN" && company) {
    // 전용 페이지가 있는 발주사는 COMPANY_MENUS 매핑을, 없으면(관리자 계정 관리에서
    // 새로 등록한 발주사) 동적 라우트로 자동 연결되는 메뉴를 생성한다.
    menuData = COMPANY_MENUS[company] ?? buildCompanyMenu(company);
    // 메뉴 틀은 모듈 상수라 직접 고치지 않고 복사본에 숫자만 얹는다
    menuData = menuData.map((item) =>
      item.submenu
        ? {
            ...item,
            submenu: item.submenu.map((sub) =>
              sub.id === "companyRegistrationPending" ? { ...sub, badge: registrationPendingCount } : sub,
            ),
          }
        : item,
    );
  } else {
    menuData = superAdminMenuData.map((item) => {
      if (item.id === "companyList") return { ...item, submenu: [CARVIOR_DIRECT_LINK, ...companyLinks] };
      // "신고 관리"가 고객지원 그룹 안으로 들어가서, 최상위가 아니라 submenu에서 찾는다.
      if (item.id === "support") {
        return {
          ...item,
          submenu: item.submenu?.map((sub) => (sub.id === "reports" ? { ...sub, badge: reportPendingCount } : sub)),
        };
      }
      return item;
    });
  }

  return (
    <>
      <>
        <Divider orientation="left" plain>메인</Divider>
        <Menu data={menuData} />
      </>
      {role !== "COMPANY_ADMIN" && (
        <>
          <Divider orientation="left" plain>개발</Divider>
          <Menu data={devMenuData} />
        </>
      )}
    </>
  );
};

export default React.memo(MainMenu);
