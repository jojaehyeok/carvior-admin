'use client';

import DateRangeField from "@/components/shared/form/control/date-range-field";
import DefaultSearchForm from "@/components/shared/form/ui/default-search-form";
import FieldInline from "@/components/shared/form/ui/field-inline";
import FormSearch from "@/components/shared/form/ui/form-search";
import { Button, Checkbox, Form, Input, Select } from "antd";
import { useForm } from "antd/lib/form/Form";
import { ChevronDown, ChevronUp, RotateCcw, Search } from "lucide-react";
import { useRouter } from "next/router";
import React, { useCallback, useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_ENDPOINT;

const statusOptions = [
  { label: "대기중", value: "PENDING" },
  { label: "배정완료", value: "ASSIGNED" },
  { label: "검차완료", value: "COMPLETED" },
  { label: "취소", value: "CANCELLED" },
];

/*
  통합 검색이 훑는 칸.

  전에는 칸을 하나 고르고 거기서만 찾았다 — 차량번호인지 딜러명인지 먼저 정해야 해서,
  전화번호 뒷자리만 아는 경우처럼 "어디 있는지 모를 때" 못 찾았다.
  기본을 전체로 두고, 특정 칸만 보고 싶으면 그때 고르게 한다.
*/
const searchTypeOptions = [
  { label: "전체", value: "all" },
  { label: "신청번호", value: "id" },
  { label: "차량번호", value: "carNumber" },
  { label: "차량명", value: "carModel" },
  { label: "딜러명/상사명", value: "dealerName" },
  { label: "고객명", value: "carOwner" },
  { label: "연락처", value: "contact" },
  { label: "배정 평가사", value: "assignedDriverName" },
  { label: "계약서 작성자", value: "contractWriter" },
];

const BookingSearch = () => {
  const [form] = useForm();
  const router = useRouter();
  const [detailOpen, setDetailOpen] = useState(false);
  const [driverNames, setDriverNames] = useState<string[]>([]);
  const [sources, setSources] = useState<{ label: string; value: string }[]>([]);

  // 진단희망일(미래 예약 일정) 조회는 시작일을 오늘에 고정하고 종료일이 앞으로 이동해야
  // 자연스럽다 — 접수일자(과거 기록 조회)와는 반대 방향이라 선택된 기준에 맞춰 전환한다.
  const searchDateType = Form.useWatch("searchDateType", form) ?? "createdAt";

  /*
    상세 필터를 열어 둔 채로 들어오게 한다.

    주소에 상세 조건이 걸려 있는데 접혀 있으면, 목록이 걸러져 있는 이유가 화면 어디에도
    안 보인다 — "왜 이것밖에 안 나오지"가 된다.
  */
  useEffect(() => {
    const q = router.query;
    if (q.source || q.requestType || q.assignedDriverName || q.assigned || q.scheduleConfirmed || q.hasReport || q.adminMemo) {
      setDetailOpen(true);
    }
  }, [router.query]);

  // 평가사·발주사 목록은 고를 수 있어야 한다 — 이름을 외워서 치게 두면 오타로 0건이 나온다.
  useEffect(() => {
    fetch(`${API}/drivers`)
      .then(r => r.json())
      .then((rows: { name?: string }[]) => {
        const names = (Array.isArray(rows) ? rows : []).map(d => d.name).filter(Boolean) as string[];
        setDriverNames(Array.from(new Set(names)).sort((a, b) => a.localeCompare(b, "ko")));
      })
      .catch(() => {});

    fetch(`${API}/users/admins`)
      .then(r => r.json())
      .then((rows: { name?: string; company?: string | null }[]) => {
        const seen = new Map<string, string>();
        for (const u of Array.isArray(rows) ? rows : []) {
          if (u.company && !seen.has(u.company)) seen.set(u.company, u.name || u.company);
        }
        setSources([
          // 발주사를 거치지 않고 고객이 직접 신청한 건 — 발주사 계정이 없어 위 목록에 없다.
          { label: "카비어 (고객 직접신청)", value: "CARVIOR_INSPECTION" },
          ...Array.from(seen.entries()).map(([value, label]) => ({ label, value })),
        ]);
      })
      .catch(() => {});
  }, []);

  const handleFinish = useCallback(
    (formValue: any) => {
      const query: Record<string, any> = { ...router.query, ...formValue };

      // dayjs 배열(날짜범위)을 YYYY-MM-DD 문자열로 직렬화
      if (Array.isArray(formValue.searchDatePeriod)) {
        const [start, end] = formValue.searchDatePeriod;
        query.dateStart = start ? start.format('YYYY-MM-DD') : undefined;
        query.dateEnd = end ? end.format('YYYY-MM-DD') : undefined;
        delete query.searchDatePeriod;
      }

      // 빈 값은 주소에서 빼서, 걸린 조건만 남게 한다.
      for (const k of Object.keys(query)) {
        const v = query[k];
        if (v === undefined || v === "" || v === null || (Array.isArray(v) && v.length === 0)) delete query[k];
      }

      router.push({ pathname: router.pathname, query });
    },
    [router]
  );

  return (
    <DefaultSearchForm form={form} onFinish={handleFinish}>
      <FormSearch>
        {/* ── 기본 검색 — 자주 쓰는 것만 ── */}
        <FieldInline>
          <Form.Item label="날짜 기준" name="searchDateType" initialValue="createdAt">
            <Select dropdownMatchSelectWidth={false}>
              <Select.Option value="createdAt">접수일</Select.Option>
              <Select.Option value="preferredDate">검차 예정일</Select.Option>
              <Select.Option value="completedAt">완료일</Select.Option>
            </Select>
          </Form.Item>
          <Form.Item name="searchDatePeriod">
            <DateRangeField
              direction={searchDateType === "preferredDate" ? "future" : "past"}
              onQuickSelect={() => form.submit()}
            />
          </Form.Item>
        </FieldInline>

        <div>
          <Form.Item name="status" label="검차 상태">
            <Checkbox.Group options={statusOptions} />
          </Form.Item>
        </div>

        <div>
          <FieldInline>
            <Form.Item label="통합 검색" name="searchType" initialValue="all">
              <Select dropdownMatchSelectWidth={false} options={searchTypeOptions} />
            </Form.Item>
            <Form.Item name="searchText" className="grow">
              <Input placeholder="차량번호 · 차량명 · 신청번호 · 딜러명 · 고객명 · 연락처" allowClear />
            </Form.Item>
          </FieldInline>
        </div>

        {/* ── 상세 필터 — 접어 둔다 ── */}
        {detailOpen && (
          <>
            <FieldInline>
              <Form.Item label="발주사" name="source">
                <Select allowClear placeholder="전체" options={sources} dropdownMatchSelectWidth={false} style={{ minWidth: 180 }} />
              </Form.Item>
              <Form.Item label="검차 유형" name="requestType">
                <Select allowClear placeholder="전체" dropdownMatchSelectWidth={false} style={{ minWidth: 150 }}>
                  <Select.Option value="PURCHASE_ESCORT">구매동행</Select.Option>
                  <Select.Option value="REMOTE_INSPECTION">비대면검차</Select.Option>
                </Select>
              </Form.Item>
            </FieldInline>

            <FieldInline>
              <Form.Item label="배정 평가사" name="assignedDriverName">
                <Select
                  allowClear
                  showSearch
                  placeholder="전체"
                  options={driverNames.map(n => ({ label: n, value: n }))}
                  dropdownMatchSelectWidth={false}
                  style={{ minWidth: 150 }}
                />
              </Form.Item>
              <Form.Item label="배정 여부" name="assigned">
                <Select allowClear placeholder="전체" dropdownMatchSelectWidth={false} style={{ minWidth: 120 }}>
                  <Select.Option value="yes">배정됨</Select.Option>
                  <Select.Option value="no">미배정</Select.Option>
                </Select>
              </Form.Item>
            </FieldInline>

            <FieldInline>
              <Form.Item label="일정 확정" name="scheduleConfirmed">
                <Select allowClear placeholder="전체" dropdownMatchSelectWidth={false} style={{ minWidth: 120 }}>
                  <Select.Option value="yes">확정</Select.Option>
                  <Select.Option value="no">미확정</Select.Option>
                </Select>
              </Form.Item>
              <Form.Item label="리포트" name="hasReport">
                <Select allowClear placeholder="전체" dropdownMatchSelectWidth={false} style={{ minWidth: 120 }}>
                  <Select.Option value="yes">등록됨</Select.Option>
                  <Select.Option value="no">미등록</Select.Option>
                </Select>
              </Form.Item>
            </FieldInline>

            <div>
              <Form.Item name="adminMemo" label="관리자 메모">
                <Input placeholder="메모 내용으로 검색" allowClear />
              </Form.Item>
            </div>
          </>
        )}
      </FormSearch>

      {/* 버튼은 조건 바로 아래에 둔다 — 멀면 조건을 고치고 조회를 안 누른 채 기다리게 된다 */}
      <div className="flex justify-center items-center gap-2 -mt-3">
        <Button type="primary" htmlType="submit" className="flex items-center gap-2" icon={<Search size={16} />}>
          조회
        </Button>
        <Button
          onClick={() => {
            form.resetFields();
            router.push(router.pathname);
          }}
          className="flex items-center gap-2"
          icon={<RotateCcw size={16} />}
        >
          초기화
        </Button>
        <Button
          type="text"
          onClick={() => setDetailOpen(v => !v)}
          className="flex items-center gap-1 text-gray-500"
          icon={detailOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        >
          상세 필터
        </Button>
      </div>
    </DefaultSearchForm>
  );
};

export default React.memo(BookingSearch);
