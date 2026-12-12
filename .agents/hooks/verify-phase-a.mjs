import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function emit(result) {
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(0);
}

function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function resolveWorkspaceRoot(input) {
  const candidates = [
    input?.cwd,
    Array.isArray(input?.workspacePaths) ? input.workspacePaths[0] : null,
    path.resolve(import.meta.dirname, "../.."),
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return process.cwd();
}

function runPnpm(args, cwd) {
  if (process.platform === "win32") {
    return spawnSync("cmd.exe", ["/d", "/c", "pnpm", ...args], {
      cwd,
      encoding: "utf8",
      shell: false,
      windowsHide: true,
    });
  }

  return spawnSync("pnpm", args, {
    cwd,
    encoding: "utf8",
    shell: false,
  });
}

const input = readStdinJson();

if (
  input?.continuationActive === true ||
  input?.stop_hook_active === true ||
  input?.terminationReason === "USER_CANCELED" ||
  input?.terminationReason === "ERROR"
) {
  emit({ decision: "stop" });
}

const workspaceRoot = resolveWorkspaceRoot(input);

const gitStatus = spawnSync("git", ["status", "--porcelain", "--", "src"], {
  cwd: workspaceRoot,
  encoding: "utf8",
  shell: false,
  windowsHide: true,
});

if (gitStatus.error || gitStatus.status !== 0 || !gitStatus.stdout.trim()) {
  emit({ decision: "stop" });
}

const checks = [
  ["exec", "next", "typegen"],
  ["typecheck"],
  ["lint"],
];

for (const args of checks) {
  const res = runPnpm(args, workspaceRoot);
  if (res.error || res.status !== 0) {
    const rawOutput = [res.error?.message, res.stderr, res.stdout]
      .filter(Boolean)
      .join("\n")
      .trim();
    const summary =
      rawOutput.length > 1200 ? rawOutput.slice(-1200) : rawOutput || "Unknown error";

    emit({
      decision: "continue",
      reason: `Verification failed on "pnpm ${args.join(" ")}":\n${summary}`,
    });
  }
}

emit({ decision: "stop" });
