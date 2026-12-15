"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

export interface SignOutButtonProps {
  readonly label?: string;
  readonly variant?: "ghost" | "outline" | "secondary" | "default";
  readonly className?: string;
  readonly onBeforeSignOut?: () => void;
  readonly onSignedOut?: () => void;
}

/**
 * Accessible Sign Out control backed by Better Auth `authClient.signOut()`.
 * Invalidates the server session, receives `Clear-Site-Data: "cookies"`,
 * clears transient client state via optional callbacks, and navigates cleanly
 * to `/login`.
 */
export function SignOutButton({
  label = "Sign Out",
  variant = "ghost",
  className,
  onBeforeSignOut,
  onSignedOut,
}: SignOutButtonProps) {
  const router = useRouter();
  const [isSigningOut, setIsSigningOut] = React.useState(false);

  const handleSignOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      onBeforeSignOut?.();
      await authClient.signOut();
      onSignedOut?.();
    } catch {
      // Fall through to /login even if no active server session existed
    } finally {
      setIsSigningOut(false);
      router.push("/login");
      router.refresh();
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      disabled={isSigningOut}
      aria-busy={isSigningOut}
      onClick={handleSignOut}
      className={cn(
        "min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg text-xs font-medium",
        className
      )}
    >
      <LogOut className="size-4 shrink-0" aria-hidden="true" />
      <span>{isSigningOut ? "Signing out..." : label}</span>
    </Button>
  );
}
