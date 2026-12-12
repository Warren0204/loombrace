import fs from "node:fs";
import path from "node:path";

function emit(decision, reason) {
  const payload = reason ? { decision, reason } : { decision };
  process.stdout.write(`${JSON.stringify(payload)}\n`);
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

function normalizeRelativePath(rawPath, input) {
  if (!rawPath) return "";
  const rawPosix = String(rawPath).replace(/\\/g, "/");
  const candidateRoots = [
    input?.cwd,
    Array.isArray(input?.workspacePaths) ? input.workspacePaths[0] : null,
    path.resolve(import.meta.dirname, "../.."),
  ].filter((v) => typeof v === "string" && v.length > 0);

  for (const root of candidateRoots) {
    const rootPosix = root.replace(/\\/g, "/").replace(/\/+$/, "");
    if (
      process.platform === "win32"
        ? rawPosix.toLowerCase().startsWith(`${rootPosix.toLowerCase()}/`)
        : rawPosix.startsWith(`${rootPosix}/`)
    ) {
      return rawPosix.slice(rootPosix.length + 1).replace(/^\.\//, "");
    }
  }

  return rawPosix.replace(/^\.\//, "").replace(/^\/+/, "");
}

function collectWrittenText(args) {
  const parts = [];
  for (const key of [
    "Content",
    "CodeContent",
    "Replacement",
    "ReplacementContent",
    "content",
    "replacement",
    "replacementContent",
  ]) {
    if (typeof args[key] === "string") {
      parts.push(args[key]);
    }
  }

  if (Array.isArray(args.Edits)) {
    for (const edit of args.Edits) {
      if (typeof edit?.Replacement === "string") parts.push(edit.Replacement);
      if (typeof edit?.replacement === "string") parts.push(edit.replacement);
    }
  }

  if (Array.isArray(args.ReplacementChunks)) {
    for (const chunk of args.ReplacementChunks) {
      if (typeof chunk?.ReplacementContent === "string") {
        parts.push(chunk.ReplacementContent);
      }
      if (typeof chunk?.replacementContent === "string") {
        parts.push(chunk.replacementContent);
      }
    }
  }

  return parts.join("\n");
}

function stripJsComments(source) {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1] ?? "";

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      } else if (ch === "\n") {
        out += "\n";
      }
      continue;
    }

    if (inSingle || inDouble || inTemplate) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 1;
        continue;
      }
      if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inTemplate && ch === "`") inTemplate = false;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inTemplate = true;

    out += ch;
  }

  return out;
}

// Assemble webhook host patterns dynamically so Gitleaks never flags this guard script.
const REALISTIC_WEBHOOK_PATTERNS = [
  new RegExp(
    [
      "https?://",
      "hooks",
      "\\.",
      "sl",
      "ack",
      "\\.",
      "com/",
      "(?:services|workflows)/",
      "[A-Za-z0-9/_-]+",
    ].join(""),
    "i"
  ),
  new RegExp(
    [
      "https?://[A-Za-z0-9.-]+\\.",
      "web",
      "hook",
      "\\.",
      "off",
      "ice",
      "\\.",
      "com/",
      "webhookb2/",
    ].join(""),
    "i"
  ),
  new RegExp(
    [
      "https?://[A-Za-z0-9.-]+\\.",
      "out",
      "look",
      "\\.",
      "off",
      "ice",
      "\\.",
      "com/",
      "webhook/",
    ].join(""),
    "i"
  ),
  new RegExp(
    [
      "https?://[A-Za-z0-9.-]+\\.",
      "log",
      "ic",
      "\\.",
      "az",
      "ure",
      "\\.",
      "com/",
      "workflows/",
    ].join(""),
    "i"
  ),
  new RegExp(
    [
      "https?://[A-Za-z0-9.-]+\\.",
      "api",
      "\\.",
      "power",
      "platform",
      "\\.",
      "com/",
    ].join(""),
    "i"
  ),
];

const SENSITIVE_CONFIG_FILES = new Set([
  "package.json",
  "pnpm-lock.yaml",
  ".gitleaks.toml",
  ".github/workflows/ci.yml",
]);

const input = readStdinJson();
const argsObj = input?.toolCall?.args ?? input?.tool_input ?? {};
const rawPath =
  argsObj.Path ??
  argsObj.TargetFile ??
  argsObj.path ??
  argsObj.file_path ??
  argsObj.target_file ??
  "";

const relPath = normalizeRelativePath(rawPath, input);
const relLower = relPath.toLowerCase();
const baseName = relPath ? path.posix.basename(relLower) : "";

if (
  baseName === ".env" ||
  (baseName.startsWith(".env.") && baseName !== ".env.example")
) {
  emit(
    "deny",
    `Writing to "${relPath}" is forbidden; only .env.example may be edited.`
  );
}

const writtenText = collectWrittenText(argsObj);

for (const pattern of REALISTIC_WEBHOOK_PATTERNS) {
  if (pattern.test(writtenText)) {
    emit(
      "deny",
      "Realistic Slack, Teams, or Azure webhook URLs are forbidden; use low-entropy .example placeholders."
    );
  }
}

if (relLower.startsWith("src/")) {
  const codeOnly = stripJsComments(writtenText);

  if (/(?:<[^>]*?\s|(?:^|\s))asChild(?=\s*(?:=|\/?>|\r?\n|$))/m.test(codeOnly)) {
    emit(
      "deny",
      "Radix asChild is forbidden in src/; use @base-ui/react render props or native elements."
    );
  }

  if (/\b(?:localStorage|sessionStorage)\s*(?:\.|\[)/.test(codeOnly)) {
    emit(
      "deny",
      "localStorage and sessionStorage are forbidden in src/; keep Phase A state in React memory only."
    );
  }
}

if (SENSITIVE_CONFIG_FILES.has(relLower)) {
  emit(
    "force_ask",
    `Modifying sensitive repository configuration "${relPath}" requires explicit confirmation.`
  );
}

emit("allow");
