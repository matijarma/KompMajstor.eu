import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

import { ClientApp } from "./client";
import { OperatorApp } from "./operator";
import { applyInitialTheme } from "./theme";

applyInitialTheme();

function currentRoute(): string {
  return `${location.pathname}${location.search}`;
}

function Portal(): preact.JSX.Element {
  const [route, setRoute] = useState(currentRoute);
  const pathname = route.split("?")[0] || "/";

  useEffect(() => {
    const onPopState = () => setRoute(currentRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = (href: string) => {
    const target = new URL(href, location.origin);
    if (target.origin !== location.origin) {
      location.assign(target.href);
      return;
    }
    history.pushState({}, "", `${target.pathname}${target.search}${target.hash}`);
    setRoute(currentRoute());
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>("#main-content")?.focus();
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  };

  return pathname.startsWith("/km") ? (
    <OperatorApp path={pathname} navigate={navigate} />
  ) : (
    <ClientApp path={pathname} navigate={navigate} />
  );
}

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("Portal root is missing");
render(<Portal />, root);
