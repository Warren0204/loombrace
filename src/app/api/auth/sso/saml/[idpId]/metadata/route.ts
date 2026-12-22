import { NextResponse } from "next/server";
import {
  handleModuleError,
  ModuleError,
  NO_STORE_HEADERS,
} from "@/modules/shared/http";
import { UUID_PARAM_SCHEMA } from "@/modules/sso-scim/schemas";
import { getSamlSpMetadataXml } from "@/modules/sso-scim/service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ idpId: string }> }
) {
  try {
    const { idpId } = await context.params;
    if (!UUID_PARAM_SCHEMA.safeParse(idpId).success) {
      throw new ModuleError(
        422,
        "422_INVALID_IDP_ID",
        "Identity provider identifier must be a valid UUID."
      );
    }

    const xml = await getSamlSpMetadataXml(idpId);
    return new NextResponse(xml, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "application/samlmetadata+xml; charset=utf-8",
      },
    });
  } catch (error) {
    return handleModuleError(error);
  }
}
