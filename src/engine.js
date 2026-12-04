// MedCAPA Context — Deterministic FDA 21 CFR 820 / ISO 13485 / ISO 14971 GxP Compliance Engine
// Zero external dependencies; runs natively inside Atlassian Forge nodejs24.x (Runs on Atlassian).

export function extractAdfText(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(extractAdfText).join(" ");
  if (node.type === "text" && typeof node.text === "string") return node.text;
  if (Array.isArray(node.content)) return node.content.map(extractAdfText).join(" ");
  return "";
}

export function parseRegulatoryMetadata(summary = "", description = "", labels = []) {
  const combined = `${summary} ${description} ${(labels || []).join(" ")}`;

  // Extract Lot / Batch ID (e.g., Lot #IP-2026-09, Batch B-441)
  const lotMatch = combined.match(/(?:lot|batch)\s*#?\s*([A-Z0-9-]{3,20})/i);
  const lotNumber = lotMatch ? lotMatch[1].toUpperCase() : "N/A";

  // Extract SOP reference (e.g., SOP-412)
  const sopMatch = combined.match(/\b(SOP-\d{2,5})\b/i);
  const sopRef = sopMatch ? sopMatch[1].toUpperCase() : "None Cited";

  // Extract Device / Regulatory Class
  let deviceClass = "Class II MedTech";
  if (/class\s*iii|implant|life[- ]?support|infusion\s*pump/i.test(combined)) deviceClass = "Class III / High-Risk";
  else if (/biologics|cold[- ]?chain|clinical\s*trial|pharma|gmp/i.test(combined)) deviceClass = "GxP Biopharma";
  else if (/class\s*i\b/i.test(combined)) deviceClass = "Class I General";

  // Extract Patient Safety Severity
  let severity = "Major";
  if (/critical|patient\s*safety|flow[- ]?rate\s*drift|sterility\s*breach|recall|adverse\s*event/i.test(combined)) {
    severity = "Critical";
  } else if (/minor|cosmetic|label\s*typo/i.test(combined)) {
    severity = "Minor";
  }

  // Record Type
  let recordType = "CAPA";
  if (/deviation/i.test(combined)) recordType = "Clinical Deviation";
  else if (/change\s*control|sop.*update|protocol/i.test(combined)) recordType = "GxP Change Control";

  return { lotNumber, sopRef, deviceClass, severity, recordType };
}

export function buildSopKeywords(summary = "", labels = []) {
  const stop = new Set([
    "the", "and", "for", "with", "from", "that", "this", "capa", "update", "protocol",
    "deviation", "class", "lot", "batch", "review", "control", "change", "issue",
  ]);
  const tokens = `${summary} ${(labels || []).join(" ")}`
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !stop.has(w.toLowerCase()));
  return [...new Set(tokens)].slice(0, 6);
}

export function evaluateCapaCompliance({
  issue,
  confluenceDocs = [],
  attestationRecord = null,
}) {
  const fields = issue?.fields || {};
  const key = issue?.key || "CAPA-0";
  const summary = String(fields.summary || "Untitled GxP CAPA Record");
  const description = extractAdfText(fields.description);
  const labels = (fields.labels || []).map((l) => String(l));
  const labelsLower = labels.map((l) => l.toLowerCase());
  const commentsText = (fields.comment?.comments || [])
    .map((c) => extractAdfText(c.body))
    .join(" ");
  const fullText = `${summary} ${description} ${commentsText} ${labels.join(" ")}`;

  const meta = parseRegulatoryMetadata(summary, `${description} ${commentsText}`, labels);

  // Check unresolved blocking deviations / quality holds
  const openDeviations = [];
  for (const link of fields.issuelinks || []) {
    const inward = link.inwardIssue;
    const typeInward = String(link.type?.inward || "").toLowerCase();
    if (inward && typeInward.includes("blocked")) {
      const cat = String(inward.fields?.status?.statusCategory?.key || "").toLowerCase();
      if (cat !== "done") {
        openDeviations.push({
          key: inward.key,
          summary: inward.fields?.summary || "Blocking deviation",
          status: inward.fields?.status?.name || "Open",
        });
      }
    }
  }

  const hasQaAttestation =
    Boolean(attestationRecord?.qaSigned) ||
    labelsLower.includes("qa-attested") ||
    labelsLower.includes("part11-signed") ||
    /qa\s+attested|qa\s+dual\s+sign[- ]?off|21\s*cfr\s*part\s*11\s*signed/i.test(fullText);

  const hasRaAttestation =
    Boolean(attestationRecord?.raSigned) ||
    labelsLower.includes("ra-approved") ||
    /regulatory\s+affairs\s+approved|ra\s+cleared|fda\s+submission\s+cleared/i.test(fullText);

  const hasEffectivenessPlan =
    Boolean(attestationRecord?.effectivenessVerified) ||
    labelsLower.includes("effectiveness-verified") ||
    /effectiveness\s*(check|verification|verified)|30[- ]day\s*audit|capa\s*closure\s*criteria/i.test(fullText);

  const sopDocs = confluenceDocs.filter((d) => /sop|validation|iq|oq|pq|calibration|sterilization/i.test(d.title || ""));
  const fmeaDocs = confluenceDocs.filter((d) => /fmea|risk|hazard|14971|deviation/i.test(d.title || ""));

  const pillars = [];

  // Pillar 1: Root Cause & Lot Containment (25 pts — 21 CFR 820.100(a)(2))
  const hasRootCause = /root\s*cause|5[- ]?why|ishikawa|fishbone|containment|quarantine\s*completed|lot\s*segregated/i.test(fullText);
  let rcaScore = hasRootCause ? 25 : 6;
  let rcaStatus = hasRootCause ? "PASS" : "QUARANTINE";
  let rcaHardStop = !hasRootCause && meta.severity === "Critical";
  let rcaDetail = hasRootCause
    ? "Root cause investigation & containment documented per 21 CFR 820.100(a)(2)."
    : "Missing documented Root Cause Analysis (5-Why / Ishikawa) or affected lot containment evidence.";
  pillars.push({
    id: "rca",
    clause: "21 CFR 820.100",
    name: "Root Cause & Lot Containment",
    weight: 25,
    score: rcaScore,
    status: rcaStatus,
    hardStop: rcaHardStop,
    detail: rcaDetail,
  });

  // Pillar 2: FMEA Risk & Patient Safety (20 pts — ISO 14971)
  const hasFmea = /fmea|iso\s*14971|rpn|risk\s*assessment|hazard\s*analysis|mitigation\s*verified/i.test(fullText) || fmeaDocs.length > 0;
  let fmeaScore = 20;
  let fmeaStatus = "PASS";
  let fmeaHardStop = false;
  let fmeaDetail = hasFmea
    ? `ISO 14971 FMEA risk analysis verified${fmeaDocs.length ? ` (${fmeaDocs[0].title})` : ""}.`
    : "Minor severity record without elevated patient-safety risk trigger.";
  if (meta.severity === "Critical" && !hasFmea) {
    fmeaScore = 4;
    fmeaStatus = "QUARANTINE";
    fmeaHardStop = true;
    fmeaDetail = "Critical patient-safety severity requires ISO 14971 FMEA risk matrix & hazard mitigation before lot release.";
  } else if (meta.severity === "Major" && !hasFmea) {
    fmeaScore = 11;
    fmeaStatus = "GAP";
    fmeaDetail = "Major deviation should reference an ISO 14971 FMEA risk entry in Jira or Confluence.";
  }
  pillars.push({
    id: "fmea",
    clause: "ISO 14971",
    name: "FMEA Risk & Patient Safety",
    weight: 20,
    score: fmeaScore,
    status: fmeaStatus,
    hardStop: fmeaHardStop,
    detail: fmeaDetail,
  });

  // Pillar 3: SOP & IQ/OQ/PQ Validation Traceability (20 pts — 21 CFR 820.75)
  const hasValidation = /iq\/oq\/pq|\biq\b|\boq\b|\bpq\b|validation\s*protocol|sop-\d+|re-validation/i.test(fullText) || sopDocs.length > 0;
  let sopScore = hasValidation && sopDocs.length > 0 ? 20 : hasValidation ? 15 : 6;
  let sopStatus = sopScore >= 15 ? "PASS" : "GAP";
  let sopDetail =
    sopDocs.length > 0
      ? `Linked ${sopDocs.length} controlled Confluence SOP/validation doc(s) (${sopDocs[0].title}).`
      : hasValidation
      ? "Validation reference detected in ticket; attach controlled Confluence SOP/OQ record for full traceability."
      : "No controlled SOP or IQ/OQ/PQ validation protocol linked per 21 CFR 820.75.";
  pillars.push({
    id: "sop",
    clause: "21 CFR 820.75",
    name: "SOP & IQ/OQ/PQ Traceability",
    weight: 20,
    score: sopScore,
    status: sopStatus,
    hardStop: false,
    detail: sopDetail,
  });

  // Pillar 4: Open Deviations & Quality Holds (15 pts — ISO 13485 §8.3)
  let devScore = 15;
  let devStatus = "PASS";
  let devHardStop = false;
  let devDetail = "Zero unresolved blocking clinical deviations or active quality holds.";
  if (openDeviations.length > 0) {
    devScore = 0;
    devStatus = "QUARANTINE";
    devHardStop = true;
    devDetail = `${openDeviations.length} open blocking quality hold(s): ${openDeviations.map((d) => d.key).join(", ")}.`;
  }
  pillars.push({
    id: "deviations",
    clause: "ISO 13485 §8.3",
    name: "Blocking Deviations & Holds",
    weight: 15,
    score: devScore,
    status: devStatus,
    hardStop: devHardStop,
    detail: devDetail,
  });

  // Pillar 5: QA/RA Dual Electronic Sign-Off & Effectiveness Check (20 pts — 21 CFR Part 11)
  let signScore = 0;
  if (hasQaAttestation) signScore += 8;
  if (hasRaAttestation) signScore += 6;
  if (hasEffectivenessPlan) signScore += 6;
  const signStatus = signScore >= 14 ? "PASS" : "GAP";
  const signHardStop = meta.severity === "Critical" && !hasQaAttestation;
  const signDetail =
    signScore === 20
      ? "Full QA + RA dual attestation & CAPA effectiveness verification recorded (21 CFR Part 11)."
      : `Completed ${[hasQaAttestation && "QA", hasRaAttestation && "RA", hasEffectivenessPlan && "Effectiveness"].filter(Boolean).join(", ") || "None"} — record remaining attestations before inspection closure.`;
  pillars.push({
    id: "attestation",
    clause: "21 CFR Part 11",
    name: "QA/RA Dual Sign-Off & Effectiveness",
    weight: 20,
    score: signScore,
    status: signHardStop ? "QUARANTINE" : signStatus,
    hardStop: signHardStop,
    detail: signDetail,
  });

  const score = Math.max(0, Math.min(100, pillars.reduce((sum, p) => sum + p.score, 0)));
  const hardStops = pillars.filter((p) => p.hardStop);
  let verdict = "AUDIT-READY";
  if (hardStops.length > 0 || score < 55) verdict = "QUARANTINE";
  else if (score < 80) verdict = "CAPA-GAP";

  const correctiveActions = pillars
    .filter((p) => p.status !== "PASS")
    .map((p) => `[${p.clause}] ${p.detail}`);
  if (!correctiveActions.length) {
    correctiveActions.push("All 5 FDA 21 CFR 820 / ISO 13485 audit pillars satisfied — cleared for inspection binder & lot release.");
  }

  return {
    issueKey: key,
    summary,
    status: fields.status?.name || "Open",
    assignee: fields.assignee?.displayName || "Unassigned",
    labels,
    meta,
    score,
    verdict,
    hardStopCount: hardStops.length,
    openDeviations,
    confluenceDocs,
    attestationRecord: {
      qaSigned: hasQaAttestation,
      raSigned: hasRaAttestation,
      effectivenessVerified: hasEffectivenessPlan,
      updatedBy: attestationRecord?.updatedBy || null,
      updatedAt: attestationRecord?.updatedAt || null,
    },
    pillars,
    correctiveActions,
    evaluatedAt: new Date().toISOString(),
  };
}

export function buildQualityQueueSummary(audits = []) {
  let readyCount = 0;
  let gapCount = 0;
  let quarantineCount = 0;
  let criticalCount = 0;

  for (const a of audits) {
    if (a.verdict === "AUDIT-READY") readyCount += 1;
    else if (a.verdict === "CAPA-GAP") gapCount += 1;
    else quarantineCount += 1;
    if (a.meta?.severity === "Critical") criticalCount += 1;
  }

  const avgScore = audits.length
    ? Math.round(audits.reduce((s, a) => s + a.score, 0) / audits.length)
    : 0;
  const inspectionReadyPct = audits.length ? Math.round((readyCount / audits.length) * 100) : 0;

  return {
    totalRecords: audits.length,
    avgScore,
    inspectionReadyPct,
    readyCount,
    gapCount,
    quarantineCount,
    criticalCount,
  };
}

export function buildGxpDossierAdf(audit, auditorNote = "") {
  const lines = [
    `Verdict: ${audit.verdict} (${audit.score}/100) | Severity: ${audit.meta.severity} | Class: ${audit.meta.deviceClass} | Lot: ${audit.meta.lotNumber}`,
    ...audit.pillars.map((p) => `• [${p.clause}] ${p.name} (${p.status} ${p.score}/${p.weight}): ${p.detail}`),
    ...(auditorNote ? [`QA Auditor Note: ${auditorNote}`] : []),
  ];
  return {
    type: "doc",
    version: 1,
    content: [
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: `MedCAPA GxP Inspection Dossier — ${audit.issueKey}` }],
      },
      ...lines.map((text) => ({
        type: "paragraph",
        content: [{ type: "text", text }],
      })),
    ],
  };
}

export function buildConfluenceInspectionHtml(audit) {
  const esc = (s) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  const rows = audit.pillars
    .map(
      (p) =>
        `<tr><td><strong>${esc(p.clause)}</strong></td><td>${esc(p.name)}</td><td>${esc(p.status)} (${p.score}/${p.weight})</td><td>${esc(p.detail)}</td></tr>`
    )
    .join("");
  return `<h2>MedCAPA FDA 21 CFR 820 / ISO 13485 Inspection Brief — ${esc(audit.issueKey)}</h2>
<p><strong>Record:</strong> ${esc(audit.summary)}<br/><strong>Verdict:</strong> ${esc(audit.verdict)} (${audit.score}/100) | <strong>Severity:</strong> ${esc(audit.meta.severity)} | <strong>Lot:</strong> ${esc(audit.meta.lotNumber)} | <strong>SOP:</strong> ${esc(audit.meta.sopRef)}</p>
<table><tbody><tr><th>Clause</th><th>Audit Pillar</th><th>Result</th><th>Regulatory Evidence</th></tr>${rows}</tbody></table>
<h3>Required Corrective Actions</h3>
<ul>${audit.correctiveActions.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>`;
}
