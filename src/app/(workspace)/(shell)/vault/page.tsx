import type { Metadata } from "next";
import { HrVaultPanel } from "@/components/workspace/hr-vault-panel";

export const metadata: Metadata = {
  title: "HR 201 Vault",
  description:
    "OU-scoped 201 verification queue, PEME Health SPI isolation, AAL2 pre-signed access, 4-tier statutory retention and certified disposal, Tier-2 ENF notarization archive, and 1-click DOLE DO 238-23 inspection packets.",
};

export default function HrVaultPage() {
  return <HrVaultPanel />;
}
