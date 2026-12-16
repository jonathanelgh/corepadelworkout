import { redirect } from "next/navigation";
import { ChangePasswordModal } from "@/components/affiliates/change-password-modal";
import { AffiliateShell } from "@/components/affiliates/affiliate-shell";
import { loadRequestAffiliateDashboard } from "@/lib/affiliates/load-dashboard";
import { getRequestUser } from "@/utils/supabase/server";

export const dynamic = "force-dynamic";

export default async function AffiliateLayout({ children }: { children: React.ReactNode }) {
  const dashboard = await loadRequestAffiliateDashboard();
  if (!dashboard) {
    const user = await getRequestUser();
    // Middleware already sends anonymous users to /login. Avoid bouncing a
    // half-valid session back to /login?next=/affiliate (redirect loop).
    if (!user) redirect("/login");
    redirect("/member");
  }

  return (
    <AffiliateShell name={dashboard.profile.display_name}>
      {children}
      {dashboard.mustChangePassword ? <ChangePasswordModal /> : null}
    </AffiliateShell>
  );
}
