import { readFileSync, existsSync } from 'node:fs';

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

function normalizePath(rawPath, payload) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  let normalized = rawPath.replace(/\\/g, '/');

  const roots = [
    ...(Array.isArray(payload.workspacePaths) ? payload.workspacePaths : []),
    ...(typeof payload.cwd === 'string' ? [payload.cwd] : []),
  ]
    .filter(Boolean)
    .map((r) => r.replace(/\\/g, '/').replace(/\/+$/, ''));

  for (const root of roots) {
    if (normalized.toLowerCase().startsWith(root.toLowerCase() + '/')) {
      normalized = normalized.slice(root.length + 1);
      break;
    }
  }

  return normalized.replace(/^\.\/+/, '');
}

function extractAddedText(toolName, args) {
  if (toolName === 'write_file') {
    return String(args.Content ?? args.content ?? '');
  }
  if (toolName === 'edit_file') {
    const parts = [];
    if (typeof args.Replacement === 'string') parts.push(args.Replacement);
    if (typeof args.replacement === 'string') parts.push(args.replacement);
    const edits = Array.isArray(args.Edits)
      ? args.Edits
      : Array.isArray(args.edits)
        ? args.edits
        : [];
    for (const edit of edits) {
      if (edit && typeof edit.Replacement === 'string') parts.push(edit.Replacement);
      else if (edit && typeof edit.replacement === 'string') parts.push(edit.replacement);
    }
    return parts.join('\n');
  }
  return '';
}

function computeResultingText(toolName, rawPath, args, addedText) {
  if (toolName === 'write_file') return addedText;
  if (toolName === 'edit_file' && rawPath && existsSync(rawPath)) {
    try {
      let content = readFileSync(rawPath, 'utf8');
      const edits = Array.isArray(args.Edits)
        ? args.Edits
        : Array.isArray(args.edits)
          ? args.edits
          : [{ Target: args.Target ?? args.target, Replacement: args.Replacement ?? args.replacement }];
      for (const edit of edits) {
        const target = edit?.Target ?? edit?.target;
        const replacement = edit?.Replacement ?? edit?.replacement;
        if (typeof target === 'string' && typeof replacement === 'string' && target.length > 0) {
          content = content.split(target).join(replacement);
        }
      }
      return content;
    } catch {
      return addedText;
    }
  }
  return addedText;
}

function hasXmlTagRegex(source) {
  const xmlRegexLiteral =
    /(?<![\w$])\/(?![/*])(?:\\.|[^/\\\r\n])*<(?:\\?\/|\?|!|\[\^?>\]|[a-zA-Z][a-zA-Z0-9:_-]*)(?:\\.|[^/\\\r\n])*\/[gimsuvy]*/;
  const xmlRegExpCtor =
    /\bnew\s+RegExp\s*\(\s*(['"`])(?:\\.|(?!\1).)*<(?:\\{1,2}\/|\[\^?>\]|[a-zA-Z][a-zA-Z0-9:_-]*)(?:\\.|(?!\1).)*\1/;
  return xmlRegexLiteral.test(source) || xmlRegExpCtor.test(source);
}

function hasApiKeyInDoGet(source) {
  const fnRe = /\bfunction\s+doGet\s*\([^)]*\)\s*\{/g;
  let match;
  while ((match = fnRe.exec(source)) !== null) {
    let idx = match.index + match[0].length;
    let depth = 1;
    while (idx < source.length && depth > 0) {
      const ch = source[idx];
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      idx += 1;
    }
    const body = source.slice(match.index, idx);
    if (/\bapi_key\b/i.test(body)) {
      return true;
    }
  }
  return false;
}

function deny(reason) {
  process.stdout.write(JSON.stringify({ decision: 'deny', reason }) + '\n');
  process.exit(0);
}

function allow() {
  process.stdout.write(JSON.stringify({ decision: 'allow' }) + '\n');
  process.exit(0);
}

async function main() {
  const raw = await readStdin();
  if (!raw) {
    process.stdout.write('{}\n');
    process.exit(0);
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.stdout.write('{}\n');
    process.exit(0);
  }

  const eventName = payload.hookEventName ?? '';
  const toolName = payload.toolCall?.name ?? '';

  if (eventName === 'PostToolUse' || toolName === 'run_command') {
    process.stdout.write('{}\n');
    process.exit(0);
  }

  if (toolName !== 'write_file' && toolName !== 'edit_file') {
    allow();
  }

  const args = payload.toolCall?.args ?? {};
  const rawPath = String(args.Path ?? args.path ?? '');
  const relPath = normalizePath(rawPath, payload);
  const addedText = extractAddedText(toolName, args);

  // 1. Block setInterval( in packages/, src/, or public/
  if (/(^|\/)(packages|src|public)\//i.test(relPath) && /\bsetInterval\s*\(/.test(addedText)) {
    deny(
      `Invariant violation in ${relPath}: setInterval( is forbidden in packages/, src/, or public/. Use the hardware audio clock (AudioContext.currentTime / AudioWorklet / cpal).`
    );
  }

  // 2. Block seenXmlIds in VerovioRenderer.tsx
  if (/(^|\/)VerovioRenderer\.tsx$/i.test(relPath) && /\bseenXmlIds\b/.test(addedText)) {
    deny(
      `Invariant violation in ${relPath}: seenXmlIds is forbidden in VerovioRenderer.tsx.`
    );
  }

  // 3. Block regex over XML tags in packages/score-compiler/
  if (/(^|\/)packages\/score-compiler\//i.test(relPath) && hasXmlTagRegex(addedText)) {
    deny(
      `Invariant violation in ${relPath}: regex over XML tags is forbidden in packages/score-compiler/. Use @xmldom/xmldom DOM parsing.`
    );
  }

  // 4. Block api_key inside doGet of Code.gs
  if (/(^|\/)Code\.gs$/i.test(relPath)) {
    const resultingText = computeResultingText(toolName, rawPath, args, addedText);
    if (hasApiKeyInDoGet(resultingText)) {
      deny(
        `Invariant violation in ${relPath}: api_key is forbidden inside doGet in Code.gs.`
      );
    }
  }

  allow();
}

main().catch(() => {
  process.stdout.write('{}\n');
  process.exit(0);
});
