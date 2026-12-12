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

function splitShellSegments(command) {
  const segments = [];
  let current = "";
  let quote = null;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const next = command[i + 1] ?? "";

    if (quote) {
      if (ch === "\\" && quote === '"' && next) {
        current += ch + next;
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      segments.push(current.trim());
      current = "";
      i += 1;
      continue;
    }

    if (ch === ";" || ch === "|" || ch === "\r" || ch === "\n") {
      segments.push(current.trim());
      current = "";
      continue;
    }

    current += ch;
  }

  if (current.trim()) {
    segments.push(current.trim());
  }

  return segments.filter(Boolean);
}

function tokenizeArgs(segment) {
  const tokens = [];
  let current = "";
  let quote = null;
  let hasToken = false;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    const next = segment[i + 1] ?? "";

    if (quote) {
      if (ch === "\\" && quote === '"' && (next === '"' || next === "\\")) {
        current += next;
        i += 1;
        hasToken = true;
        continue;
      }
      if (ch === quote) {
        quote = null;
        hasToken = true;
        continue;
      }
      current += ch;
      hasToken = true;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }

  return tokens;
}

function parseGitInvocation(tokens) {
  if (tokens.length === 0) return null;
  const bin = path.posix.basename(tokens[0].replace(/\\/g, "/")).toLowerCase();
  if (bin !== "git" && bin !== "git.exe") return null;

  let idx = 1;
  while (idx < tokens.length) {
    const t = tokens[idx];
    if (t === "-C" || t === "-c" || t === "--git-dir" || t === "--work-tree") {
      idx += 2;
      continue;
    }
    if (t.startsWith("-")) {
      idx += 1;
      continue;
    }
    return {
      subcommand: t.toLowerCase(),
      args: tokens.slice(idx + 1),
    };
  }

  return null;
}

function extractCommitMessages(args) {
  const messages = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "-m" || arg === "--message") {
      if (i + 1 < args.length) {
        messages.push(args[i + 1]);
        i += 1;
      }
      continue;
    }
    if (arg.startsWith("--message=")) {
      messages.push(arg.slice("--message=".length));
      continue;
    }
    if (arg.startsWith("-m=")) {
      messages.push(arg.slice("-m=".length));
      continue;
    }
    if (/^-[a-zA-Z]*m$/.test(arg)) {
      if (i + 1 < args.length) {
        messages.push(args[i + 1]);
        i += 1;
      }
      continue;
    }
    if (arg.startsWith("-m") && arg.length > 2) {
      messages.push(arg.slice(2));
    }
  }
  return messages;
}

function isTitleCaseWord(word) {
  return /^(?:[A-Z][A-Za-z0-9]*(?:-[A-Z0-9][A-Za-z0-9]*)*|[0-9]+(?:[A-Z][A-Za-z0-9]*)?)$/.test(
    word
  );
}

function validateCommitSegment(segment, args) {
  if (/co-authored-by\s*:/i.test(segment)) {
    return "Commit messages must not contain Co-Authored-By trailers.";
  }

  const messages = extractCommitMessages(args);
  if (messages.length === 0) {
    return null;
  }

  for (const msg of messages) {
    if (/co-authored-by\s*:/i.test(msg)) {
      return "Commit messages must not contain Co-Authored-By trailers.";
    }
    if (/\b(?:sprint|phase|wave|slice)\d*\b/i.test(msg)) {
      return "Commit messages must not contain internal delivery jargon (sprint, phase, wave, slice).";
    }
  }

  const subject = messages[0].trim();
  if (!subject || /\r|\n/.test(subject)) {
    return "Commit subject must be a non-empty single-line 2-4 word Title Case phrase.";
  }

  if (/^[a-z][a-z0-9_-]*(?:\([^)]+\))?!?:\s*/i.test(subject)) {
    return "Conventional commit prefixes (e.g., feat:, fix:) are forbidden; use 2-4 words in Title Case.";
  }

  if (/[.,;:!?…]$/.test(subject)) {
    return "Commit message must not end with punctuation.";
  }

  const words = subject.split(/\s+/);
  if (words.length < 2 || words.length > 4) {
    return `Commit message must be 2-4 words (got ${words.length}: "${subject}").`;
  }

  for (const word of words) {
    if (!isTitleCaseWord(word)) {
      return `Commit message must be Title Case (invalid word "${word}" in "${subject}").`;
    }
  }

  return null;
}

function checkAddEnvViolation(args) {
  for (const rawArg of args) {
    if (!rawArg || rawArg.startsWith("-")) continue;
    const normalized = rawArg.replace(/\\/g, "/");
    const base = path.posix.basename(normalized).toLowerCase();
    if (
      base === ".env" ||
      (base.startsWith(".env.") && base !== ".env.example") ||
      base.startsWith(".env*")
    ) {
      return `Staging "${rawArg}" is forbidden; only .env.example may be staged or committed.`;
    }
  }
  return null;
}

function checkDestructiveGit(subcommand, args) {
  if (subcommand === "push") {
    for (const arg of args) {
      if (
        arg === "--force" ||
        arg === "-f" ||
        arg === "--force-with-lease" ||
        arg.startsWith("--force-with-lease=") ||
        arg === "--delete" ||
        arg.startsWith(":+")
      ) {
        return `Destructive git push flag ("${arg}") requires explicit confirmation.`;
      }
    }
  }

  if (subcommand === "reset" && args.includes("--hard")) {
    return "Destructive 'git reset --hard' requires explicit confirmation.";
  }

  if (subcommand === "clean") {
    for (const arg of args) {
      if (arg === "--force" || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(arg)) {
        return "Destructive 'git clean' force flag requires explicit confirmation.";
      }
    }
  }

  if (subcommand === "branch" && args.includes("-D")) {
    return "Force-deleting a branch ('git branch -D') requires explicit confirmation.";
  }

  if (subcommand === "rebase") {
    return "History-rewriting 'git rebase' requires explicit confirmation.";
  }

  if (subcommand === "commit" && args.includes("--amend")) {
    return "History-rewriting 'git commit --amend' requires explicit confirmation.";
  }

  if (subcommand === "restore") {
    return "Working-tree discard via 'git restore' requires explicit confirmation.";
  }

  if (subcommand === "checkout" && args.includes("--")) {
    return "Working-tree discard via 'git checkout --' requires explicit confirmation.";
  }

  if (subcommand === "filter-branch") {
    return "History-rewriting 'git filter-branch' requires explicit confirmation.";
  }

  return null;
}

function checkNpmOrYarnInstall(tokens) {
  if (tokens.length === 0) return null;
  const bin = path.posix.basename(tokens[0].replace(/\\/g, "/")).toLowerCase();
  const sub = (tokens[1] ?? "").toLowerCase();

  if (bin === "npm" || bin === "npm.cmd" || bin === "npm.exe") {
    if (
      ["i", "install", "ci", "add", "update", "uninstall", "remove"].includes(
        sub
      )
    ) {
      return `Package manager command 'npm ${sub}' requires explicit confirmation (project uses pnpm 12).`;
    }
  }

  if (bin === "yarn" || bin === "yarn.cmd" || bin === "yarn.exe") {
    if (
      !sub ||
      sub.startsWith("-") ||
      ["install", "add", "upgrade", "remove"].includes(sub)
    ) {
      return "Package manager command 'yarn' requires explicit confirmation (project uses pnpm 12).";
    }
  }

  return null;
}

const input = readStdinJson();
const argsObj = input?.toolCall?.args ?? input?.tool_input ?? {};
const commandLine = String(
  argsObj.CommandLine ?? argsObj.commandLine ?? argsObj.command ?? ""
);

if (!commandLine.trim()) {
  emit("allow");
}

const segments = splitShellSegments(commandLine);
let forceAskReason = null;

for (const segment of segments) {
  const tokens = tokenizeArgs(segment);
  if (tokens.length === 0) continue;

  const firstBin = path.posix
    .basename(tokens[0].replace(/\\/g, "/"))
    .toLowerCase();
  if (
    firstBin === "corepack" ||
    firstBin === "corepack.cmd" ||
    firstBin === "corepack.exe"
  ) {
    emit(
      "deny",
      "corepack was removed in Node.js 26; invoke pnpm directly (cmd.exe /d /c pnpm on Windows)."
    );
  }

  const gitCall = parseGitInvocation(tokens);
  if (gitCall) {
    if (gitCall.subcommand === "add" || gitCall.subcommand === "stage") {
      const envErr = checkAddEnvViolation(gitCall.args);
      if (envErr) emit("deny", envErr);
    }

    if (gitCall.subcommand === "commit") {
      const commitErr = validateCommitSegment(segment, gitCall.args);
      if (commitErr) emit("deny", commitErr);
    }

    const destructiveReason = checkDestructiveGit(
      gitCall.subcommand,
      gitCall.args
    );
    if (destructiveReason && !forceAskReason) {
      forceAskReason = destructiveReason;
    }
  }

  const pkgReason = checkNpmOrYarnInstall(tokens);
  if (pkgReason && !forceAskReason) {
    forceAskReason = pkgReason;
  }
}

if (forceAskReason) {
  emit("force_ask", forceAskReason);
}

emit("allow");
