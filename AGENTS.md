# Ellivien Voice Mode handover

Start with the [README](README.md). If this checkout contains a regular file named `AGENTS.local` at its root, read it for the owner's local working preferences. That optional file is private to the checkout.

## Working on the demo

The default Aster demo runs without provider credentials or an install step. Keep development within this repository. Use Node fixtures and `node scripts/check-demo.mjs` for automated checks. Leave desktop browser launches, microphone permission prompts and physical-device tests to the person doing manual acceptance.

## Verification and review

Run `npm test`, `node scripts/check-demo.mjs` and `npm run audit:release` from the repository root. Report what actually ran. Desktop and mobile rendering and recognition with a physical microphone remain manual checks. [Visual verification](docs/VISUAL-VERIFICATION.md)

The first public candidate is prepared from a history-free source copy because older commits contain personal fixture labels. Use `npm run review:source` when a refreshed copy is requested. [Release boundary](docs/RELEASE-BOUNDARY.md)
