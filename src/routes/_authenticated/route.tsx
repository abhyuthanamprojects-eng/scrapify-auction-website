import { createFileRoute, Outlet } from "@tanstack/react-router";
import { ClientRoleGate } from "@/components/client-role-gate";

const ANY_AUTHENTICATED_ROLE: string[] = [];

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  component: () => (
    <ClientRoleGate allowed={ANY_AUTHENTICATED_ROLE}>
      <Outlet />
    </ClientRoleGate>
  ),
});
