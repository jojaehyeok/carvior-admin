import { signIn } from "next-auth/react";
import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { markEmbed } from "@/lib/embedMode";

/**
 * 비즈에서 발주사 패널로 들어오는 문.
 *
 * 비즈가 끊어 온 90초짜리 표를 주소 뒤(#)에 달고 들어온다. 물음표(?)가 아니라 #인
 * 이유: # 뒤는 서버로 가지 않아서 중간 프록시 접속기록과 리퍼러에 표가 남지 않는다
 * (carvior.store → 비즈 방향도 같은 방식이다).
 *
 * 레이아웃을 쓰지 않는다 — 로그인 전이라 왼쪽 메뉴를 그릴 수 없고, 어차피 한 번
 * 지나가는 화면이다.
 */
export default function PanelEntry() {
  const router = useRouter();
  const [message, setMessage] = useState("발주사 패널을 여는 중입니다…");
  const [failed, setFailed] = useState(false);
  /* 개발 모드는 효과를 두 번 돌린다. 표는 한 번만 써야 해서 못을 박는다. */
  const started = useRef(false);

  useEffect(() => {
    if (!router.isReady || started.current) return;
    started.current = true;

    const hit = /(?:^|[#&])ticket=([^&]+)/.exec(window.location.hash);
    const ticket = hit ? decodeURIComponent(hit[1]) : "";

    /*
      표를 주소창에서 즉시 지운다. 90초짜리라도 뒤로가기·새로고침·어깨너머로
      남을 이유가 없다.
    */
    window.history.replaceState(null, "", window.location.pathname + window.location.search);

    const next = typeof router.query.next === "string" ? router.query.next : "/";

    if (!ticket) {
      setFailed(true);
      setMessage("표가 없습니다. 비즈에서 검차 메뉴를 다시 눌러 주세요.");
      return;
    }

    // 화면을 그리기 전에 켜 둔다 — 늦으면 왼쪽 메뉴가 한 번 깜빡인다.
    markEmbed();

    signIn("login-credentials", { panelTicket: ticket, redirect: false })
      .then((res) => {
        if (res?.ok) {
          const path = next.startsWith("/") ? next : "/";
          const mark = path.includes("?") ? "&embed=1" : "?embed=1";
          window.location.replace(`${router.basePath}${path}${mark}`);
          return;
        }
        setFailed(true);
        setMessage("표가 만료되었습니다. 비즈에서 다시 눌러 주세요.");
      })
      .catch(() => {
        setFailed(true);
        setMessage("연결에 실패했습니다. 잠시 후 다시 눌러 주세요.");
      });
  }, [router]);

  return (
    <div className="flex items-center justify-center w-full h-screen px-6 bg-white">
      <p className={`text-sm ${failed ? "text-red-500" : "text-gray-500"}`}>{message}</p>
    </div>
  );
}
