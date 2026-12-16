import { getVerifiedSessionContext } from "@/lib/authz";
import { auditTamperProbeSchema } from "@/modules/compliance/schemas";
import { listAuditLogs, probeAuditLogTamper } from "@/modules/compliance/service";
import {
  extractTrustedRequestMeta,
  handleModuleError,
  jsonSuccess,
  parseStrictJson,
} from "@/modules/shared/http";

export async function GET(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const logs = await listAuditLogs(ctx);
    return jsonSuccess({ ok: true, auditLogs: logs }, 200);
  } catch (error) {
    return handleModuleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getVerifiedSessionContext(request.headers);
    const { data } = await parseStrictJson(request, auditTamperProbeSchema);
    const meta = extractTrustedRequestMeta(request.headers);
    const result = await probeAuditLogTamper(ctx, data, meta);
    return jsonSuccess(result, result.httpStatus);
  } catch (error) {
    return handleModuleError(error);
  }
}
