import test from "node:test";
import assert from "node:assert/strict";
import {
  parseRegulatoryMetadata,
  evaluateCapaCompliance,
  buildQualityQueueSummary,
  buildGxpDossierAdf,
  buildConfluenceInspectionHtml,
} from "../src/engine.js";

test("parseRegulatoryMetadata extracts Lot ID, SOP ref, device class, severity, and record type", () => {
  const m = parseRegulatoryMetadata("Infusion Pump Flow-Rate Drift Deviation — Lot #IP-2026-09 (SOP-412)", "");
  assert.equal(m.lotNumber, "IP-2026-09");
  assert.equal(m.sopRef, "SOP-412");
  assert.equal(m.deviceClass, "Class III / High-Risk");
  assert.equal(m.severity, "Critical");
  assert.equal(m.recordType, "Clinical Deviation");
});

test("evaluateCapaCompliance triggers QUARANTINE on Critical patient-safety deviation missing RCA, FMEA, and QA sign-off", () => {
  const res = evaluateCapaCompliance({
    issue: {
      key: "CAPA-1",
      fields: {
        summary: "Infusion Pump Firmware v3.4 Flow-Rate Drift Deviation — Lot #IP-2026-09",
        description: "Reported flow-rate drift during infusion bench test. Lot hold initiated.",
        labels: ["clinical-deviation", "class-iii"],
        issuelinks: [
          {
            type: { inward: "is blocked by" },
            inwardIssue: { key: "CAPA-9", fields: { summary: "Firmware Root Cause Lab Test", status: { name: "In Progress", statusCategory: { key: "indeterminate" } } } },
          },
        ],
      },
    },
    confluenceDocs: [],
    attestationRecord: null,
  });

  assert.equal(res.verdict, "QUARANTINE");
  assert.ok(res.score < 55);
  assert.ok(res.hardStopCount >= 3);
});

test("evaluateCapaCompliance returns AUDIT-READY when RCA, FMEA, SOP/OQ, and QA/RA dual sign-offs are complete", () => {
  const res = evaluateCapaCompliance({
    issue: {
      key: "CAPA-2",
      fields: {
        summary: "Cold-Chain Biologics Sensor Calibration SOP-412 Change Control",
        description: "5-Why root cause completed, ISO 14971 FMEA updated, OQ validation protocol passed, 30-day effectiveness check scheduled.",
        labels: ["gxp", "qa-attested", "ra-approved", "effectiveness-verified"],
        issuelinks: [],
      },
    },
    confluenceDocs: [
      { id: "10", title: "SOP-412 Cold-Chain Calibration & IQ/OQ/PQ Validation", space: "Quality" },
      { id: "11", title: "FMEA Risk Assessment — Cold-Chain Sensors", space: "Quality" },
    ],
    attestationRecord: { qaSigned: true, raSigned: true, effectivenessVerified: true },
  });

  assert.equal(res.verdict, "AUDIT-READY");
  assert.equal(res.score, 100);
  assert.equal(res.hardStopCount, 0);
});

test("buildQualityQueueSummary computes inspection readiness % and formats ADF/HTML dossiers", () => {
  const q1 = evaluateCapaCompliance({
    issue: { key: "CAPA-1", fields: { summary: "Infusion Pump Flow-Rate Drift Deviation — Lot #IP-2026-09", description: "", labels: [] } },
  });
  const q2 = evaluateCapaCompliance({
    issue: {
      key: "CAPA-2",
      fields: {
        summary: "Cold-Chain SOP-412 Change Control",
        description: "Root cause completed, ISO 14971 FMEA updated, IQ/OQ/PQ passed, effectiveness check scheduled.",
        labels: ["qa-attested", "ra-approved", "effectiveness-verified"],
      },
    },
    confluenceDocs: [{ id: "1", title: "SOP-412 Validation", space: "Quality" }],
  });
  const sum = buildQualityQueueSummary([q1, q2]);
  assert.equal(sum.totalRecords, 2);
  assert.equal(sum.quarantineCount, 1);
  assert.equal(sum.readyCount, 1);
  assert.equal(sum.inspectionReadyPct, 50);

  const adf = buildGxpDossierAdf(q1, "Maintain quarantine hold");
  assert.equal(adf.type, "doc");
  const html = buildConfluenceInspectionHtml(q2);
  assert.ok(html.includes("21 CFR 820") && html.includes("AUDIT-READY"));
});
