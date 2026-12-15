# Jobshop UI P9

The Plan 9 style Desk frontend and JavaScript API client for [Jobshop](https://github.com/gfx-labs/jobshop). Use Node 22.12+ or `nix build` (static files in `result`).

```sh
npm --prefix ui ci
npm --prefix ui run check
npm --prefix ui run test:unit
npm --prefix ui run build
jobshop desk --ui-dir "$PWD/ui/dist"
```

Use a Jobshop build with `--ui-dir`. Serve only the built directory, never the checkout. Desk adds the deployment prefix and embed policy at request time. Restart Desk after switching builds.

CI pins Jobshop in `.github/workflows/ci.yml`. To upgrade, update the pin, regenerate the declarations with Jobshop's `deskgen`, copy them to `packages/jobshop-client/rpc.d.ts`, then run the isolated Playwright suites. See [UI guidance](ui/AGENTS.md).
