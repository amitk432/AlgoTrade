# QA email reporting setup

Use the protected `qa-reporting` GitHub Actions environment. Every push to `main` runs the full automation suite in `CI — PR & Main Validation`, publishes the live portal (Allure, Playwright cross-browser, traceability, security, and executive HTML/CSV reports) to **GitHub Pages**, and emails configured recipients (`vars.QA_REPORT_RECIPIENTS`, defaulting to `amitkumar0432@gmail.com`, plus optional `vars.QA_REPORT_CC` and `vars.QA_REPORT_BCC`). Nightly, matrix, and deployment runs send completion emails via `Trusted QA Completion Report`.

Use the existing Gmail secrets `QA_GMAIL_ADDRESS` and `QA_GMAIL_APP_PASSWORD`, or configure the approved Brevo relay with `QA_SMTP_HOST` (`smtp-relay.brevo.com`) and `QA_SMTP_FROM` (`info@amitkumartech.in`) as variables and `QA_SMTP_USER` and `QA_SMTP_PASSWORD` as secrets. A Brevo sender must be an already verified address. Both transports use validated STARTTLS on port 587. The application notification service retains its own configuration.

For protected-branch runs, the completion workflow reads matching case-level evidence and appends GitHub job outcomes. Pull-request emails use GitHub job outcomes and links to the workflow run. Workflow completion artifacts are processed only for the trusted default-branch context.

Local preview reads no Gmail secrets by default and writes both HTML and EML. Restricted QA recipients can be used for an authorized live test by supplying the environment variables through your secret manager and running the command below. Set `QA_REPORT_ENABLED=true` and `QA_REPORT_RECIPIENTS` for live local delivery.

```sh
make -C automation-testing report-generate
make -C automation-testing email-preview
make -C automation-testing email-report
```

The sender builds HTML and plain text, keeps Bcc addresses in the SMTP envelope and measures the encoded MIME message against the configured budget. It attaches available executive HTML and CSV files and links to restricted GitHub artifacts. Browser traces, raw runner output and provider responses stay with restricted artifacts. SMTP pre-submission connection failures get bounded retries. An ambiguous send remains reserved in the SQLite ledger. Review the local delivery ledger or Gmail Sent before manually resending. Cross-run durable claims and exactly-once processing of independently duplicated workflow events remain open.
