import { ChevronDown, ChevronUp } from "lucide-react";
import { useRouter } from "next/router";
import React, { useEffect, useMemo, useState } from "react";
import { IMenu, isEqualPath } from ".";
import NavItem from "./nav-item";

interface INavMenuProps {
  menu: IMenu;
}

const NavMenu = ({ menu }: INavMenuProps) => {
  const router = useRouter();

  // 지금 보고 있는 화면이 이 그룹 안에 있나.
  //
  // 메뉴가 10그룹으로 늘면서 "지금 어디에 있는지"가 안 보이면 길을 잃는다.
  // 그룹을 접어 둬도 제목에 표시가 남아야 한다.
  const hasActiveChild = useMemo(
    () => !!menu.submenu?.some((v) => (v.isActive || isEqualPath)(router, v.link)),
    [menu.submenu, router],
  );

  const [isShowSubMenu, setIsShowSubMenu] = useState(hasActiveChild);

  /*
    주소로 바로 들어왔을 때도 그 그룹이 펼쳐져야 한다.

    전에는 useState 초기값으로만 판단해서, 첫 렌더 이후에 화면을 옮기면(메뉴를 거치지
    않고 주소창이나 뒤로가기로) 해당 그룹이 접힌 채로 남았다 — 메뉴에서 현재 위치를
    찾을 수 없었다.

    펼치기만 하고 접지는 않는다. 사용자가 일부러 펼쳐 둔 다른 그룹을 멋대로 닫으면
    그게 더 거슬린다.
  */
  useEffect(() => {
    if (hasActiveChild) setIsShowSubMenu(true);
  }, [hasActiveChild]);

  if (menu.submenu) {
    return (
      <li>
        <a
          onClick={() => setIsShowSubMenu(!isShowSubMenu)}
          className={hasActiveChild ? "group-current" : ""}
        >
          {menu.icon}
          <span className="cursor-pointer grow">{menu.name}</span>
          {menu.submenu && menu.submenu.length > 0 ? (
            isShowSubMenu ? (
              <ChevronUp className="w-6 h-6 text-gray-500" />
            ) : (
              <ChevronDown className="w-6 h-6 text-gray-500" />
            )
          ) : (
            <></>
          )}
        </a>
        <ul className={isShowSubMenu ? "block" : "hidden"}>
          {menu.submenu.map((sub) => {
            return <NavItem key={sub.name} item={sub} />;
          })}
        </ul>
      </li>
    );
  }

  return <NavItem item={menu} />;
};

export default React.memo(NavMenu);
