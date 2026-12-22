import { getVerifiedSessionContext } from "@/lib/authz";
import { offboardingViewSchema } from "@/modules/offboarding/schemas";
import { getOffboardingWorkspaceState } from "@/modules/offboarding/service";
import {
  handleModuleError,
  jsonSuccess,
  ModuleError,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const url = new URL(request.url);
    const rawView = url.searchParams.get("view")?.trim();

    let view: "hr" | "team" | "me" | undefined;
    if (rawView) {
      const parsed = offboardingViewSchema.safeParse(rawView);
      if (!parsed.success) {
        throw new ModuleError(
          422,
          "422_INVALID_OFFBOARDING_VIEW",
          "view must be one of: hr, team, me."
        );
      }
      view = parsed.data;
    }

    const result = await getOffboardingWorkspaceState(ctx, { view });
    return jsonSuccess({ ok: true, ...result }, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
