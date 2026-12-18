import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { api } from "@/lib/api-client";

export type GateUser = Record<string, any>;

const GateUserContext = createContext<GateUser | null>(null);

export function useGateUser(): GateUser {
  return useContext(GateUserContext) ?? {};
}

function userFromResponse(response: any): GateUser | null {
  return (response?.user ??
    response?.data?.user ??
    response?.data ??
    null) as GateUser | null;
}

function rolesFor(user: GateUser): string[] {
  const roles = Array.isArray(user.roles) ? user.roles : user.role ? [user.role] : [];
  return roles.map((role) => String(role).toLowerCase());
}

/**
 * Post-hydration client session and role guard for `ssr: false` routes.
 * Throwing redirects inside `beforeLoad` on `ssr: false` routes makes
 * client hydration render `/auth` onto the server's route `<html lang="en">`
 * document and triggers React hydration error #418.
 */
export function ClientRoleGate({
  allowed,
  allowPath,
  routePrefix,
  children,
}: {
  allowed: string[];
  allowPath?: (pathname: string) => boolean;
  routePrefix?: string;
  children: ReactNode | ((user: GateUser) => ReactNode);
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [user, setUser] = useState<GateUser | null>(null);

  useEffect(() => {
    let active = true;
    const currentPath = location.pathname;

    if (
      currentPath === "/auth" ||
      currentPath.startsWith("/auth/") ||
      currentPath === "/access-denied" ||
      (routePrefix &&
        currentPath !== routePrefix &&
        !currentPath.startsWith(`${routePrefix}/`))
    ) {
      return () => {
        active = false;
      };
    }

    if (!api.getToken()) {
      void navigate({
        to: "/auth",
        search: { mode: "signin", redirect: location.href },
        replace: true,
      });
      return () => {
        active = false;
      };
    }

    void api
      .me()
      .then((res) => {
        if (!active) return;
        const resolved = userFromResponse(res);
        if (!resolved) {
          void navigate({
            to: "/auth",
            search: { mode: "signin", redirect: location.href },
            replace: true,
          });
          return;
        }
        const roles = rolesFor(resolved);
        if (allowed.length > 0 && !allowed.some((role) => roles.includes(role))) {
          void navigate({
            to: "/access-denied",
            search: { from: location.href },
            replace: true,
          });
          return;
        }
        if (allowPath && !allowPath(currentPath)) {
          void navigate({
            to: "/access-denied",
            search: { from: location.href },
            replace: true,
          });
          return;
        }
        setUser(resolved);
      })
      .catch((error: any) => {
        if (!active) return;
        const status = error?.status;
        if (status === 403) {
          void navigate({
            to: "/access-denied",
            search: { from: location.href },
            replace: true,
          });
          return;
        }
        if (status === 401) {
          api.setToken(null);
        }
        void navigate({
          to: "/auth",
          search: { mode: "signin", redirect: location.href },
          replace: true,
        });
      });

    return () => {
      active = false;
    };
  }, [allowed, allowPath, routePrefix, location.href, location.pathname, navigate]);

  if (!user) {
    return (
      <main
        id="main-content"
        className="grid min-h-[60vh] place-items-center bg-background px-4 text-sm text-muted-foreground"
      >
        Verifying session…
      </main>
    );
  }

  return (
    <GateUserContext.Provider value={user}>
      {typeof children === "function" ? children(user) : children}
    </GateUserContext.Provider>
  );
}
