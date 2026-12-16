/*
  사무장 승인 관리.

  사무장은 그 사업자등록번호의 **주인**이 되어, 같은 번호로 들어온 딜러들의 소속을
  직접 승인한다. 그래서 자격만큼은 카비어가 사업자등록증을 보고 한 번 확인해야 한다 —
  여기서 안 막으면 아무나 사무장으로 가입해 남의 상사 사람들의 소속을 승인할 수 있다.

  아래쪽 "전체 소속 현황"은 운영팀·개발자가 전 상사를 보는 자리다. 사무장이 아직 없는
  상사는 승인해 줄 사람이 없어서 신청이 영영 대기로 남는데, 그걸 여기서 대신 처리한다.
*/

import { getDefaultLayout, IDefaultLayoutPage } from "@/components/layout/default-layout";
import RequireSuperAdmin from "@/components/shared/require-super-admin";
import { Button, message, Popconfirm, Spin, Table, Tag } from "antd";
import { useCallback, useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_ENDPOINT;
const INTERNAL_KEY = process.env.NEXT_PUBLIC_STORE_ITEMS_INTERNAL_KEY ?? "";

interface Member {
  id: number;
  email: string;
  name: string;
  phone?: string;
  companyName?: string;
  shopBizNumber?: string;
  businessRegUrl?: string;
  dealerStatus: string;
  officeStatus: string;
  shopStatus: string;
  shopApprovedBy?: number | null;
  createdAt: string;
}

const STATUS_CONFIG: Record<string, { color: string; text: string }> = {
  pending: { color: "blue", text: "승인대기" },
  approved: { color: "green", text: "승인됨" },
  rejected: { color: "red", text: "거절됨" },
  none: { color: "default", text: "-" },
};

/** 123-45-67890 모양으로 — 열 자리가 안 되면 적힌 대로 보여준다(덜 친 값도 보여야 한다). */
function formatBiz(v?: string): string {
  const d = String(v ?? "").replace(/[^0-9]/g, "");
  if (d.length !== 10) return v ?? "";
  return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
}

function statusTag(v: string) {
  const sc = STATUS_CONFIG[v] ?? { color: "default", text: v };
  return <Tag color={sc.color}>{sc.text}</Tag>;
}

const OfficeManagerPage: IDefaultLayoutPage = () => {
  const [managers, setManagers] = useState<Member[]>([]);
  const [memberships, setMemberships] = useState<Member[]>([]);
  const [loading, setLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = { "x-internal-key": INTERNAL_KEY };
      const [a, b] = await Promise.all([
        fetch(`${API}/users/office-managers`, { headers }),
        fetch(`${API}/users/shop-memberships`, { headers }),
      ]);
      const mg: Member[] = a.ok ? await a.json() : [];
      const ms: Member[] = b.ok ? await b.json() : [];
      // 승인대기를 위로 — 할 일이 있는 줄부터 보여야 한다.
      const byPending = (x: Member, y: Member, k: "officeStatus" | "shopStatus") =>
        (x[k] === "pending" ? -1 : 0) - (y[k] === "pending" ? -1 : 0);
      setManagers((Array.isArray(mg) ? mg : []).sort((x, y) => byPending(x, y, "officeStatus")));
      setMemberships((Array.isArray(ms) ? ms : []).sort((x, y) => byPending(x, y, "shopStatus")));
    } catch {
      message.error("목록을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const reviewOffice = async (id: number, name: string, status: "approved" | "rejected") => {
    setUpdatingId(id);
    try {
      const res = await fetch(`${API}/users/${id}/office-status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-internal-key": INTERNAL_KEY },
        body: JSON.stringify({ officeStatus: status }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message ?? "상태 변경 실패");
      message.success(`${name} 사무장을 ${status === "approved" ? "승인" : "거절"}했습니다.`);
      load();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setUpdatingId(null);
    }
  };

  const reviewShop = async (id: number, name: string, action: "approve" | "reject") => {
    setUpdatingId(id);
    try {
      const res = await fetch(`${API}/users/${id}/review-shop-by-operator`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-internal-key": INTERNAL_KEY },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message ?? "처리 실패");
      message.success(`${name}의 소속을 ${action === "approve" ? "승인" : "거절"}했습니다.`);
      load();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setUpdatingId(null);
    }
  };

  const managerColumns = [
    { title: "이름", dataIndex: "name", render: (v: string) => <span className="font-semibold">{v}</span> },
    { title: "연락처", dataIndex: "phone", render: (v?: string) => v ?? <span className="text-gray-300">-</span> },
    { title: "상호명", dataIndex: "companyName", render: (v?: string) => v ?? <span className="text-gray-300">-</span> },
    {
      title: "사업자번호",
      dataIndex: "shopBizNumber",
      render: (v?: string) => (v ? <span className="font-mono">{formatBiz(v)}</span> : <span className="text-gray-300">-</span>),
    },
    {
      title: "사업자등록증",
      dataIndex: "businessRegUrl",
      render: (v?: string) =>
        v ? <a href={v} target="_blank" rel="noreferrer" className="text-blue-600 underline">보기</a> : <span className="text-gray-300">-</span>,
    },
    { title: "사무장 자격", dataIndex: "officeStatus", render: statusTag },
    { title: "가입일", dataIndex: "createdAt", render: (v: string) => new Date(v).toLocaleDateString("ko-KR") },
    {
      title: "작업",
      render: (_: any, r: Member) =>
        r.officeStatus === "pending" ? (
          <div className="flex gap-2">
            <Popconfirm
              title={`${r.name}을(를) 사무장으로 승인하시겠습니까?`}
              description="승인하면 이 번호로 온 소속 신청을 직접 승인하게 됩니다."
              okText="승인"
              cancelText="취소"
              onConfirm={() => reviewOffice(r.id, r.name, "approved")}
            >
              <Button size="small" type="primary" loading={updatingId === r.id} style={{ background: "#16a34a", border: "none" }}>
                승인
              </Button>
            </Popconfirm>
            <Popconfirm
              title={`${r.name}을(를) 거절하시겠습니까?`}
              okText="거절"
              okButtonProps={{ danger: true }}
              cancelText="취소"
              onConfirm={() => reviewOffice(r.id, r.name, "rejected")}
            >
              <Button size="small" danger loading={updatingId === r.id}>거절</Button>
            </Popconfirm>
          </div>
        ) : (
          <span className="text-gray-300 text-xs">-</span>
        ),
    },
  ];

  const membershipColumns = [
    { title: "이름", dataIndex: "name", render: (v: string) => <span className="font-semibold">{v}</span> },
    { title: "연락처", dataIndex: "phone", render: (v?: string) => v ?? <span className="text-gray-300">-</span> },
    { title: "상호명", dataIndex: "companyName", render: (v?: string) => v ?? <span className="text-gray-300">-</span> },
    {
      title: "사업자번호",
      dataIndex: "shopBizNumber",
      render: (v?: string) => (v ? <span className="font-mono">{formatBiz(v)}</span> : <span className="text-gray-300">-</span>),
    },
    { title: "딜러", dataIndex: "dealerStatus", render: statusTag },
    { title: "소속", dataIndex: "shopStatus", render: statusTag },
    {
      title: "승인한 사람",
      dataIndex: "shopApprovedBy",
      render: (v?: number | null) => (v ? <span className="text-gray-500">#{v}</span> : <span className="text-gray-300">-</span>),
    },
    {
      title: "작업",
      render: (_: any, r: Member) =>
        r.shopStatus === "pending" ? (
          <div className="flex gap-2">
            <Popconfirm
              title={`${r.name}의 소속을 승인하시겠습니까?`}
              description="사무장이 없는 상사일 때만 대신 눌러 주세요."
              okText="승인"
              cancelText="취소"
              onConfirm={() => reviewShop(r.id, r.name, "approve")}
            >
              <Button size="small" type="primary" loading={updatingId === r.id}>대신 승인</Button>
            </Popconfirm>
            <Popconfirm
              title={`${r.name}의 소속을 거절하시겠습니까?`}
              okText="거절"
              okButtonProps={{ danger: true }}
              cancelText="취소"
              onConfirm={() => reviewShop(r.id, r.name, "reject")}
            >
              <Button size="small" danger loading={updatingId === r.id}>거절</Button>
            </Popconfirm>
          </div>
        ) : (
          <span className="text-gray-300 text-xs">-</span>
        ),
    },
  ];

  return (
    <RequireSuperAdmin>
      <div className="p-6 max-w-7xl">
        <h1 className="text-2xl font-bold mb-1">사무장 승인 관리</h1>
        <p className="text-sm text-gray-500 mb-6">
          사무장은 자기 상사 딜러들의 소속을 직접 승인합니다. 사업자등록증을 확인한 뒤 승인해 주세요.
        </p>

        {loading ? (
          <div className="flex justify-center py-16"><Spin /></div>
        ) : (
          <>
            <div className="bg-white rounded-xl border border-gray-100 overflow-hidden mb-8">
              <Table
                dataSource={managers}
                columns={managerColumns}
                rowKey="id"
                pagination={false}
                scroll={{ x: true }}
                locale={{ emptyText: "사무장 신청이 없습니다." }}
              />
            </div>

            <h2 className="text-lg font-bold mb-1">전체 소속 현황</h2>
            <p className="text-sm text-gray-500 mb-4">
              전 상사를 다 봅니다. 사무장이 아직 없는 상사는 승인해 줄 사람이 없으니 여기서 대신 처리해 주세요.
            </p>
            <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
              <Table
                dataSource={memberships}
                columns={membershipColumns}
                rowKey="id"
                pagination={{ pageSize: 50 }}
                scroll={{ x: true }}
                locale={{ emptyText: "소속 신청이 없습니다." }}
              />
            </div>
          </>
        )}
      </div>
    </RequireSuperAdmin>
  );
};

OfficeManagerPage.getLayout = getDefaultLayout;
export default OfficeManagerPage;
