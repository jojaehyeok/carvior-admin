import { useState } from "react";
import {
  Bar,
  LabelList,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface IMonthlyPurchaseStat {
  month: string;   // "1월", "2월" 등 표시용 라벨
  총접수: number;
  매입성공: number;
  rate: number;    // 매입성공 / 총접수 * 100 (반올림)
}

/*
  색 — 눈으로 고르지 않고 검사기(dataviz 팔레트 검증)를 돌려서 통과한 값만 남겼다.
  연보라(총접수) 위에 진보라(매입 성공)를 겹쳐 놓기 때문에, 두 색이 색각이상에서도
  갈라져야 하고 흰 바탕과도 떨어져야 한다. 처음 고른 #DDD6FE/#7C3AED 는 명도대비에서
  떨어졌고, 라인에 보라를 하나 더 쓰면 정상시야에서 진보라와 구분이 안 됐다.
  아래 세 값이 전부 통과한 조합이다.
*/
const C_TOTAL = "#B9A9F5";   // 총접수 — 연한 실버 퍼플
const C_SUCCESS = "#5B21B6"; // 매입 성공 — 진한 보라
const C_RATE = "#C026D3";    // 성공률 라인

const INK = "#0b0b0b";
const INK_MUTED = "#898781";

function pct(n: number) {
  return `${Math.round(n)}%`;
}

/** 라인 위에 올리는 % 알약 — 오른쪽 축 눈금을 짚지 않아도 값을 읽을 수 있게 한다. */
function RateLabel({ x, y, value }: any) {
  if (value == null || x == null || y == null) return null;
  const text = pct(value);
  const w = text.length * 7 + 10;
  return (
    <g>
      <rect x={x - w / 2} y={y + 9} width={w} height={17} rx={8.5} fill={C_RATE} />
      <text x={x} y={y + 21} textAnchor="middle" fontSize={11} fontWeight={700} fill="#ffffff">
        {text}
      </text>
    </g>
  );
}

/** 연한 막대 꼭대기의 건수 — 색이 흐려도 값은 읽히게 한다. */
function CountLabel({ x, y, width, value }: any) {
  if (value == null) return null;
  return (
    <text
      x={x + width / 2}
      y={y - 6}
      textAnchor="middle"
      fontSize={11}
      fontWeight={700}
      fill={INK_MUTED}
    >
      {value}
    </text>
  );
}

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const d: IMonthlyPurchaseStat | undefined = payload[0]?.payload;
  if (!d) return null;
  return (
    <div className="rounded-xl border border-gray-100 bg-white px-3 py-2.5 shadow-lg">
      <p className="mb-1.5 text-xs font-bold" style={{ color: INK }}>{label}</p>
      <div className="space-y-1">
        {[
          { c: C_TOTAL, k: "총접수", v: `${d.총접수}건` },
          { c: C_SUCCESS, k: "매입 성공", v: `${d.매입성공}건` },
          { c: C_RATE, k: "성공률", v: pct(d.rate) },
        ].map((row) => (
          <div key={row.k} className="flex items-center gap-2 text-[11px]">
            <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: row.c }} />
            <span className="text-gray-500">{row.k}</span>
            <span className="ml-auto font-bold" style={{ color: INK }}>{row.v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** 헤더 아래 범례 — 색만으로 계열을 구분하지 않게, 이름을 항상 같이 적는다. */
function LegendRow() {
  return (
    <div className="flex items-center gap-3.5">
      {[
        { c: C_TOTAL, k: "총접수", shape: "bar" },
        { c: C_SUCCESS, k: "매입 성공", shape: "bar" },
        { c: C_RATE, k: "성공률", shape: "line" },
      ].map((it) => (
        <span key={it.k} className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500">
          {it.shape === "bar" ? (
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: it.c }} />
          ) : (
            <span className="h-0.5 w-4 rounded-full" style={{ background: it.c }} />
          )}
          {it.k}
        </span>
      ))}
    </div>
  );
}

/** KPI 타일 — 숫자는 본문 잉크로 쓰고, 색은 옆의 점이 가진다. */
function Kpi({ label, value, sub, subTone }: { label: string; value: string; sub?: string; subTone?: "up" | "down" | "flat" }) {
  const toneClass =
    subTone === "up" ? "text-emerald-600" : subTone === "down" ? "text-rose-600" : "text-gray-400";
  return (
    <div className="rounded-xl bg-gray-50 px-3.5 py-3">
      <p className="text-[11px] font-semibold text-gray-500">{label}</p>
      <p className="mt-0.5 text-xl font-extrabold leading-none" style={{ color: INK }}>{value}</p>
      {sub && <p className={`mt-1 text-[11px] font-semibold ${toneClass}`}>{sub}</p>}
    </div>
  );
}

function DataTable({ data }: { data: IMonthlyPurchaseStat[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-gray-100 text-gray-400">
            <th className="py-2 pr-3 text-left font-semibold">월</th>
            <th className="py-2 px-3 text-right font-semibold">총접수</th>
            <th className="py-2 px-3 text-right font-semibold">매입 성공</th>
            <th className="py-2 pl-3 text-right font-semibold">성공률</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.month} className="border-b border-gray-50 last:border-0">
              <td className="py-2 pr-3 font-semibold" style={{ color: INK }}>{d.month}</td>
              <td className="py-2 px-3 text-right text-gray-600">{d.총접수}건</td>
              <td className="py-2 px-3 text-right text-gray-600">{d.매입성공}건</td>
              <td className="py-2 pl-3 text-right font-bold" style={{ color: INK }}>{pct(d.rate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PurchasePerformance({ data }: { data: IMonthlyPurchaseStat[] }) {
  const [asTable, setAsTable] = useState(false);

  if (!data.length) return null;

  const period = data.length > 1 ? `${data[0].month} — ${data[data.length - 1].month}` : data[0].month;

  // 월평균은 달마다의 성공률을 평균 낸 값이다(건수 가중이 아니라). 라벨이 "월평균"이라
  // 가중 평균을 넣으면 이름과 값이 어긋난다.
  const avgRate = Math.round(data.reduce((a, d) => a + d.rate, 0) / data.length);

  const last = data[data.length - 1];
  const prev = data.length > 1 ? data[data.length - 2] : null;
  const deltaPp = prev ? last.rate - prev.rate : null;

  const best = data.reduce((a, d) => (d.rate > a.rate ? d : a), data[0]);

  return (
    <div className="mb-6 rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-gray-700">매입 성과 분석</p>
          <p className="mt-0.5 text-xs text-gray-400">최근 6개월 매입 현황</p>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="rounded-lg bg-gray-50 px-2.5 py-1 text-[11px] font-semibold text-gray-500">
            {period}
          </span>
          <button
            type="button"
            onClick={() => setAsTable((v) => !v)}
            className="rounded-lg border border-gray-200 px-2.5 py-1 text-[11px] font-semibold text-gray-500 transition-colors hover:border-gray-300 hover:text-gray-700"
          >
            {asTable ? "그래프 보기" : "표 보기"}
          </button>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-3 gap-2.5">
        <Kpi label="월평균 성공률" value={pct(avgRate)} />
        <Kpi
          label="이번 달 성공률"
          value={pct(last.rate)}
          sub={deltaPp == null ? undefined : `${deltaPp > 0 ? "↑" : deltaPp < 0 ? "↓" : "—"} ${Math.abs(deltaPp)}%p 전월 대비`}
          subTone={deltaPp == null ? "flat" : deltaPp > 0 ? "up" : deltaPp < 0 ? "down" : "flat"}
        />
        <Kpi label="최고 성공률" value={pct(best.rate)} sub={best.month} subTone="flat" />
      </div>

      {asTable ? (
        <DataTable data={data} />
      ) : (
        <>
      <div className="mb-2">
        <LegendRow />
      </div>

      <ResponsiveContainer width="100%" height={260}>
        <ComposedChart data={data} margin={{ top: 28, right: 4, left: -8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#eceae3" />
          <XAxis
            xAxisId="back"
            dataKey="month"
            tick={{ fontSize: 12, fill: INK_MUTED }}
            axisLine={{ stroke: "#c3c2b7" }}
            tickLine={false}
          />
          {/*
            같은 칸에 막대를 둘 넣으면 recharts 는 둘을 나란히 세운다. 겹쳐 그리려면
            막대마다 자기 카테고리 축이 있어야 각자 칸 한가운데에 선다 — 그래서 축이
            둘이고, 앞의 것은 눈금을 감춘다(라벨이 두 번 찍히면 안 되니까).
          */}
          <XAxis xAxisId="front" dataKey="month" hide />
          {/* 건수 축(왼쪽) */}
          <YAxis
            yAxisId="count"
            allowDecimals={false}
            tick={{ fontSize: 11, fill: INK_MUTED }}
            axisLine={false}
            tickLine={false}
            width={36}
          />
          {/*
            성공률 축(오른쪽, 0~100%) — 건수와 비율은 단위가 달라서 축을 둘 쓴다.
            축을 둘 쓰면 두 선이 만나는 지점에 없는 의미가 생기므로, 눈금을 감추지 않고
            드러내고 라인의 각 점에 % 값을 직접 붙여서 축을 짚지 않아도 읽히게 했다.
          */}
          <YAxis
            yAxisId="rate"
            orientation="right"
            domain={[0, 100]}
            ticks={[0, 50, 100]}
            tickFormatter={(v: number) => `${v}%`}
            tick={{ fontSize: 11, fill: INK_MUTED }}
            axisLine={false}
            tickLine={false}
            width={38}
          />
          <RechartsTooltip cursor={{ fill: "rgba(0,0,0,0.035)" }} content={<ChartTooltip />} />
          {/*
            두 막대를 같은 자리에 겹쳐 놓는다(stack 아님). 연한 총접수를 넓게, 진한
            매입 성공을 좁게 그려서 뒤쪽이 항상 양옆으로 남는다 — 한 달 전부 성공해도
            총접수 막대가 사라지지 않는다.
          */}
          <Bar
            xAxisId="back"
            yAxisId="count"
            dataKey="총접수"
            fill={C_TOTAL}
            radius={[4, 4, 0, 0]}
            barSize={38}
          >
            <LabelList dataKey="총접수" content={CountLabel} />
          </Bar>
          <Bar
            xAxisId="front"
            yAxisId="count"
            dataKey="매입성공"
            name="매입 성공"
            fill={C_SUCCESS}
            radius={[4, 4, 0, 0]}
            barSize={20}
          />
          <Line
            xAxisId="front"
            yAxisId="rate"
            type="monotone"
            dataKey="rate"
            name="성공률"
            stroke={C_RATE}
            strokeWidth={2}
            dot={{ r: 4, fill: C_RATE, stroke: "#ffffff", strokeWidth: 2 }}
            activeDot={{ r: 6, fill: C_RATE, stroke: "#ffffff", strokeWidth: 2 }}
            label={<RateLabel />}
          />
        </ComposedChart>
      </ResponsiveContainer>
        </>
      )}

      <p className="mt-2 text-[11px] text-gray-400">
        계약서 작성자가 채워진 건을 매입 성공으로 집계합니다. 구매동행(카비어 검차) 건은 제외.
      </p>
    </div>
  );
}
