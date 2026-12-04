import { invoke } from "@forge/bridge";

const root = document.getElementById("root");
let state = { data: null, loading: true, busy: false, toast: "", error: "" };

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function render() {
  if (state.loading) {
    root.innerHTML = `<div class="mc-loading">Running FDA 21 CFR 820 / ISO 13485 regulatory audit...</div>`;
    return;
  }
  if (state.error) {
    root.innerHTML = `<div class="mc-error">${esc(state.error)}</div>`;
    return;
  }
  const d = state.data;
  const a = d.attestationRecord || {};

  root.innerHTML = `
    <div class="mc-hero">
      <div>
        <div class="mc-eyebrow">MedCAPA GxP Compliance · ${esc(d.meta?.deviceClass || "MedTech")}</div>
        <div class="mc-title-row">
          <span class="mc-verdict ${esc(d.verdict)}">${esc(d.verdict)}</span>
          <strong>${esc(d.issueKey)}</strong>
          <span>Severity: <strong>${esc(d.meta?.severity)}</strong></span>
        </div>
        <div class="mc-meta">
          <span>Type: <strong>${esc(d.meta?.recordType)}</strong></span>
          <span>Lot: <strong>${esc(d.meta?.lotNumber)}</strong></span>
          <span>SOP: <strong>${esc(d.meta?.sopRef)}</strong></span>
          <span>Confluence SOPs: <strong>${(d.confluenceDocs || []).length}</strong></span>
        </div>
      </div>
      <div class="mc-score">
        <div class="mc-score-num">${d.score}</div>
        <div class="mc-score-sub">/ 100</div>
      </div>
    </div>

    ${state.toast ? `<div class="mc-toast">${esc(state.toast)}</div>` : ""}

    <div class="mc-card">
      <div class="mc-head">
        <span>5 FDA 21 CFR 820 / ISO 13485 Inspection Pillars</span>
        <span>${d.hardStopCount ? `${d.hardStopCount} Quarantine Stop(s)` : "No Quarantine Stops"}</span>
      </div>
      <div class="mc-pillars">
        ${(d.pillars || [])
          .map(
            (p) => `
          <div class="mc-pillar">
            <div class="mc-pillar-name"><span class="mc-clause">${esc(p.clause)}</span> ${esc(p.name)}</div>
            <span class="mc-pill ${esc(p.status)}">${esc(p.status)} · ${p.score}/${p.weight}</span>
            <div class="mc-detail">${esc(p.detail)}</div>
          </div>`
          )
          .join("")}
      </div>
    </div>

    <div class="mc-card">
      <div class="mc-head">
        <span>21 CFR Part 11 QA/RA Electronic Attestations (Forge KVS)</span>
        <span>${a.updatedBy ? `Last: ${esc(a.updatedBy)}` : "Click to attest"}</span>
      </div>
      <div class="mc-row">
        <button class="mc-btn ${a.qaSigned ? "active" : ""}" data-field="qa" ${state.busy ? "disabled" : ""}>
          ${a.qaSigned ? "✓ QA Dual Sign-Off" : "+ QA Attestation"}
        </button>
        <button class="mc-btn ${a.raSigned ? "active" : ""}" data-field="ra" ${state.busy ? "disabled" : ""}>
          ${a.raSigned ? "✓ RA Regulatory Cleared" : "+ RA Sign-Off"}
        </button>
        <button class="mc-btn ${a.effectivenessVerified ? "active" : ""}" data-field="effectiveness" ${state.busy ? "disabled" : ""}>
          ${a.effectivenessVerified ? "✓ Effectiveness Verified" : "+ Verify Effectiveness"}
        </button>
      </div>
    </div>

    <div class="mc-card">
      <div class="mc-head">
        <span>Controlled Confluence SOPs, FMEA &amp; IQ/OQ/PQ Docs</span>
        <span>Auto-linked via CQL</span>
      </div>
      <div class="mc-pillars">
        ${
          (d.confluenceDocs || []).length
            ? d.confluenceDocs
                .map(
                  (doc) => `<div class="mc-doc"><strong>${esc(doc.title)}</strong><span>${esc(doc.space)}</span></div>`
                )
                .join("")
            : `<div class="mc-detail">No matching Confluence SOP or FMEA documents found yet.</div>`
        }
      </div>
    </div>

    <div class="mc-row">
      <button class="mc-btn primary" id="btn-dossier" ${state.busy ? "disabled" : ""}>File GxP Dossier to Jira</button>
      <button class="mc-btn" id="btn-brief" ${state.busy ? "disabled" : ""}>Generate Confluence Inspection Brief</button>
      <button class="mc-btn" id="btn-refresh" ${state.busy ? "disabled" : ""}>Refresh</button>
    </div>
  `;

  root.querySelectorAll("[data-field]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.busy = true;
      state.toast = "";
      render();
      try {
        state.data = await invoke("toggleAttestation", { field: btn.dataset.field });
        state.toast = `Recorded 21 CFR Part 11 attestation — updated verdict: ${state.data.verdict} (${state.data.score}/100).`;
      } catch (e) {
        state.error = e.message || String(e);
      } finally {
        state.busy = false;
        render();
      }
    });
  });

  document.getElementById("btn-dossier")?.addEventListener("click", async () => {
    state.busy = true;
    render();
    try {
      const res = await invoke("postGxpDossier", {});
      state.toast = `Filed GxP Inspection Dossier comment (${res.verdict} · ${res.score}/100).`;
    } catch (e) {
      state.error = e.message || String(e);
    } finally {
      state.busy = false;
      render();
    }
  });

  document.getElementById("btn-brief")?.addEventListener("click", async () => {
    state.busy = true;
    render();
    try {
      const res = await invoke("publishInspectionBrief", {});
      state.toast = `Published Confluence Inspection Brief: ${res.title}`;
    } catch (e) {
      state.error = e.message || String(e);
    } finally {
      state.busy = false;
      render();
    }
  });

  document.getElementById("btn-refresh")?.addEventListener("click", load);
}

async function load() {
  state.loading = true;
  state.error = "";
  render();
  try {
    state.data = await invoke("getCapaAudit", {});
  } catch (e) {
    state.error = e.message || String(e);
  } finally {
    state.loading = false;
    render();
  }
}

load();
