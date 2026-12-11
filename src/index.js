import * as ResolverPkg from "@forge/resolver";
import * as ForgeApiPkg from "@forge/api";
import * as ForgeKvsPkg from "@forge/kvs";
import {
  buildConfluenceInspectionHtml,
  buildGxpDossierAdf,
  buildQualityQueueSummary,
  buildSopKeywords,
  evaluateCapaCompliance,
} from "./engine.js";

const Resolver =
  typeof ResolverPkg?.default === "function"
    ? ResolverPkg.default
    : typeof ResolverPkg?.default?.default === "function"
      ? ResolverPkg.default.default
      : ResolverPkg;
const api = ForgeApiPkg?.default?.asUser
  ? ForgeApiPkg.default
  : ForgeApiPkg?.default?.default?.asUser
    ? ForgeApiPkg.default.default
    : ForgeApiPkg;
const route = ForgeApiPkg?.route || ForgeApiPkg?.default?.route;
const kvs = ForgeKvsPkg?.kvs || ForgeKvsPkg?.default?.kvs || ForgeKvsPkg?.default;

const resolver = new Resolver();

async function fetchJiraIssue(issueKey) {
  const fields = "summary,description,status,assignee,priority,labels,issuelinks,comment,project";
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fields}`, {
      headers: { Accept: "application/json" },
    });
  if (!res.ok) throw new Error(`Jira CAPA issue ${issueKey} lookup failed (${res.status})`);
  return res.json();
}

async function searchConfluenceSops(keywords = []) {
  if (!keywords.length) return [];
  const terms = keywords
    .slice(0, 4)
    .map((k) => `text ~ "${String(k).replace(/"/g, "")}"`)
    .join(" OR ");
  const cql = `type = page AND (${terms}) ORDER BY lastmodified DESC`;
  try {
    const res = await api
      .asUser()
      .requestConfluence(route`/wiki/rest/api/search?cql=${cql}&limit=6`, {
        headers: { Accept: "application/json" },
      });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || []).map((r) => ({
      id: r.content?.id || "",
      title: r.content?.title || r.title || "Confluence SOP",
      space: r.content?.space?.name || r.resultGlobalContainer?.title || "Quality Docs",
      url: r.url ? `/wiki${r.url}` : "",
      lastModified: r.lastModified || "",
    }));
  } catch {
    return [];
  }
}

async function loadAttestation(issueKey) {
  try {
    return (await kvs.get(`medcapa:attest:${issueKey}`)) || null;
  } catch {
    return null;
  }
}

async function getCurrentAuditorName() {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/myself`);
    if (res.ok) {
      const me = await res.json();
      return me.displayName || "QA Reviewer";
    }
  } catch {
    // ignore
  }
  return "QA Reviewer";
}

async function inspectSingleCapa(issueKey) {
  const issue = await fetchJiraIssue(issueKey);
  const keywords = buildSopKeywords(issue.fields?.summary, issue.fields?.labels);
  const [confluenceDocs, attestationRecord] = await Promise.all([
    searchConfluenceSops(keywords),
    loadAttestation(issueKey),
  ]);
  return evaluateCapaCompliance({ issue, confluenceDocs, attestationRecord });
}

async function auditQualityProject(projectKey) {
  const jql = `project = "${String(projectKey).replace(/"/g, "")}" ORDER BY updated DESC`;
  const res = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/search/jql?jql=${jql}&maxResults=25&fields=summary,description,status,assignee,priority,labels,issuelinks,comment,project`,
      { headers: { Accept: "application/json" } }
    );
  if (!res.ok) throw new Error(`Jira quality project ${projectKey} query failed (${res.status})`);
  const issues = (await res.json()).issues || [];
  const audits = [];
  for (const issue of issues) {
    const keywords = buildSopKeywords(issue.fields?.summary, issue.fields?.labels);
    const [confluenceDocs, attestationRecord] = await Promise.all([
      searchConfluenceSops(keywords),
      loadAttestation(issue.key),
    ]);
    audits.push(evaluateCapaCompliance({ issue, confluenceDocs, attestationRecord }));
  }
  return { projectKey, summary: buildQualityQueueSummary(audits), records: audits };
}

// Custom UI Resolvers
resolver.define("getCapaAudit", async ({ payload, context }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  if (!issueKey) throw new Error("Missing Jira issueKey in panel context.");
  return inspectSingleCapa(issueKey);
});

resolver.define("getQualityQueue", async ({ payload, context }) => {
  const projectKey = payload?.projectKey || context?.extension?.project?.key;
  if (!projectKey) throw new Error("Missing Jira projectKey in console context.");
  return auditQualityProject(projectKey);
});

resolver.define("toggleAttestation", async ({ payload, context }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const field = String(payload?.field || "");
  if (!issueKey) throw new Error("Missing Jira issueKey.");
  const existing = (await loadAttestation(issueKey)) || {};
  const actor = await getCurrentAuditorName();
  const updated = {
    qaSigned: field === "qa" ? !existing.qaSigned : Boolean(existing.qaSigned),
    raSigned: field === "ra" ? !existing.raSigned : Boolean(existing.raSigned),
    effectivenessVerified:
      field === "effectiveness" ? !existing.effectivenessVerified : Boolean(existing.effectivenessVerified),
    updatedBy: actor,
    updatedAt: new Date().toISOString(),
  };
  await kvs.set(`medcapa:attest:${issueKey}`, updated);
  return inspectSingleCapa(issueKey);
});

resolver.define("postGxpDossier", async ({ payload, context }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const auditorNote = String(payload?.auditorNote || "").trim();
  const audit = await inspectSingleCapa(issueKey);
  const body = buildGxpDossierAdf(audit, auditorNote);
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ body }),
  });
  if (!res.ok) throw new Error(`Failed to post GxP dossier (${res.status})`);
  await kvs.set(`medcapa:lastdossier:${issueKey}`, {
    verdict: audit.verdict,
    score: audit.score,
    filedAt: new Date().toISOString(),
  });
  return { ok: true, verdict: audit.verdict, score: audit.score };
});

resolver.define("publishInspectionBrief", async ({ payload, context }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const audit = await inspectSingleCapa(issueKey);
  const spacesRes = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=5`, {
    headers: { Accept: "application/json" },
  });
  if (!spacesRes.ok) throw new Error(`Confluence space lookup failed (${spacesRes.status})`);
  const spaces = (await spacesRes.json()).results || [];
  if (!spaces.length) throw new Error("No Confluence space available.");
  const title = `MedCAPA GxP Inspection Brief — ${audit.issueKey} (${new Date().toISOString().slice(0, 16).replace("T", " ")})`;
  const createRes = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      spaceId: spaces[0].id,
      status: "current",
      title,
      body: { representation: "storage", value: buildConfluenceInspectionHtml(audit) },
    }),
  });
  if (!createRes.ok) throw new Error(`Confluence inspection brief creation failed (${createRes.status})`);
  const page = await createRes.json();
  return { ok: true, title: page.title, pageId: page.id, url: page._links?.webui ? `/wiki${page._links.webui}` : "" };
});

export const handler = resolver.getDefinitions();

// Rovo Agent & Atlassian MCP Tool Actions
export async function inspectCapaAction(payload) {
  const issueKey = String(payload?.issueKey || "").trim().toUpperCase();
  if (!issueKey) return { error: "issueKey is required (e.g. CAPA-1)." };
  return inspectSingleCapa(issueKey);
}

export async function auditQualityAction(payload) {
  const projectKey = String(payload?.projectKey || "").trim().toUpperCase();
  if (!projectKey) return { error: "projectKey is required (e.g. CAPA)." };
  return auditQualityProject(projectKey);
}

export async function locateSopAction(payload) {
  const query = String(payload?.query || "").trim();
  if (!query) return { error: "query is required." };
  const keywords = buildSopKeywords(query, [query]);
  const docs = await searchConfluenceSops(keywords.length ? keywords : [query]);
  return { query, count: docs.length, documents: docs };
}

export async function fileMemoAction(payload) {
  const issueKey = String(payload?.issueKey || "").trim().toUpperCase();
  if (!issueKey) return { error: "issueKey is required." };
  const audit = await inspectSingleCapa(issueKey);
  const body = buildGxpDossierAdf(audit, String(payload?.auditorNote || ""));
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ body }),
  });
  if (!res.ok) return { error: `Failed to file GxP dossier (${res.status})` };
  return { ok: true, issueKey, verdict: audit.verdict, score: audit.score };
}
