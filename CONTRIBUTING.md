# Contributing to chat-demo-unrestricted

Thank you for your interest in contributing!

## Development Guidelines

1. **Environment**: Node.js >= 20, pnpm >= 12.
2. **Quality Gates**:
   - Run type checks: `pnpm type`
   - Run linter: `pnpm lint`
   - Run regression test suite: `pnpm test`
   - Test production build: `pnpm build`
3. **Android Build**:
   - Requires JDK 17/21 and Android SDK platform 34 with build-tools.
   - Run `./构建APK.sh` or `./android/build-apk.sh --yes --no-build-web`.

## Pull Requests

- Keep PRs focused on specific improvements or fixes.
- Ensure all tests pass and no regression occurs in existing functionality.
- Adhere to the multi-license notices in `NOTICE`.

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
