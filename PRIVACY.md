# Privacy & GxP Data Handling Policy — MedCAPA Context

MedCAPA Context runs 100% serverless inside Atlassian Forge (`Runs on Atlassian` architecture) with **zero external data egress** and **zero PHI transmission outside your Atlassian Cloud tenant**.

- **Data Accessed**: Jira CAPA/deviation/change-control issue metadata and Confluence SOP / FMEA / IQ-OQ-PQ pages via user-scoped Atlassian APIs.
- **Data Stored**: Immutable QA/RA attestation records (issue key, reviewer display name, attestation role, ISO timestamp) inside tenant-isolated Forge Key-Value Storage (`@forge/kvs`).
- **Regulatory Note**: MedCAPA Context is an audit-readiness and traceability assistant supporting FDA 21 CFR 820 / ISO 13485 workflows; organizations retain responsibility for formal QMS validation under their Quality Policy.
