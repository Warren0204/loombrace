import { getVerifiedSessionContext } from "@/lib/authz";
import {
  resolveDtrExceptionSchema,
  submitDtrExceptionSchema,
} from "@/modules/attendance/schemas";
import {
  resolveDtrException,
  submitDtrException,
} from "@/modules/attendance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, submitDtrExceptionSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await submitDtrException(ctx, data, meta);
    return jsonSuccess(result, 201);
  } catch (error) {
    return handleModuleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, resolveDtrExceptionSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await resolveDtrException(ctx, data, meta);
    return jsonSuccess(result, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}
