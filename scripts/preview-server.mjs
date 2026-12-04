// Local Interactive Preview Harness for MedCAPA Context Custom UI (uses real src/engine.js & static/*/src CSS/HTML)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildQualityQueueSummary, evaluateCapaCompliance } from "../src/engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const SEED_CAPAS = [
  {
    key: "CAPA-1",
    fields: {
      summary: "Infusion Pump Firmware v3.4 Flow-Rate Drift Deviation — Lot #IP-2026-09",
      description: "Critical clinical deviation observed during bench verification of Class III Infusion Pump firmware v3.4 (Lot #IP-2026-09). Patient safety hold active. Pending 5-Why root cause investigation, ISO 14971 FMEA risk mitigation, and QA dual sign-off.",
      status: { name: "Quarantine Hold" },
      assignee: { displayName: "이주한" },
      labels: ["clinical-deviation", "class-iii", "patient-safety"],
      issuelinks: [
        {
          type: { inward: "is blocked by" },
          inwardIssue: { key: "CAPA-2", fields: { summary: "Firmware Valve Timing Lab Containment Hold — Lot #IP-2026-09", status: { name: "In Progress", statusCategory: { key: "indeterminate" } } } },
        },
      ],
    },
    docs: [{ id: "491521", title: "FMEA Risk Assessment — Cold-Chain & Infusion Systems", space: "My first space" }],
  },
  {
    key: "CAPA-3",
    fields: {
      summary: "Cold-Chain Biologics Sensor Calibration SOP-412 Change Control",
      description: "GxP Change Control updating SOP-412 for biologics cold-chain temperature monitors (Lot #CC-2026-04). 5-Why root cause completed, ISO 14971 FMEA updated, IQ/OQ/PQ validation protocol passed, 30-day effectiveness verification scheduled.",
      status: { name: "Inspection Ready" },
      assignee: { displayName: "이주한" },
      labels: ["gxp", "sop-412", "qa-attested", "ra-approved", "effectiveness-verified"],
      issuelinks: [],
    },
    docs: [
      { id: "98314", title: "SOP-412 Cold-Chain Calibration & IQ/OQ/PQ Validation", space: "My first space" },
      { id: "491521", title: "FMEA Risk Assessment — Cold-Chain & Infusion Systems", space: "My first space" },
    ],
  },
  {
    key: "CAPA-4",
    fields: {
      summary: "MRI Coil Sterilization Cycle OQ Re-Validation Protocol",
      description: "Major Class II MedTech CAPA updating sterilization cycle OQ parameters (Lot #MR-2026-11). Root cause analysis documented and OQ protocol drafted; awaiting ISO 14971 FMEA update and RA electronic sign-off.",
      status: { name: "RA Review" },
      assignee: { displayName: "이주한" },
      labels: ["capa", "class-ii", "qa-attested"],
      issuelinks: [],
    },
    docs: [],
  },
  {
    key: "CAPA-5",
    fields: {
      summary: "Class II Diagnostic Kit Label Traceability CAPA — SOP-218",
      description: "Corrective action improving UDI barcode contrast on Class II diagnostic kits (Lot #DK-2026-07). Ishikawa root cause documented, ISO 14971 FMEA minor risk confirmed, OQ print verification passed, 30-day effectiveness check verified.",
      status: { name: "Inspection Ready" },
      assignee: { displayName: "이주한" },
      labels: ["capa", "udi", "qa-attested", "ra-approved", "effectiveness-verified"],
      issuelinks: [],
    },
    docs: [{ id: "196643", title: "SOP-218 Diagnostic Kit UDI Label Validation Protocol", space: "My first space" }],
  },
];

const attestStore = new Map();

function inspect(key) {
  const item = SEED_CAPAS.find((i) => i.key === key) || SEED_CAPAS[0];
  return evaluateCapaCompliance({
    issue: item,
    confluenceDocs: item.docs,
    attestationRecord: attestStore.get(item.key) || null,
  });
}

function buildSurfaceHtml(surface, issueKey = "CAPA-1") {
  const css = fs.readFileSync(path.join(root, "static", surface, "src", "styles.css"), "utf8");
  const mainJs = fs
    .readFileSync(path.join(root, "static", surface, "src", "main.js"), "utf8")
    .replace(/^import\s+\{\s*invoke\s*\}\s+from\s+["']@forge\/bridge["'];?\s*/m, "");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>MedCAPA Context — ${surface}</title>
  <style>${css}</style>
</head>
<body>
  <div id="root" class="${surface === "panel" ? "mc-shell" : "mc-console"}"></div>
  <script>
    async function invoke(fn, payload = {}) {
      const r = await fetch("/api/invoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fn, payload: { issueKey: "${issueKey}", projectKey: "CAPA", ...payload } })
      });
      if (!r.ok) throw new Error("Invoke error " + r.status);
      return r.json();
    }
    ${mainJs}
  </script>
</body>
</html>`;
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1");
  if (req.method === "POST" && u.pathname === "/api/invoke") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const { fn, payload } = JSON.parse(raw || "{}");
      let out = {};
      if (fn === "getCapaAudit") out = inspect(payload.issueKey || "CAPA-1");
      else if (fn === "getQualityQueue") {
        const records = SEED_CAPAS.map((i) => inspect(i.key));
        out = { projectKey: "CAPA", summary: buildQualityQueueSummary(records), records };
      } else if (fn === "toggleAttestation") {
        const k = payload.issueKey || "CAPA-1";
        const prev = attestStore.get(k) || {};
        const f = String(payload.field || "");
        attestStore.set(k, {
          qaSigned: f === "qa" ? !prev.qaSigned : Boolean(prev.qaSigned),
          raSigned: f === "ra" ? !prev.raSigned : Boolean(prev.raSigned),
          effectivenessVerified: f === "effectiveness" ? !prev.effectivenessVerified : Boolean(prev.effectivenessVerified),
          updatedBy: "이주한",
          updatedAt: new Date().toISOString(),
        });
        out = inspect(k);
      } else if (fn === "postGxpDossier") {
        const a = inspect(payload.issueKey || "CAPA-1");
        out = { ok: true, verdict: a.verdict, score: a.score };
      } else if (fn === "publishInspectionBrief") {
        out = { ok: true, title: `MedCAPA GxP Inspection Brief — ${payload.issueKey || "CAPA-1"}` };
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out));
    });
    return;
  }
  if (u.pathname === "/panel") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(buildSurfaceHtml("panel", u.searchParams.get("issue") || "CAPA-1"));
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(buildSurfaceHtml("console"));
});

const port = Number(process.env.PORT || 3121);
server.listen(port, "127.0.0.1", () => console.log(`MedCAPA preview listening on http://127.0.0.1:${port}`));
