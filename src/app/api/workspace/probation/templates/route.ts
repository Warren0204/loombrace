import { getVerifiedSessionContext } from "@/lib/authz";
import { saveProbationTemplateSchema } from "@/modules/probation/schemas";
import { saveProbationTemplate } from "@/modules/probation/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(
      request,
      saveProbationTemplateSchema
    );
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await saveProbationTemplate(ctx, data, meta);
    return jsonSuccess(result, data.editingPrbId ? 200 : 201);
  } catch (error) {
    return handleModuleError(error);
  }
}
