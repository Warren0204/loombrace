import { cn } from "@/lib/utils";

export type LoombraceLogoSize = "sm" | "md" | "lg";

export interface LoombraceLogoProps {
  size?: LoombraceLogoSize;
  showWordmark?: boolean;
  subtitle?: string;
  className?: string;
}

const MARK_SIZE_CLASSES: Record<LoombraceLogoSize, string> = {
  sm: "size-7",
  md: "size-8",
  lg: "size-10",
};

const WORDMARK_SIZE_CLASSES: Record<LoombraceLogoSize, string> = {
  sm: "text-base",
  md: "text-lg",
  lg: "text-xl",
};

/**
 * Minimal geometric woven L+B emblem for Loombrace.
 * The upright/base Deep Petroleum-Teal frame forms the "L" warp rail,
 * interlocked with dual Oceanic Teal structural brackets forming the "B" weft brace.
 */
export function LoombraceLogo({
  size = "md",
  showWordmark = true,
  subtitle,
  className,
}: LoombraceLogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn("shrink-0", MARK_SIZE_CLASSES[size])}
        aria-hidden={showWordmark ? true : undefined}
        role={showWordmark ? undefined : "img"}
        aria-label={showWordmark ? undefined : "Loombrace"}
        focusable="false"
      >
        {/* Framing badge container */}
        <rect
          x="1"
          y="1"
          width="30"
          height="30"
          rx="8"
          className="fill-primary-subtle stroke-border"
          strokeWidth="1.25"
        />

        {/* Woven "B" upper and lower structural brace bowls (Engineering Teal) */}
        <path
          d="M12.5 8.5H18.5C21.123 8.5 23.25 10.179 23.25 12.25C23.25 14.321 21.123 16 18.5 16H12.5"
          className="stroke-brand-teal"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M12.5 16H19.5C22.261 16 24.5 17.791 24.5 20C24.5 22.209 22.261 24 19.5 24H12.5"
          className="stroke-brand-teal"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Woven "L" warp spine & foot rail crossing over the B junction (Deep Petroleum-Teal) */}
        <path
          d="M9.5 7.5V23.5H20.5"
          className="stroke-primary"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Interlock weave node marking the central brace */}
        <circle cx="15.5" cy="16" r="1.75" className="fill-primary" />
      </svg>

      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span
            className={cn(
              "font-heading font-semibold tracking-tight text-foreground",
              WORDMARK_SIZE_CLASSES[size]
            )}
          >
            Loombrace
          </span>
          {subtitle && (
            <span className="mt-0.5 text-[11px] font-medium tracking-wide text-muted-foreground">
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
