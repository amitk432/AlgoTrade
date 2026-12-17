# Defensive testing and production restrictions

Automated checks cover missing credentials for documented protected operations, credential masking, account lifecycle and safety policy guards. Dependency and source scanning runs in CI. Treat input validation evidence and account-level authorization evidence separately. The suite does not run exploit workflows, active vulnerability scans or destructive fuzzing. Keep third-party scanner links and advisories restricted to the intended repository audience.

For live production, only the explicitly approved public readiness workflow runs. It uses unauthenticated GET requests to a fixed HTTPS host with bounded retries and no redirects. Locust and historical matrix execution require the isolated gateway. No deployment approval, live order action, mass cancellation, customer-data access or shared database cleanup is part of these tests.

Synthetic quality reports attach allowlisted generated artifacts. Raw Playwright reports can carry network traces and screenshots. Keep tests on an isolated origin, never load real credentials in Playwright and review retention/access before uploading raw evidence.
