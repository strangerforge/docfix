## Summary

Describe the change and the user problem it solves.

## Privacy & Security Checklist

- [ ] 100% client-side / local-only behavior preserved (no external API calls, cloud uploads, or telemetry).
- [ ] No `document.write`, `innerHTML`, or unsafe HTML injection introduced.
- [ ] EXIF / PDF metadata stripping remains intact.

## Verification

- [ ] `npx tsc -b` passes with zero errors.
- [ ] `npm test` passes.
- [ ] `npm run build` succeeds.
