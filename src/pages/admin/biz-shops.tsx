import { getDefaultLayout, IDefaultLayoutPage } from "@/components/layout/default-layout";
import RequireSuperAdmin from "@/components/shared/require-super-admin";
import { Button, Form, Input, message, Modal, Table, Tag } from "antd";
import { useCallback, useEffect, useState } from "react";

/*
  카비어 어드민 > 상사 개설 신청.

  biz.carvior.store 에 들어온 "우리 상사도 써 보고 싶다" 신청을 여기서 보고 연다.

  ⚠ 내부키를 쓰지 않는다. 이 화면이 부르는 주소는 carvior-back 의
    /v1/admin/biz/... 이고, 거기서 **서버 안에만 있는** 열쇠로 biz 를 부른다.
    대시보드의 다른 화면들이 쓰는 NEXT_PUBLIC_STORE_ITEMS_INTERNAL_KEY 는
    브라우저 번들에 글자 그대로 박혀 있어서, 그걸로 상사를 여는 자리를 열면
    번들을 열어 본 누구나 상사를 열 수 있다.

  토큰은 손으로 안 붙인다 — lib/apiAuth.ts 가 우리 API 주소로 나가는 fetch 에
  Authorization 을 자동으로 실어 준다(_app.tsx 에서 설치된다).
*/

const API = process.env.NEXT_PUBLIC_API_ENDPOINT;

type SignupStatus = "PENDING" | "APPROVED" | "REJECTED";

interface OwnerSignup {
  id: string;
  shopName: string;
  ownerName: string;
  phone: string;
  bizNumber: string;
  taxEmail: string;
  region?: string;
  headcount?: string;
  memo?: string;
  status: SignupStatus;
  tenantId?: number | null;
  createdAt: string;
  reviewedAt?: string | null;
  reviewNote?: string | null;
}

interface OpenResult {
  shopName: string;
  code: string;
  ownerLoginId: string;
  tempPassword: string | null;
}

const STATUS_LABEL: Record<SignupStatus, { text: string; color: string }> = {
  PENDING: { text: "대기", color: "gold" },
  APPROVED: { text: "개설됨", color: "green" },
  REJECTED: { text: "반려", color: "red" },
};

/** 상사 코드 첫 제안 — 사람이 고쳐서 쓴다. 영문 소문자·숫자·- 만 된다. */
function suggestCode(shopName: string): string {
  const ascii = shopName
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 40);
  return ascii.length >= 2 ? ascii : "";
}

/**
 * 사업자등록증을 이 탭에서만 사는 blob: 주소로 띄운다.
 *
 * <img src>·새 창으로는 안 된다 — 그 요청에는 토큰이 안 실려서 403 이 온다.
 * 공개 주소를 내주지 않는 건 일부러다. 등록증에는 대표자 성명·주소·등록번호가
 * 같이 찍혀 있어서, 주소로 내주면 그걸 받은 누구나 로그인 없이 연다.
 */
async function openLicense(id: string): Promise<void> {
  const res = await fetch(`${API}/admin/biz/owner-signups/${id}/license`);
  if (!res.ok) throw new Error(await res.text().catch(() => "불러오지 못했습니다."));
  const url = URL.createObjectURL(await res.blob());
  window.open(url, "_blank", "noopener");
  // 탭이 읽어갈 틈은 주고 치운다 — 안 치우면 이 탭이 살아 있는 동안 메모리에 남는다.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const BizShopsPage: IDefaultLayoutPage = () => {
  const [rows, setRows] = useState<OwnerSignup[]>([]);
  const [loading, setLoading] = useState(false);
  const [openTarget, setOpenTarget] = useState<OwnerSignup | null>(null);
  const [rejectTarget, setRejectTarget] = useState<OwnerSignup | null>(null);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<OpenResult | null>(null);
  const [openForm] = Form.useForm();
  const [rejectForm] = Form.useForm();

  const fetchRows = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/admin/biz/owner-signups`);
      if (!res.ok) throw new Error(await res.text().catch(() => ""));
      const data = await res.json();
      setRows(Array.isArray(data) ? data : []);
    } catch (e) {
      message.error(e instanceof Error && e.message ? e.message : "상사 개설 신청을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  const startOpen = (row: OwnerSignup) => {
    openForm.resetFields();
    openForm.setFieldsValue({
      code: suggestCode(row.shopName),
      name: row.shopName,
      ownerLoginId: "",
      // carvior 에 적어 두신 상호도 보통 신청서와 같다 — 같은 값을 제안하고 고치게 둔다.
      carviorCompany: row.shopName,
    });
    setOpenTarget(row);
  };

  /**
   * 상사를 연다 — 새 DB 를 만들고 마이그레이션을 돌리고 대표님 계정을 찍는다.
   *
   * ⚠ 수십 초 걸린다. 중간에 끊겨도 다시 누르면 이어서 한다(중복으로 열리지 않는다).
   */
  const handleOpen = async (values: {
    code: string;
    ownerLoginId: string;
    name?: string;
    carviorCompany?: string;
  }) => {
    if (!openTarget) return;
    setWorking(true);
    try {
      const res = await fetch(`${API}/admin/biz/owner-signups/${openTarget.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(parseMessage(text) || "상사를 열지 못했습니다.");
      const data = JSON.parse(text) as OpenResult;
      setOpenTarget(null);
      setResult(data);
      fetchRows();
    } catch (e) {
      message.error(e instanceof Error ? e.message : "상사를 열지 못했습니다.");
    } finally {
      setWorking(false);
    }
  };

  const handleReject = async (values: { note?: string }) => {
    if (!rejectTarget) return;
    setWorking(true);
    try {
      const res = await fetch(`${API}/admin/biz/owner-signups/${rejectTarget.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!res.ok) throw new Error(parseMessage(await res.text()) || "반려하지 못했습니다.");
      message.success("반려했습니다.");
      setRejectTarget(null);
      fetchRows();
    } catch (e) {
      message.error(e instanceof Error ? e.message : "반려하지 못했습니다.");
    } finally {
      setWorking(false);
    }
  };

  /** 승인이 중간에 끊겨 대표님이 비밀번호를 못 받았을 때. */
  const handleResetPassword = async (row: OwnerSignup) => {
    setWorking(true);
    try {
      const res = await fetch(`${API}/admin/biz/owner-signups/${row.id}/reset-owner-password`, { method: "POST" });
      const text = await res.text();
      if (!res.ok) throw new Error(parseMessage(text) || "재발급하지 못했습니다.");
      setResult(JSON.parse(text) as OpenResult);
    } catch (e) {
      message.error(e instanceof Error ? e.message : "재발급하지 못했습니다.");
    } finally {
      setWorking(false);
    }
  };

  const columns = [
    {
      title: "상호",
      dataIndex: "shopName",
      key: "shopName",
      render: (v: string, row: OwnerSignup) => (
        <div>
          <div className="font-medium">{v}</div>
          <div className="text-xs text-gray-400">
            {row.region || "지역 미기재"}
            {row.headcount ? ` · ${row.headcount}` : ""}
          </div>
        </div>
      ),
    },
    { title: "대표자", dataIndex: "ownerName", key: "ownerName" },
    {
      title: "연락처",
      dataIndex: "phone",
      key: "phone",
      render: (v: string) => <a href={`tel:${v}`}>{v}</a>,
    },
    { title: "사업자등록번호", dataIndex: "bizNumber", key: "bizNumber" },
    { title: "세금계산서 이메일", dataIndex: "taxEmail", key: "taxEmail" },
    {
      title: "신청일",
      dataIndex: "createdAt",
      key: "createdAt",
      render: (v: string) => (v ? new Date(v).toLocaleString("ko-KR") : "-"),
    },
    {
      title: "상태",
      dataIndex: "status",
      key: "status",
      render: (v: SignupStatus, row: OwnerSignup) => (
        <div>
          <Tag color={STATUS_LABEL[v]?.color}>{STATUS_LABEL[v]?.text ?? v}</Tag>
          {row.reviewNote ? <div className="text-xs text-gray-400 mt-1">{row.reviewNote}</div> : null}
        </div>
      ),
    },
    {
      title: "",
      key: "actions",
      render: (_: unknown, row: OwnerSignup) => (
        <div className="flex gap-2 justify-end">
          <Button size="small" onClick={() => void openLicense(row.id).catch(() => message.error("사업자등록증을 불러오지 못했습니다."))}>
            등록증
          </Button>
          {row.status === "PENDING" ? (
            <>
              <Button size="small" type="primary" style={{ background: "#7c3aed", border: "none" }} onClick={() => startOpen(row)}>
                상사 열기
              </Button>
              <Button size="small" danger onClick={() => { rejectForm.resetFields(); setRejectTarget(row); }}>
                반려
              </Button>
            </>
          ) : null}
          {row.status === "APPROVED" ? (
            <Button size="small" loading={working} onClick={() => void handleResetPassword(row)}>
              비밀번호 재발급
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const pending = rows.filter((r) => r.status === "PENDING");
  const handled = rows.filter((r) => r.status !== "PENDING");

  return (
    <RequireSuperAdmin>
      <div className="p-6 space-y-8">
        <div>
          <div className="flex items-center justify-between mb-1">
            <h1 className="text-xl font-semibold">상사 개설 신청</h1>
            <Button onClick={fetchRows} loading={loading}>
              새로고침
            </Button>
          </div>
          <p className="text-sm text-gray-500">
            biz.carvior.store 에서 들어온 상사 통합관리 개설 신청입니다. 사업자등록증을 확인하신 뒤 열어 주세요.
          </p>

          {/*
            절차를 화면에 적어 둔다.

            이 자리는 한 달에 몇 번 안 열린다. 그래서 열 때마다 "등록증을 먼저 보나,
            전화를 먼저 거나" 를 다시 떠올려야 했고, 승인 뒤에 할 일(아이디 전하기 ·
            발주사 코드 맞추기)은 아예 어디에도 안 적혀 있었다. 빠뜨리면 상사는 열렸는데
            검차가 "미등록 발주사" 로 떨어진다 — 그건 몇 주 뒤에나 드러난다.
          */}
          <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600">
            <p className="font-medium text-gray-700">승인 절차</p>
            <ol className="mt-1.5 list-decimal space-y-1 pl-5">
              <li>
                <b>사업자등록증 보기</b> — 상호·대표자 성함·등록번호가 신청서와 같은지. 다르면 반려하고 사유를
                적어 주세요(신청하신 분이 biz 로그인 화면 &gt; 신청 상태 확인에서 그 사유를 보십니다).
              </li>
              <li>
                <b>확인 전화</b> — 적어 주신 번호로. 실제로 운영 중인 상사인지, 직원이 몇 분인지.
              </li>
              <li>
                <b>상사 열기</b> — 새 DB 생성 + 마이그레이션까지 <b>1~2분</b> 걸립니다. 화면을 닫지 마세요.
                끊겨도 다시 누르면 이어서 합니다.
              </li>
              <li>
                <b>아이디·첫 비밀번호 전달</b> — 열린 직후 화면에만 보입니다. 복사해서 대표님께 바로 보내 주세요.
                놓치면 목록에서 재발급해야 합니다.
              </li>
            </ol>
            <p className="mt-2.5 font-medium text-gray-700">열고 난 뒤 (빠뜨리기 쉬운 것)</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              <li>
                <b>carvior 발주사 계정</b> — 상사 코드와 같은 <code>company</code> 값으로 발주사 계정이 있어야
                검차 접수가 자동배정·평가사 알림을 탑니다. 없으면 접수는 저장되는데 아무도 안 갑니다.
              </li>
              <li>
                <b>검차 모듈</b> — 상사에게 검차를 열어 드리려면 서버에서{" "}
                <code>npm run modules -- --tenant N --add inspection --apply</code>. 고친 뒤 그 상사 분들이
                <b> 다시 로그인</b>해야 메뉴가 바뀝니다.
              </li>
            </ul>
          </div>
        </div>

        <section>
          <h2 className="text-base font-medium mb-2">
            대기 중 {pending.length > 0 ? <span className="text-amber-600">({pending.length}건)</span> : null}
          </h2>
          <Table
            rowKey="id"
            loading={loading}
            columns={columns}
            dataSource={pending}
            pagination={false}
            locale={{ emptyText: "대기 중인 신청이 없습니다." }}
          />
        </section>

        {handled.length > 0 ? (
          <section>
            <h2 className="text-base font-medium mb-2">처리된 신청</h2>
            <Table rowKey="id" columns={columns} dataSource={handled} pagination={{ pageSize: 10 }} size="small" />
          </section>
        ) : null}
      </div>

      {/* 상사 열기 */}
      <Modal
        open={!!openTarget}
        title={openTarget ? `${openTarget.shopName} — 상사 열기` : ""}
        onCancel={() => (working ? undefined : setOpenTarget(null))}
        footer={null}
        maskClosable={!working}
        closable={!working}
      >
        <p className="text-sm text-gray-500 mb-3">
          새 DB 를 만들고 대표님 계정을 발급합니다. <b>수십 초 걸립니다</b> — 화면을 닫지 마시고 기다려 주세요.
          중간에 끊기더라도 다시 누르시면 이어서 진행됩니다.
        </p>
        <Form form={openForm} layout="vertical" onFinish={handleOpen}>
          <Form.Item
            name="code"
            label="상사 코드"
            extra={
              <>
                직원분들이 가입할 때 고르는 값입니다. 영문 소문자·숫자·- 조합 2~40자.
                <br />
                <b className="text-amber-700">
                  ⚠ carvior 발주사 코드(booking.source)와 글자까지 같아야 합니다
                </b>{" "}
                — 어긋나면 이 상사의 검차 접수가 &ldquo;미등록 발주사&rdquo;로 떨어져 자동배정도 평가사 알림도
                건너뜁니다. 실시간 검차 알림도 이 값으로 상사를 찾습니다.
              </>
            }
            rules={[
              { required: true, message: "상사 코드를 입력해 주세요." },
              { pattern: /^[a-z0-9][a-z0-9-]{1,39}$/, message: "영문 소문자·숫자·- 조합 2~40자여야 합니다." },
            ]}
          >
            <Input placeholder="anyone" disabled={working} />
          </Form.Item>
          <Form.Item
            name="ownerLoginId"
            label="대표님 아이디"
            extra="전 상사를 통틀어 겹치면 안 됩니다. 영문 소문자·숫자·(._-) 조합 4~20자."
            rules={[
              { required: true, message: "대표님 아이디를 입력해 주세요." },
              { pattern: /^[a-z0-9._-]{4,20}$/, message: "영문 소문자·숫자·(._-) 조합 4~20자여야 합니다." },
            ]}
          >
            <Input placeholder="anyone.boss" disabled={working} />
          </Form.Item>
          <Form.Item name="name" label="상호" extra="사이드바와 서류에 찍힙니다. 비우시면 신청서의 상사 이름을 그대로 씁니다.">
            <Input disabled={working} />
          </Form.Item>
          <Form.Item
            name="carviorCompany"
            label="carvior 소속명"
            extra="carvior.store 딜러 신청 때 적으신 상호와 똑같아야 합니다. 이 값이 맞으면 직원분들이 카카오로 바로 들어오십니다. 비워 두셔도 상사는 정상으로 열립니다."
          >
            <Input disabled={working} />
          </Form.Item>
          <div className="flex gap-2 justify-end mt-4">
            <Button onClick={() => setOpenTarget(null)} disabled={working}>
              취소
            </Button>
            <Button type="primary" htmlType="submit" loading={working} style={{ background: "#7c3aed", border: "none" }}>
              상사 열기
            </Button>
          </div>
        </Form>
      </Modal>

      {/* 반려 */}
      <Modal
        open={!!rejectTarget}
        title={rejectTarget ? `${rejectTarget.shopName} — 반려` : ""}
        onCancel={() => setRejectTarget(null)}
        footer={null}
      >
        <Form form={rejectForm} layout="vertical" onFinish={handleReject}>
          <Form.Item name="note" label="사유" extra="나중에 왜 반려했는지 보려고 남깁니다. 신청하신 분께 자동으로 가지는 않습니다.">
            <Input.TextArea rows={3} maxLength={191} showCount />
          </Form.Item>
          <div className="flex gap-2 justify-end">
            <Button onClick={() => setRejectTarget(null)}>취소</Button>
            <Button danger type="primary" htmlType="submit" loading={working}>
              반려
            </Button>
          </div>
        </Form>
      </Modal>

      {/* 열린 뒤 — 대표님께 전해 드릴 것 */}
      <Modal open={!!result} title="상사를 열었습니다" onCancel={() => setResult(null)} footer={null}>
        {result ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-500">
              대표님께 아래 내용을 전해 주세요. <b>임시 비밀번호는 이 화면에서만 보입니다</b> — 닫으면 다시 볼 수 없고,
              필요하시면 목록에서 재발급하셔야 합니다.
            </p>
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 text-sm space-y-1">
              <div>
                <span className="text-gray-500">상호</span> <b>{result.shopName}</b>
              </div>
              <div>
                <span className="text-gray-500">주소</span> <b>https://biz.carvior.store</b>
              </div>
              <div>
                <span className="text-gray-500">아이디</span> <b>{result.ownerLoginId}</b>
              </div>
              <div>
                <span className="text-gray-500">임시 비밀번호</span>{" "}
                <b>{result.tempPassword ?? "이미 발급된 계정입니다 — 재발급을 눌러 주세요."}</b>
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <p className="font-medium">다음 할 일</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                <li>
                  carvior 에 <b>company={result.code}</b> 발주사 계정이 있는지 확인 — 없으면 이 상사 검차가
                  자동배정을 안 탑니다.
                </li>
                <li>검차를 열어 드릴 상사면 서버에서 inspection 모듈 추가 후 재로그인 안내.</li>
              </ul>
            </div>
            {result.tempPassword ? (
              <Button
                onClick={() => {
                  void navigator.clipboard.writeText(
                    [
                      `${result.shopName} 카비어 상사 통합관리`,
                      "https://biz.carvior.store",
                      `아이디: ${result.ownerLoginId}`,
                      `임시 비밀번호: ${result.tempPassword}`,
                      "",
                      "처음 들어가시면 오른쪽 위 내 이름 > 비밀번호 변경에서 먼저 바꿔 주세요.",
                    ].join("\n"),
                  );
                  message.success("복사했습니다.");
                }}
              >
                복사
              </Button>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </RequireSuperAdmin>
  );
};

/** 백엔드가 돌려준 한국어 메시지를 꺼낸다 — 그대로 보여주는 게 제일 친절하다. */
function parseMessage(text: string): string {
  if (!text) return "";
  try {
    const parsed = JSON.parse(text) as { message?: string | string[] };
    if (!parsed?.message) return "";
    return Array.isArray(parsed.message) ? parsed.message.join("\n") : parsed.message;
  } catch {
    return text;
  }
}

BizShopsPage.getLayout = getDefaultLayout;
export default BizShopsPage;
