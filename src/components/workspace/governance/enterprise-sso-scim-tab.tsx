"use client";

import * as React from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Copy,
  FileCode2,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type {
  EnterpriseSsoScimStateDto,
  RedactedIdpDto,
  RedactedScimTokenDto,
} from "@/modules/sso-scim/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const TEXTAREA_CLASS =
  "w-full min-h-28 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

interface NoticeState {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

interface EnterpriseSsoScimTabProps {
  readonly isLiveMode: boolean;
  readonly isOwner: boolean;
  readonly actorGroupCode: string;
  readonly actorPrivilegeRank: number;
}

export function EnterpriseSsoScimTab({
  isLiveMode,
  isOwner,
  actorGroupCode,
  actorPrivilegeRank,
}: EnterpriseSsoScimTabProps) {
  const [state, setState] = React.useState<EnterpriseSsoScimStateDto | null>(
    null
  );
  const [loading, setLoading] = React.useState(false);
  const [notice, setNotice] = React.useState<NoticeState | null>(null);

  // Add Identity Provider Dialog state
  const [addIdpOpen, setAddIdpOpen] = React.useState(false);
  const [idpProtocol, setIdpProtocol] = React.useState<"OIDC" | "SAML_2_0">(
    "OIDC"
  );
  const [idpDmnId, setIdpDmnId] = React.useState("");
  const [idpDisplayName, setIdpDisplayName] = React.useState("");
  const [idpStatus, setIdpStatus] = React.useState<"DRAFT" | "ACTIVE">("DRAFT");
  const [idpJit, setIdpJit] = React.useState(false);
  const [oidcIssuerUrl, setOidcIssuerUrl] = React.useState("");
  const [oidcClientId, setOidcClientId] = React.useState("");
  const [oidcClientSecret, setOidcClientSecret] = React.useState("");
  const [oidcAuthUrl, setOidcAuthUrl] = React.useState("");
  const [oidcTokenUrl, setOidcTokenUrl] = React.useState("");
  const [oidcJwksUrl, setOidcJwksUrl] = React.useState("");
  const [samlEntityId, setSamlEntityId] = React.useState("");
  const [samlSsoUrl, setSamlSsoUrl] = React.useState("");
  const [samlCertPem, setSamlCertPem] = React.useState("");
  const [idpSubmitting, setIdpSubmitting] = React.useState(false);

  // SAML SP Metadata preview dialog
  const [metadataDialogIdp, setMetadataDialogIdp] =
    React.useState<RedactedIdpDto | null>(null);
  const [metadataXml, setMetadataXml] = React.useState<string>("");
  const [metadataLoading, setMetadataLoading] = React.useState(false);

  // Confirm status / SSO-only / delete IdP dialog (always checked={false} initially)
  const [confirmIdpAction, setConfirmIdpAction] = React.useState<
    | { readonly kind: "ACTIVATE"; readonly idp: RedactedIdpDto }
    | { readonly kind: "DISABLE"; readonly idp: RedactedIdpDto }
    | { readonly kind: "ENFORCE_SSO"; readonly idp: RedactedIdpDto }
    | { readonly kind: "RELAX_SSO"; readonly idp: RedactedIdpDto }
    | { readonly kind: "DELETE"; readonly idp: RedactedIdpDto }
    | null
  >(null);
  const [confirmIdpChecked, setConfirmIdpChecked] = React.useState(false);
  const [confirmIdpPending, setConfirmIdpPending] = React.useState(false);

  // Generate SCIM Token dialog (single-reveal kept strictly in React state)
  const [createTokenOpen, setCreateTokenOpen] = React.useState(false);
  const [tokenName, setTokenName] = React.useState("");
  const [tokenExpiryDays, setTokenExpiryDays] = React.useState("90");
  const [tokenSubmitting, setTokenSubmitting] = React.useState(false);
  const [revealedRawToken, setRevealedRawToken] = React.useState<string | null>(
    null
  );

  // Revoke SCIM Token dialog (always checked={false} initially)
  const [revokeTarget, setRevokeTarget] =
    React.useState<RedactedScimTokenDto | null>(null);
  const [revokeChecked, setRevokeChecked] = React.useState(false);
  const [revokePending, setRevokePending] = React.useState(false);

  const applyLoadedState = React.useCallback(
    (nextState: EnterpriseSsoScimStateDto) => {
      setState(nextState);
      setIdpDmnId((prev) => {
        if (prev) return prev;
        const preferred =
          nextState.domains.find((d) => d.isVerified) ?? nextState.domains[0];
        return preferred?.dmnId ?? "";
      });
    },
    []
  );

  const loadState = React.useCallback(async () => {
    if (!isLiveMode) return;
    setLoading(true);
    try {
      const response = await fetch("/api/workspace/sso/state", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const json = (await response.json().catch(() => ({}))) as Partial<
        EnterpriseSsoScimStateDto & { code?: string; message?: string }
      >;
      if (!response.ok) {
        setNotice({
          tone: "error",
          code: json.code ?? `HTTP_${response.status}`,
          message:
            json.message ??
            "Unable to load Enterprise SSO & SCIM configuration.",
        });
        return;
      }
      applyLoadedState(json as EnterpriseSsoScimStateDto);
    } catch {
      setNotice({
        tone: "error",
        code: "503_NETWORK_ERROR",
        message: "Unable to connect to the Enterprise SSO & SCIM API.",
      });
    } finally {
      setLoading(false);
    }
  }, [applyLoadedState, isLiveMode]);

  React.useEffect(() => {
    if (!isLiveMode) return;
    let active = true;
    fetch("/api/workspace/sso/state", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        const json = (await response.json().catch(() => ({}))) as Partial<
          EnterpriseSsoScimStateDto & { code?: string; message?: string }
        >;
        if (!active) return;
        if (!response.ok) {
          setNotice({
            tone: "error",
            code: json.code ?? `HTTP_${response.status}`,
            message:
              json.message ??
              "Unable to load Enterprise SSO & SCIM configuration.",
          });
          return;
        }
        applyLoadedState(json as EnterpriseSsoScimStateDto);
      })
      .catch(() => {
        if (!active) return;
        setNotice({
          tone: "error",
          code: "503_NETWORK_ERROR",
          message: "Unable to connect to the Enterprise SSO & SCIM API.",
        });
      });

    return () => {
      active = false;
    };
  }, [applyLoadedState, isLiveMode]);

  const canManage = isLiveMode ? Boolean(state?.canManage) : isOwner;

  const domainItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const d of state?.domains ?? []) {
      map[d.dmnId] = `${d.hostname}${d.isVerified ? " (Verified)" : " (Pending DNS)"}`;
    }
    return map;
  }, [state?.domains]);

  const protocolItems: Record<string, string> = {
    OIDC: "OpenID Connect (OIDC · PKCE S256)",
    SAML_2_0: "SAML 2.0 (Signed Assertion)",
  };

  const statusItems: Record<string, string> = {
    DRAFT: "Draft (non-enforcing)",
    ACTIVE: "Active (requires verified domain)",
  };

  const resetAddIdpForm = () => {
    setIdpProtocol("OIDC");
    setIdpDisplayName("");
    setIdpStatus("DRAFT");
    setIdpJit(false);
    setOidcIssuerUrl("");
    setOidcClientId("");
    setOidcClientSecret("");
    setOidcAuthUrl("");
    setOidcTokenUrl("");
    setOidcJwksUrl("");
    setSamlEntityId("");
    setSamlSsoUrl("");
    setSamlCertPem("");
  };

  const handleCopyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice({
        tone: "success",
        message: `Copied ${label} to clipboard.`,
      });
    } catch {
      setNotice({
        tone: "neutral",
        message: `Clipboard unavailable. Select and copy ${label} manually.`,
      });
    }
  };

  const handleOpenMetadataDialog = async (idp: RedactedIdpDto) => {
    setMetadataDialogIdp(idp);
    setMetadataXml("");
    if (idp.status !== "ACTIVE" || !idp.samlMetadataPath) {
      setMetadataXml(
        `<!-- SP Metadata preview is published once this SAML 2.0 provider is set to ACTIVE -->\n<EntityDescriptor entityID="${state?.spEntityIdBase ?? ""}/${idp.idpId}/metadata" />`
      );
      return;
    }
    setMetadataLoading(true);
    try {
      const res = await fetch(idp.samlMetadataPath, {
        method: "GET",
        cache: "no-store",
      });
      const text = await res.text();
      setMetadataXml(text);
    } catch {
      setMetadataXml("<!-- Unable to retrieve live SP metadata XML -->");
    } finally {
      setMetadataLoading(false);
    }
  };

  const handleCreateIdp = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (idpSubmitting) return;
    setIdpSubmitting(true);
    try {
      const payload =
        idpProtocol === "OIDC"
          ? {
              protocol: "OIDC" as const,
              dmnId: idpDmnId,
              displayName: idpDisplayName,
              status: idpStatus,
              enforceSsoOnly: false,
              jitProvisioningEnabled: idpJit,
              oidcIssuerUrl,
              oidcClientId,
              ...(oidcClientSecret.trim()
                ? { oidcClientSecret: oidcClientSecret.trim() }
                : {}),
              ...(oidcAuthUrl.trim()
                ? { oidcAuthorizationEndpoint: oidcAuthUrl.trim() }
                : {}),
              ...(oidcTokenUrl.trim()
                ? { oidcTokenEndpoint: oidcTokenUrl.trim() }
                : {}),
              ...(oidcJwksUrl.trim()
                ? { oidcJwksUri: oidcJwksUrl.trim() }
                : {}),
            }
          : {
              protocol: "SAML_2_0" as const,
              dmnId: idpDmnId,
              displayName: idpDisplayName,
              status: idpStatus,
              enforceSsoOnly: false,
              jitProvisioningEnabled: idpJit,
              samlEntityId,
              samlSsoUrl,
              samlX509CertPem: samlCertPem,
            };

      const res = await callWorkspaceApi<{
        ok: boolean;
        provider?: RedactedIdpDto;
      }>("/api/workspace/sso/providers", "POST", payload);

      if (!res.ok) {
        setNotice({
          tone: "error",
          code: res.data.code,
          message:
            res.data.message ?? "Unable to create identity provider.",
        });
        return;
      }

      setNotice({
        tone: "success",
        message: `Added ${idpProtocol === "OIDC" ? "OIDC" : "SAML 2.0"} identity provider "${idpDisplayName.trim()}".`,
      });
      setAddIdpOpen(false);
      resetAddIdpForm();
      await loadState();
    } finally {
      setIdpSubmitting(false);
    }
  };

  const handleConfirmIdpMutation = async () => {
    if (!confirmIdpAction || !confirmIdpChecked || confirmIdpPending) return;
    setConfirmIdpPending(true);
    try {
      const { kind, idp } = confirmIdpAction;
      let res;
      if (kind === "DELETE") {
        res = await callWorkspaceApi<{ ok: boolean }>(
          `/api/workspace/sso/providers/${idp.idpId}`,
          "DELETE"
        );
      } else {
        const body =
          kind === "ACTIVATE"
            ? { status: "ACTIVE" }
            : kind === "DISABLE"
              ? { status: "DISABLED", enforceSsoOnly: false }
              : kind === "ENFORCE_SSO"
                ? { enforceSsoOnly: true }
                : { enforceSsoOnly: false };
        res = await callWorkspaceApi<{ ok: boolean }>(
          `/api/workspace/sso/providers/${idp.idpId}`,
          "PATCH",
          body
        );
      }

      if (!res.ok) {
        setNotice({
          tone: "error",
          code: res.data.code,
          message: res.data.message ?? "Identity provider update failed.",
        });
      } else {
        setNotice({
          tone: "success",
          message: `Updated identity provider "${idp.displayName}".`,
        });
        await loadState();
      }
      setConfirmIdpAction(null);
      setConfirmIdpChecked(false);
    } finally {
      setConfirmIdpPending(false);
    }
  };

  const handleGenerateToken = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (tokenSubmitting) return;
    setTokenSubmitting(true);
    try {
      const parsedDays = Number.parseInt(tokenExpiryDays, 10);
      const res = await callWorkspaceApi<{
        ok: boolean;
        rawToken?: string;
        token?: RedactedScimTokenDto;
      }>("/api/workspace/sso/scim-tokens", "POST", {
        name: tokenName,
        expiresInDays:
          Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : null,
      });

      if (!res.ok || !res.data.rawToken) {
        setNotice({
          tone: "error",
          code: res.data.code,
          message: res.data.message ?? "Unable to generate SCIM bearer token.",
        });
        return;
      }

      setRevealedRawToken(res.data.rawToken);
      setTokenName("");
      setNotice({
        tone: "success",
        message:
          "Generated SCIM 2.0 bearer token. Copy it now before closing this dialog.",
      });
      await loadState();
    } finally {
      setTokenSubmitting(false);
    }
  };

  const handleRevokeToken = async () => {
    if (!revokeTarget || !revokeChecked || revokePending) return;
    setRevokePending(true);
    try {
      const res = await callWorkspaceApi<{ ok: boolean }>(
        `/api/workspace/sso/scim-tokens/${revokeTarget.scmId}/revoke`,
        "POST",
        {}
      );
      if (!res.ok) {
        setNotice({
          tone: "error",
          code: res.data.code,
          message: res.data.message ?? "Unable to revoke SCIM bearer token.",
        });
      } else {
        setNotice({
          tone: "success",
          message: `Revoked SCIM bearer token "${revokeTarget.name}".`,
        });
        await loadState();
      }
      setRevokeTarget(null);
      setRevokeChecked(false);
    } finally {
      setRevokePending(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Feedback live region */}
      <div aria-live="polite" role="status">
        {notice && (
          <div
            className={cn(
              "flex items-start gap-2.5 rounded-xl border p-4 text-xs leading-relaxed font-medium",
              notice.tone === "error"
                ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                : notice.tone === "success"
                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                  : "border-border bg-surface-subtle text-foreground"
            )}
          >
            {notice.tone === "error" ? (
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <CheckCircle2
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              {notice.code && (
                <span className="inline-block rounded bg-card/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                  {notice.code}
                </span>
              )}
              <p>{notice.message}</p>
            </div>
          </div>
        )}
      </div>

      {/* Owner-only guardrail notice for Global PEOPLE_ADMIN */}
      {!canManage && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/40 p-4 text-xs leading-relaxed text-status-overbreak-fg"
        >
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            <strong className="font-semibold">
              Read-Only View (403_OWNER_ONLY_CONTROL):
            </strong>{" "}
            As Global <code className="font-mono">{actorGroupCode}</code> (Rank{" "}
            {actorPrivilegeRank}), you can inspect configured SSO providers and
            SCIM token metadata. Creating, activating, enforcing SSO-only mode,
            or generating/revoking SCIM tokens requires an active{" "}
            <code className="font-mono">ORG_OWNER</code> with fresh AAL2
            re-authentication (&lt;= 5 min).
          </p>
        </div>
      )}

      {/* Break-Glass Owner Continuity & Freshness Notice */}
      {canManage && isLiveMode && (
        <div
          role="note"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary-subtle/50 p-4 text-xs leading-relaxed text-foreground"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck
              className="mt-0.5 size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <p>
              <strong className="font-semibold">
                Break-Glass Continuity Protected:
              </strong>{" "}
              Even when <strong>Enforce SSO-Only</strong> is enabled on an
              active identity provider, active{" "}
              <code className="font-mono">ORG_OWNER</code> accounts and
              designated break-glass admins retain password + AAL2 access.
              Mutations require fresh AAL2 verification (&lt;= 5 min).
            </p>
          </div>
          <Badge
            variant="secondary"
            className={cn(
              "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
              state?.sessionIsFresh
                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                : "border-status-break-border bg-status-break-bg text-status-break-fg"
            )}
          >
            {state?.sessionIsFresh
              ? "Fresh AAL2 Session"
              : "Re-auth Required for Changes"}
          </Badge>
        </div>
      )}

      {!isLiveMode && (
        <div className="rounded-xl border border-border bg-surface-subtle/60 p-4 text-xs leading-relaxed text-muted-foreground">
          Connect to a live signed-in workspace session to inspect and configure
          organization Identity Providers and SCIM 2.0 Directory Sync tokens.
        </div>
      )}

      {/* Identity Providers Card */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="flex flex-col gap-3 border-b border-border sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold text-foreground">
                Identity Providers (OIDC &amp; SAML 2.0)
              </h2>
            </CardTitle>
            <CardDescription className="text-sm text-muted-foreground">
              Bind enterprise sign-in strictly to DNS-verified corporate
              domains. OIDC client secrets are encrypted at rest with
              AES-256-GCM.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={loading || !isLiveMode}
              onClick={() => void loadState()}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
            {canManage && isLiveMode && (
              <Button
                type="button"
                onClick={() => setAddIdpOpen(true)}
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
              >
                <Plus className="size-4" aria-hidden="true" />
                <span>Add Identity Provider</span>
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {!state || state.providers.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {loading
                ? "Loading configured identity providers..."
                : "No identity providers configured yet."}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-surface-subtle hover:bg-surface-subtle">
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Provider
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Protocol &amp; Domain
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Status
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    SSO Policy
                  </TableHead>
                  <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.providers.map((idp) => (
                  <TableRow key={idp.idpId} className="min-h-[52px]">
                    <TableCell className="py-3">
                      <div className="space-y-0.5">
                        <p className="text-sm font-semibold text-foreground">
                          {idp.displayName}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {idp.protocol === "OIDC"
                            ? idp.oidcIssuerUrl ?? "—"
                            : idp.samlEntityId ?? "—"}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className="rounded-md border-border-strong font-mono text-[11px] font-semibold text-foreground"
                        >
                          {idp.protocol === "OIDC" ? "OIDC" : "SAML 2.0"}
                        </Badge>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold",
                            idp.domainIsVerified
                              ? "bg-brand-teal-subtle text-accent-foreground"
                              : "bg-status-break-bg text-status-break-fg"
                          )}
                        >
                          {idp.domainHostname}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell className="py-3">
                      <Badge
                        variant="secondary"
                        className={cn(
                          "gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                          idp.status === "ACTIVE"
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : idp.status === "DRAFT"
                              ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                              : "border-border bg-muted text-muted-foreground"
                        )}
                      >
                        {idp.status === "ACTIVE" ? (
                          <CheckCircle2 className="size-3" aria-hidden="true" />
                        ) : (
                          <AlertTriangle
                            className="size-3"
                            aria-hidden="true"
                          />
                        )}
                        <span>{idp.status}</span>
                      </Badge>
                    </TableCell>
                    <TableCell className="py-3 text-xs text-muted-foreground">
                      {idp.enforceSsoOnly
                        ? "SSO Enforced (Owner Break-Glass)"
                        : "Optional SSO + Password"}
                    </TableCell>
                    <TableCell className="py-3">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {idp.protocol === "SAML_2_0" && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void handleOpenMetadataDialog(idp)}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            <FileCode2
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>SAML SP Metadata</span>
                          </Button>
                        )}
                        {canManage && idp.status !== "ACTIVE" && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              setConfirmIdpChecked(false);
                              setConfirmIdpAction({ kind: "ACTIVATE", idp });
                            }}
                            className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            Activate
                          </Button>
                        )}
                        {canManage && idp.status === "ACTIVE" && (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => {
                                setConfirmIdpChecked(false);
                                setConfirmIdpAction({
                                  kind: idp.enforceSsoOnly
                                    ? "RELAX_SSO"
                                    : "ENFORCE_SSO",
                                  idp,
                                });
                              }}
                              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              {idp.enforceSsoOnly
                                ? "Allow Password"
                                : "Enforce SSO"}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => {
                                setConfirmIdpChecked(false);
                                setConfirmIdpAction({ kind: "DISABLE", idp });
                              }}
                              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-muted-foreground"
                            >
                              Disable
                            </Button>
                          </>
                        )}
                        {canManage && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              setConfirmIdpChecked(false);
                              setConfirmIdpAction({ kind: "DELETE", idp });
                            }}
                            aria-label={`Delete ${idp.displayName}`}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>Delete</span>
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* SCIM 2.0 Directory Sync Card */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="flex flex-col gap-3 border-b border-border sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold text-foreground">
                SCIM 2.0 Directory Sync
              </h2>
            </CardTitle>
            <CardDescription className="text-sm text-muted-foreground">
              Automate user provisioning (strictly EMPLOYEE base access) and
              atomic session-revoking deprovisioning from your identity
              provider.
            </CardDescription>
          </div>
          {canManage && isLiveMode && (
            <Button
              type="button"
              onClick={() => {
                setRevealedRawToken(null);
                setCreateTokenOpen(true);
              }}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
            >
              <KeyRound className="size-4" aria-hidden="true" />
              <span>Generate SCIM Token</span>
            </Button>
          )}
        </CardHeader>

        <CardContent className="space-y-5 pt-4">
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/60 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-semibold text-foreground">
                Tenant SCIM 2.0 Base URL
              </p>
              <code className="block break-all font-mono text-xs text-brand-teal">
                {state?.scimBaseUrl ?? "/api/scim/v2"}
              </code>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                void handleCopyText(
                  state?.scimBaseUrl ?? "/api/scim/v2",
                  "SCIM 2.0 Base URL"
                )
              }
              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <Copy className="size-3.5" aria-hidden="true" />
              <span>Copy Base URL</span>
            </Button>
          </div>

          {!state || state.scimTokens.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {loading
                ? "Loading SCIM bearer tokens..."
                : "No SCIM bearer tokens generated yet."}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-surface-subtle hover:bg-surface-subtle">
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Token Name
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Prefix
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Status
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Last Used
                  </TableHead>
                  <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.scimTokens.map((tok) => (
                  <TableRow key={tok.scmId} className="min-h-[52px]">
                    <TableCell className="py-3 text-sm font-semibold text-foreground">
                      {tok.name}
                    </TableCell>
                    <TableCell className="py-3 font-mono text-xs text-muted-foreground">
                      {tok.tokenPrefix}••••
                    </TableCell>
                    <TableCell className="py-3">
                      <Badge
                        variant="secondary"
                        className={cn(
                          "gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                          tok.status === "ACTIVE"
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : "border-border bg-muted text-muted-foreground"
                        )}
                      >
                        {tok.status === "ACTIVE" ? (
                          <CheckCircle2 className="size-3" aria-hidden="true" />
                        ) : (
                          <Ban className="size-3" aria-hidden="true" />
                        )}
                        <span>{tok.status}</span>
                      </Badge>
                    </TableCell>
                    <TableCell className="py-3 font-mono text-xs text-muted-foreground tabular-nums">
                      {tok.lastUsedAt ? tok.lastUsedAt.slice(0, 10) : "Never"}
                    </TableCell>
                    <TableCell className="py-3 text-right">
                      {canManage && tok.status === "ACTIVE" ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setRevokeChecked(false);
                            setRevokeTarget(tok);
                          }}
                          className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                        >
                          Revoke Token
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Dialog: Add Identity Provider */}
      <Dialog open={addIdpOpen} onOpenChange={setAddIdpOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Identity Provider</DialogTitle>
            <DialogDescription>
              Configure an OpenID Connect (PKCE S256) or SAML 2.0 provider bound
              to an organization domain.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateIdp} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="sso-idp-protocol"
                className="block text-xs font-semibold text-foreground"
              >
                Protocol
              </label>
              <Select
                items={protocolItems}
                value={idpProtocol}
                onValueChange={(value) => {
                  if (value === "OIDC" || value === "SAML_2_0") {
                    setIdpProtocol(value);
                  }
                }}
              >
                <SelectTrigger
                  id="sso-idp-protocol"
                  className="min-h-11 w-full rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(protocolItems).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="sso-idp-domain"
                className="block text-xs font-semibold text-foreground"
              >
                Bound corporate domain
              </label>
              <Select
                items={domainItems}
                value={idpDmnId}
                onValueChange={(value) => {
                  if (value) setIdpDmnId(value);
                }}
              >
                <SelectTrigger
                  id="sso-idp-domain"
                  className="min-h-11 w-full rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                >
                  <SelectValue placeholder="Select domain" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(domainItems).map(([id, label]) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="sso-idp-name"
                className="block text-xs font-semibold text-foreground"
              >
                Display name
              </label>
              <input
                id="sso-idp-name"
                type="text"
                required
                value={idpDisplayName}
                onChange={(e) => setIdpDisplayName(e.target.value)}
                placeholder="e.g., Entra ID Corporate SSO"
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="sso-idp-status"
                className="block text-xs font-semibold text-foreground"
              >
                Initial status
              </label>
              <Select
                items={statusItems}
                value={idpStatus}
                onValueChange={(value) => {
                  if (value === "DRAFT" || value === "ACTIVE") {
                    setIdpStatus(value);
                  }
                }}
              >
                <SelectTrigger
                  id="sso-idp-status"
                  className="min-h-11 w-full rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(statusItems).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {idpProtocol === "OIDC" ? (
              <div className="space-y-3 rounded-lg border border-border bg-surface-subtle/50 p-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="sso-oidc-issuer"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Issuer URL (HTTPS)
                  </label>
                  <input
                    id="sso-oidc-issuer"
                    type="url"
                    required
                    value={oidcIssuerUrl}
                    onChange={(e) => setOidcIssuerUrl(e.target.value)}
                    placeholder="https://idp.company.example"
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="sso-oidc-client-id"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Client ID
                  </label>
                  <input
                    id="sso-oidc-client-id"
                    type="text"
                    required
                    value={oidcClientId}
                    onChange={(e) => setOidcClientId(e.target.value)}
                    placeholder="loombrace-oidc-client"
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="sso-oidc-client-secret"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Client Secret (encrypted at rest, optional for PKCE)
                  </label>
                  <input
                    id="sso-oidc-client-secret"
                    type="password"
                    value={oidcClientSecret}
                    onChange={(e) => setOidcClientSecret(e.target.value)}
                    autoComplete="new-password"
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="sso-oidc-auth-endpoint"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Authorization endpoint (optional HTTPS override)
                  </label>
                  <input
                    id="sso-oidc-auth-endpoint"
                    type="url"
                    value={oidcAuthUrl}
                    onChange={(e) => setOidcAuthUrl(e.target.value)}
                    placeholder="https://idp.company.example/authorize"
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="sso-oidc-token-endpoint"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Token endpoint (optional HTTPS override)
                  </label>
                  <input
                    id="sso-oidc-token-endpoint"
                    type="url"
                    value={oidcTokenUrl}
                    onChange={(e) => setOidcTokenUrl(e.target.value)}
                    placeholder="https://idp.company.example/token"
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="sso-oidc-jwks-uri"
                    className="block text-xs font-semibold text-foreground"
                  >
                    JWKS URI (optional HTTPS override)
                  </label>
                  <input
                    id="sso-oidc-jwks-uri"
                    type="url"
                    value={oidcJwksUrl}
                    onChange={(e) => setOidcJwksUrl(e.target.value)}
                    placeholder="https://idp.company.example/jwks.json"
                    className={INPUT_CLASS}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-border bg-surface-subtle/50 p-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="sso-saml-entity-id"
                    className="block text-xs font-semibold text-foreground"
                  >
                    IdP Entity ID
                  </label>
                  <input
                    id="sso-saml-entity-id"
                    type="text"
                    required
                    value={samlEntityId}
                    onChange={(e) => setSamlEntityId(e.target.value)}
                    placeholder="https://idp.company.example/saml/metadata"
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="sso-saml-sso-url"
                    className="block text-xs font-semibold text-foreground"
                  >
                    IdP SSO URL (HTTPS)
                  </label>
                  <input
                    id="sso-saml-sso-url"
                    type="url"
                    required
                    value={samlSsoUrl}
                    onChange={(e) => setSamlSsoUrl(e.target.value)}
                    placeholder="https://idp.company.example/saml/sso"
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="sso-saml-cert"
                    className="block text-xs font-semibold text-foreground"
                  >
                    IdP Public X.509 Certificate PEM
                  </label>
                  <textarea
                    id="sso-saml-cert"
                    required
                    value={samlCertPem}
                    onChange={(e) => setSamlCertPem(e.target.value)}
                    placeholder="-----BEGIN CERTIFICATE-----"
                    className={TEXTAREA_CLASS}
                  />
                </div>
              </div>
            )}

            <label
              htmlFor="sso-idp-jit"
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground"
            >
              <Checkbox
                id="sso-idp-jit"
                checked={idpJit}
                onCheckedChange={(checked) => setIdpJit(Boolean(checked))}
              />
              <span>
                Allow just-in-time provisioning (EMPLOYEE base role only)
              </span>
            </label>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddIdpOpen(false)}
                className="min-h-11 min-w-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={idpSubmitting || !idpDmnId}
                className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-semibold"
              >
                {idpSubmitting ? "Saving..." : "Save Identity Provider"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: SAML SP Metadata Preview */}
      <Dialog
        open={Boolean(metadataDialogIdp)}
        onOpenChange={(open) => {
          if (!open) setMetadataDialogIdp(null);
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>SAML SP Metadata XML</DialogTitle>
            <DialogDescription>
              {metadataDialogIdp?.displayName} — configure your identity
              provider with the ACS URL and Entity ID below.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <label
              htmlFor="saml-metadata-xml-preview"
              className="block text-xs font-semibold text-foreground"
            >
              Service Provider Metadata XML
            </label>
            <textarea
              id="saml-metadata-xml-preview"
              readOnly
              value={metadataLoading ? "Loading XML metadata..." : metadataXml}
              className={cn(TEXTAREA_CLASS, "min-h-48")}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                void handleCopyText(metadataXml, "SAML SP Metadata XML")
              }
              className="min-h-11 min-w-11 gap-1.5 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
            >
              <Copy className="size-3.5" aria-hidden="true" />
              <span>Copy Metadata XML</span>
            </Button>
            <Button
              type="button"
              onClick={() => setMetadataDialogIdp(null)}
              className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-semibold"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Confirm IdP Lifecycle / Enforce SSO / Delete (checked={false}) */}
      <Dialog
        open={Boolean(confirmIdpAction)}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmIdpAction(null);
            setConfirmIdpChecked(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {confirmIdpAction?.kind === "DELETE"
                ? "Delete Identity Provider"
                : confirmIdpAction?.kind === "ENFORCE_SSO"
                  ? "Enforce SSO-Only Sign-In"
                  : confirmIdpAction?.kind === "RELAX_SSO"
                    ? "Allow Password Sign-In"
                    : confirmIdpAction?.kind === "ACTIVATE"
                      ? "Activate Identity Provider"
                      : "Disable Identity Provider"}
            </DialogTitle>
            <DialogDescription>
              {confirmIdpAction?.idp.displayName} (
              {confirmIdpAction?.idp.domainHostname}).{" "}
              {confirmIdpAction?.kind === "ENFORCE_SSO"
                ? "Active ORG_OWNER and break-glass accounts remain exempt from SSO-only enforcement."
                : "This action is recorded in the append-only audit log."}
            </DialogDescription>
          </DialogHeader>

          <label
            htmlFor="confirm-idp-action-checkbox"
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-surface-subtle/60 px-3.5 py-2 text-xs font-medium text-foreground"
          >
            <Checkbox
              id="confirm-idp-action-checkbox"
              checked={confirmIdpChecked}
              onCheckedChange={(checked) =>
                setConfirmIdpChecked(Boolean(checked))
              }
            />
            <span>I understand and confirm this identity provider change.</span>
          </label>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setConfirmIdpAction(null);
                setConfirmIdpChecked(false);
              }}
              className="min-h-11 min-w-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant={
                confirmIdpAction?.kind === "DELETE" ? "destructive" : "default"
              }
              disabled={!confirmIdpChecked || confirmIdpPending}
              onClick={() => void handleConfirmIdpMutation()}
              className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-semibold"
            >
              {confirmIdpPending ? "Applying..." : "Confirm Change"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Generate SCIM Bearer Token (RAM-only copy-once reveal) */}
      <Dialog
        open={createTokenOpen}
        onOpenChange={(open) => {
          setCreateTokenOpen(open);
          if (!open) {
            setRevealedRawToken(null);
            setTokenName("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Generate SCIM 2.0 Bearer Token</DialogTitle>
            <DialogDescription>
              The bearer secret is shown once in memory and stored only as a
              SHA-256 digest on the server.
            </DialogDescription>
          </DialogHeader>

          {revealedRawToken ? (
            <div className="space-y-4">
              <div className="space-y-2 rounded-lg border border-status-working-border bg-status-working-bg p-3.5 text-xs text-status-working-fg">
                <p className="font-semibold">
                  Copy this token now — it will be wiped from memory on close.
                </p>
                <label
                  htmlFor="scim-revealed-token"
                  className="block text-[11px] font-semibold"
                >
                  Single-reveal bearer token
                </label>
                <input
                  id="scim-revealed-token"
                  type="text"
                  readOnly
                  value={revealedRawToken}
                  className="w-full min-h-11 rounded-lg border border-status-working-border bg-card px-3 font-mono text-xs text-foreground"
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    void handleCopyText(revealedRawToken, "SCIM bearer token")
                  }
                  className="min-h-11 min-w-11 gap-1.5 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                >
                  <Copy className="size-3.5" aria-hidden="true" />
                  <span>Copy Token</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setRevealedRawToken(null);
                    setCreateTokenOpen(false);
                  }}
                  className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-semibold"
                >
                  Done
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={handleGenerateToken} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="scim-token-name"
                  className="block text-xs font-semibold text-foreground"
                >
                  Token label
                </label>
                <input
                  id="scim-token-name"
                  type="text"
                  required
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder="e.g., Okta Production Sync"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="scim-token-expiry-days"
                  className="block text-xs font-semibold text-foreground"
                >
                  Expiry (days, 1–730)
                </label>
                <input
                  id="scim-token-expiry-days"
                  type="number"
                  min={1}
                  max={730}
                  value={tokenExpiryDays}
                  onChange={(e) => setTokenExpiryDays(e.target.value)}
                  className={cn(INPUT_CLASS, "font-mono tabular-nums")}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateTokenOpen(false)}
                  className="min-h-11 min-w-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={tokenSubmitting}
                  className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-semibold"
                >
                  {tokenSubmitting ? "Generating..." : "Create Token"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog: Revoke SCIM Bearer Token (checked={false}) */}
      <Dialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRevokeTarget(null);
            setRevokeChecked(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Revoke SCIM Bearer Token</DialogTitle>
            <DialogDescription>
              Immediately invalidates &ldquo;{revokeTarget?.name}&rdquo; (
              <span className="font-mono">{revokeTarget?.tokenPrefix}••••</span>
              ). Any directory sync jobs using this token will receive HTTP 401.
            </DialogDescription>
          </DialogHeader>

          <label
            htmlFor="confirm-revoke-scim-checkbox"
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-surface-subtle/60 px-3.5 py-2 text-xs font-medium text-foreground"
          >
            <Checkbox
              id="confirm-revoke-scim-checkbox"
              checked={revokeChecked}
              onCheckedChange={(checked) => setRevokeChecked(Boolean(checked))}
            />
            <span>I confirm revoking this SCIM bearer token immediately.</span>
          </label>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setRevokeTarget(null);
                setRevokeChecked(false);
              }}
              className="min-h-11 min-w-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!revokeChecked || revokePending}
              onClick={() => void handleRevokeToken()}
              className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-semibold"
            >
              {revokePending ? "Revoking..." : "Confirm Revoke"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
