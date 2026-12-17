# Troubleshooting

| Symptom | Check first |
|---|---|
| API fixture reports unexpected outbound traffic | Inspect which provider boundary needs a deterministic mock. The sandbox deliberately denies connections. |
| Chromium cannot start | Install the matching Playwright binaries with `npx playwright install chromium` from `automation-testing/ui`. An installed Chrome can be selected with `QA_CHROMIUM_CHANNEL=chrome`. |
| Vite reports address in use or sandbox denial | Free the isolated port 4173 or authorize loopback listening in the local runtime. The suite cannot reuse a running server. |
| Reporting shows incomplete | Verify that each named source exists, contains completed cases and belongs to the same GitHub run/commit. Use a clean output directory per run. |
| Matrix job fails health preflight | Start the dedicated Compose gateway, verify the QA marker and mount the pinned read-only archive for historical execution. |
| Gmail reports uncertain delivery | Check provider evidence and the local reserved identity before retrying. Inspect the delivery status separate from the release status. |
| Alembic or PostgreSQL test fails | Verify the service address and fixture environment. Run database tests against an allocated disposable database only. |
