/**
 * Pure deterministic inline geometric SVG QR preview for TOTP enrollment.
 * Renders zero external network requests and avoids hydration mismatches.
 */

export interface TotpQrPreviewProps {
  readonly accountLabel: string;
}

const GRID_SIZE = 21;
const QUIET_ZONE = 2;
const MODULE_SIZE = 6;
const VIEWBOX_SIZE = (GRID_SIZE + QUIET_ZONE * 2) * MODULE_SIZE;

function isInsideFinder(row: number, col: number, originRow: number, originCol: number): boolean {
  const dr = row - originRow;
  const dc = col - originCol;
  if (dr < 0 || dr > 6 || dc < 0 || dc > 6) {
    return false;
  }
  const onOuterBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
  const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
  return onOuterBorder || inCenter;
}

function isFinderReserve(row: number, col: number): boolean {
  const topLeft = row <= 7 && col <= 7;
  const topRight = row <= 7 && col >= GRID_SIZE - 8;
  const bottomLeft = row >= GRID_SIZE - 8 && col <= 7;
  return topLeft || topRight || bottomLeft;
}

function buildPreviewModules(): readonly { readonly row: number; readonly col: number }[] {
  const cells: { row: number; col: number }[] = [];

  for (let row = 0; row < GRID_SIZE; row += 1) {
    for (let col = 0; col < GRID_SIZE; col += 1) {
      const inFinder =
        isInsideFinder(row, col, 0, 0) ||
        isInsideFinder(row, col, 0, GRID_SIZE - 7) ||
        isInsideFinder(row, col, GRID_SIZE - 7, 0);

      if (inFinder) {
        cells.push({ row, col });
        continue;
      }

      if (isFinderReserve(row, col)) {
        continue;
      }

      // Standard QR timing lines on row 6 / col 6
      if ((row === 6 && col % 2 === 0) || (col === 6 && row % 2 === 0)) {
        cells.push({ row, col });
        continue;
      }

      // Deterministic geometric preview pattern for interior modules
      const hash = (row * 31 + col * 17 + (row ^ col) * 7) % 11;
      if (hash === 0 || hash === 2 || hash === 4 || hash === 7 || hash === 9) {
        cells.push({ row, col });
      }
    }
  }

  return cells;
}

const PREVIEW_MODULES = buildPreviewModules();

export function TotpQrPreview({ accountLabel }: TotpQrPreviewProps) {
  return (
    <div className="inline-flex rounded-xl border border-border bg-white p-2.5 shadow-xs">
      <svg
        viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
        width={150}
        height={150}
        role="img"
        aria-label={`Authenticator setup QR preview for ${accountLabel}`}
        shapeRendering="crispEdges"
        className="size-36 shrink-0"
      >
        <rect
          x={0}
          y={0}
          width={VIEWBOX_SIZE}
          height={VIEWBOX_SIZE}
          fill="#ffffff"
        />
        {PREVIEW_MODULES.map(({ row, col }) => (
          <rect
            key={`${row}-${col}`}
            x={(col + QUIET_ZONE) * MODULE_SIZE}
            y={(row + QUIET_ZONE) * MODULE_SIZE}
            width={MODULE_SIZE}
            height={MODULE_SIZE}
            fill="#0f172a"
          />
        ))}
      </svg>
    </div>
  );
}
