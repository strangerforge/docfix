// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walkFiles(dir, exts) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      results.push(...walkFiles(full, exts));
    } else if (exts.has(path.extname(entry.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results;
}

describe('security & privacy invariants', () => {
  it('contains no unsafe DOM injection sinks in src/', () => {
    const files = walkFiles(path.join(ROOT, 'src'), new Set(['.ts', '.tsx']));
    const dangerous = [
      /\bdocument\.write\s*\(/,
      /\bdangerouslySetInnerHTML\b/,
      /\.(?:inner|outer)HTML\s*=/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/
    ];
    for (const file of files) {
      if (file.includes('__tests__')) continue;
      const content = fs.readFileSync(file, 'utf8');
      for (const pat of dangerous) {
        expect(pat.test(content), `Unsafe sink ${pat} found in ${path.relative(ROOT, file)}`).toBe(
          false
        );
      }
    }
  });

  it('contains no hardcoded provider API keys or personal paths in src/', () => {
    const files = walkFiles(path.join(ROOT, 'src'), new Set(['.ts', '.tsx', '.css']));
    const secretPatterns = [
      /\bAIza[0-9A-Za-z_-]{35}\b/,
      /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/,
      /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/,
      /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+/
    ];
    for (const file of files) {
      if (file.includes('__tests__')) continue;
      const content = fs.readFileSync(file, 'utf8');
      for (const pat of secretPatterns) {
        expect(pat.test(content), `Secret/PII pattern ${pat} in ${path.relative(ROOT, file)}`).toBe(
          false
        );
      }
    }
  });

  it('enforces CSP and hardened HTTP security headers in vercel.json', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
    const globalRule = cfg.headers.find((h) => h.source === '/(.*)');
    expect(globalRule).toBeDefined();
    const map = new Map((globalRule?.headers ?? []).map((h) => [h.key, h.value]));
    expect(map.get('X-Content-Type-Options')).toBe('nosniff');
    expect(map.get('X-Frame-Options')).toBe('DENY');
    expect(map.get('Referrer-Policy')).toBe('no-referrer');
    const csp = map.get('Content-Security-Policy') || '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('generativelanguage.googleapis.com');
  });

  it('enforces local-only operation with zero external AI API endpoints or key inputs in src/', () => {
    const files = walkFiles(path.join(ROOT, 'src'), new Set(['.ts', '.tsx']));
    const forbidden = [
      /generativelanguage\.googleapis\.com/i,
      /api\.openai\.com/i,
      /api\.anthropic\.com/i,
      /x-goog-api-key/i,
      /\bgeminiApiKey\b/,
      /\baiService\b/
    ];
    for (const file of files) {
      if (file.includes('__tests__')) continue;
      const content = fs.readFileSync(file, 'utf8');
      for (const pat of forbidden) {
        expect(pat.test(content), `External AI reference ${pat} found in ${path.relative(ROOT, file)}`).toBe(
          false
        );
      }
    }
  });

  it('validates origin, MIME allowlist, size limit, and filename in public/sw-share.js', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'public', 'sw-share.js'), 'utf8');
    expect(sw).toContain('MAX_SHARED_BYTES');
    expect(sw).toContain('url.origin !== self.location.origin');
    expect(sw).toContain('isAllowedSharedMime');
    expect(sw).toContain('sanitizeSharedFilename');
  });
});
