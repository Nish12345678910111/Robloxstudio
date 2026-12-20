# Upstream snapshot

This directory contains the `Nishgamerrz/Nish-Ai-telegramme` source snapshot from
upstream commit `de95a09926e34ee1b2d87ceee6baeaccda2c98f8` on the `main` branch.
The `.git` directory and installed dependencies were intentionally not copied. The
upstream workflow was replaced by the monorepo CI workflow at
`.github/workflows/repository-ci.yml` so lint, build, and tests run from this package's
own working directory.

To deploy the bot independently, set the Suga service root to
`services/nish-ai-telegramme`; see the monorepo's [service deployment guide](../../docs/separate-services.md).
