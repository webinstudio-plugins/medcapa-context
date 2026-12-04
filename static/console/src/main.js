import { invoke } from "@forge/bridge";

const root = document.getElementById("root");
let state = { data: null, filter: "ALL", selectedKey: "", loading: true, busy: false, toast: "", error: "" };

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function render() {
  if (state.loading) {
    root.innerHTML = `<div class="mc-loading">Auditing site-wide FDA 21 CFR 820 / ISO 13485 CAPA queue...</div>`;
    return;
  }
  if (state.error) {
    root.innerHTML = `<div class="mc-loading" style="color:#b91c1c">${esc(state.error)}</div>`;
    return;
  }
  const { projectKey, summary, records } = state.data;
  const visible = state.filter === "ALL" ? records : records.filter((r) => r.verdict === state.filter);
  const selected = records.find((r) => r.issueKey === state.selectedKey) || visible[0] || records[0] || null;
  if (selected) state.selectedKey = selected.issueKey;

  root.innerHTML = `
    <div class="mc-header">
      <div>
        <div class="mc-eyebrow">MedCAPA Context · Healthcare &amp; Life Sciences GxP · Project ${esc(projectKey)}</div>
        <h1>FDA 21 CFR 820 &amp; ISO 13485 Inspection Readiness Console</h1>
        <div class="mc-sub">Live Jira CAPA + Confluence SOP/FMEA/IQ-OQ-PQ traceability with Rovo Regulatory Auditor &amp; Forge MCP</div>
      </div>
      <button class="mc-btn primary" id="btn-reload">Refresh Audit Queue</button>
    </div>

    <div class="mc-kpis">
      <div class="mc-kpi">
        <div class="mc-kpi-label">Inspection Readiness</div>
        <div class="mc-kpi-val good">${summary.inspectionReadyPct}% (${summary.readyCount}/${summary.totalRecords})</div>
      </div>
      <div class="mc-kpi">
        <div class="mc-kpi-label">Quarantined Records</div>
        <div class="mc-kpi-val risk">${summary.quarantineCount}</div>
      </div>
      <div class="mc-kpi">
        <div class="mc-kpi-label">Critical Patient Safety</div>
        <div class="mc-kpi-val risk">${summary.criticalCount}</div>
      </div>
      <div class="mc-kpi">
        <div class="mc-kpi-label">Avg Audit Score</div>
        <div class="mc-kpi-val">${summary.avgScore} / 100</div>
      </div>
    </div>

    ${state.toast ? `<div class="mc-toast">${esc(state.toast)}</div>` : ""}

    <div class="mc-chips">
      ${["ALL", "QUARANTINE", "CAPA-GAP", "AUDIT-READY"]
        .map(
          (f) => `<button class="mc-chip ${state.filter === f ? "active" : ""}" data-filter="${f}">
            ${f} (${f === "ALL" ? records.length : records.filter((r) => r.verdict === f).length})
          </button>`
        )
        .join("")}
    </div>

    <div class="mc-grid">
      <div class="mc-list">
        ${visible
          .map(
            (r) => `
          <div class="mc-row ${selected?.issueKey === r.issueKey ? "selected" : ""}" data-key="${esc(r.issueKey)}">
            <div>
              <div class="mc-row-title">${esc(r.issueKey)} · ${esc(r.summary)}</div>
              <div class="mc-row-meta">
                <span><strong>${esc(r.meta?.severity)}</strong> Severity</span>
                <span>Class: <strong>${esc(r.meta?.deviceClass)}</strong></span>
                <span>Lot: <strong>${esc(r.meta?.lotNumber)}</strong></span>
                <span>SOPs: ${(r.confluenceDocs || []).length}</span>
              </div>
            </div>
            <span class="mc-badge ${esc(r.verdict)}">${esc(r.verdict)} · ${r.score}</span>
          </div>`
          )
          .join("")}
      </div>

      ${
        selected
          ? `<div class="mc-inspector">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>${esc(selected.issueKey)} · ${esc(selected.meta?.recordType)}</strong>
                <span class="mc-badge ${esc(selected.verdict)}">${esc(selected.verdict)} · ${selected.score}/100</span>
              </div>
              <div style="font-size:15px;font-weight:700;">${esc(selected.summary)}</div>
              ${(selected.pillars || [])
                .map(
                  (p) => `
                <div class="mc-pillar">
                  <div class="mc-pillar-top">
                    <span>[${esc(p.clause)}] ${esc(p.name)}</span>
                    <span>${esc(p.status)} ${p.score}/${p.weight}</span>
                  </div>
                  <div style="font-size:12px;color:#4b6177;">${esc(p.detail)}</div>
                </div>`
                )
                .join("")}
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button class="mc-btn ${selected.attestationRecord?.qaSigned ? "active" : ""}" data-att="qa" ${state.busy ? "disabled" : ""}>QA Sign-Off ✓</button>
                <button class="mc-btn ${selected.attestationRecord?.raSigned ? "active" : ""}" data-att="ra" ${state.busy ? "disabled" : ""}>RA Sign-Off ✓</button>
                <button class="mc-btn ${selected.attestationRecord?.effectivenessVerified ? "active" : ""}" data-att="effectiveness" ${state.busy ? "disabled" : ""}>Effectiveness ✓</button>
                <button class="mc-btn primary" id="btn-file" ${state.busy ? "disabled" : ""}>File GxP Dossier</button>
              </div>
            </div>`
          : `<div class="mc-inspector">No CAPA records match the selected filter.</div>`
      }
    </div>
  `;

  document.getElementById("btn-reload")?.addEventListener("click", load);
  root.querySelectorAll("[data-filter]").forEach((b) => {
    b.addEventListener("click", () => {
      state.filter = b.dataset.filter;
      render();
    });
  });
  root.querySelectorAll("[data-key]").forEach((row) => {
    row.addEventListener("click", () => {
      state.selectedKey = row.dataset.key;
      render();
    });
  });
  root.querySelectorAll("[data-att]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!selected) return;
      state.busy = true;
      render();
      try {
        await invoke("toggleAttestation", { issueKey: selected.issueKey, field: btn.dataset.att });
        state.toast = `Recorded 21 CFR Part 11 ${btn.dataset.att.toUpperCase()} attestation on ${selected.issueKey}.`;
        await load();
      } catch (e) {
        state.error = e.message || String(e);
      } finally {
        state.busy = false;
        render();
      }
    });
  });
  document.getElementById("btn-file")?.addEventListener("click", async () => {
    if (!selected) return;
    state.busy = true;
    render();
    try {
      const res = await invoke("postGxpDossier", { issueKey: selected.issueKey });
      state.toast = `Filed GxP Inspection Dossier on ${selected.issueKey} (${res.verdict} · ${res.score}/100).`;
    } catch (e) {
      state.error = e.message || String(e);
    } finally {
      state.busy = false;
      render();
    }
  });
}

async function load() {
  state.loading = true;
  state.error = "";
  render();
  try {
    state.data = await invoke("getQualityQueue", {});
  } catch (e) {
    state.error = e.message || String(e);
  } finally {
    state.loading = false;
    render();
  }
}

load();
