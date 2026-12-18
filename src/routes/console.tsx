import { createFileRoute, Outlet } from "@tanstack/react-router";
import { ClientRoleGate } from "@/components/client-role-gate";
import { ConsoleShell } from "@/components/console/shell";

const SELLER_ROLES = ["seller"];
const SELLER_PATHS = ["/console/events", "/console/orders", "/console/disputes"];

function allowSellerPath(pathname: string): boolean {
  return (
    pathname === "/console" ||
    SELLER_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))
  );
}

export const Route = createFileRoute("/console")({
  ssr: false,
  component: () => (
    <ClientRoleGate allowed={SELLER_ROLES} routePrefix="/console" allowPath={allowSellerPath}>
      <ConsoleShell>
        <Outlet />
      </ConsoleShell>
    </ClientRoleGate>
  ),
});
