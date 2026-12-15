import { useEffect, useState } from "react";

/** 비즈 안에 끼워져 있다는 표시. 한 번 켜지면 그 탭 안에서는 계속 켜져 있다. */
const FLAG = "carvior-embed";

/**
 * 비즈(biz.carvior.store) 안의 틀(iframe)로 열렸는지.
 *
 * 주소에 ?embed=1 이 한 번만 붙어도 그 뒤로는 계속 끼움 모드다 — 대시보드 안에서
 * 링크를 눌러 이동하면 그 표시가 떨어져 나가는데, 그때 왼쪽 메뉴가 갑자기 다시
 * 나타나면 비즈 메뉴와 두 줄이 된다. 그래서 탭에 적어 둔다(sessionStorage —
 * 탭을 닫으면 사라져서 평소 대시보드 사용에는 영향이 없다).
 */
export function useEmbedMode(): boolean {
  const [embed, setEmbed] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (new URLSearchParams(window.location.search).get("embed") === "1") {
        window.sessionStorage.setItem(FLAG, "1");
      }
      setEmbed(window.sessionStorage.getItem(FLAG) === "1");
    } catch {
      // 사생활 보호 모드 등에서 sessionStorage 가 막히면 그냥 평소 화면으로 둔다.
      setEmbed(new URLSearchParams(window.location.search).get("embed") === "1");
    }
  }, []);

  return embed;
}

/** 로그인 직후, 화면을 그리기 전에 켜 둔다. */
export function markEmbed() {
  try {
    window.sessionStorage.setItem(FLAG, "1");
  } catch {
    /* 막혀 있으면 주소의 ?embed=1 로 버틴다 */
  }
}
