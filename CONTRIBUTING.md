# Contributing to DocFix

Contributions, bug reports, and pull requests are welcome.

## Development Setup

```bash
npm ci
npm run dev
```

## Before Opening a Pull Request

Ensure all checks pass locally:

```bash
npx tsc -b
npm test
npm run build
```

## Guidelines

- Keep `strict` TypeScript clean (avoid `any`).
- Never introduce `document.write`, `innerHTML`, `dangerouslySetInnerHTML`, `eval`, or hardcoded API keys.
- Never commit personal documents, real PII, or credentials in fixtures or tests.
- Add unit tests under `src/engine/__tests__/` for engine changes.
