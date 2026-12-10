import { matchRows, evaluate, parseCsv, scorePair } from "./engine.js";

const state = {
  source: [],
  target: [],
  truth: null,
  result: null,
  metrics: null,
  filter: "all",
  search: "",
  selected: null,
  decisions: new Map(), // sourceId -> "confirmed" | "rejected"
  auto: 0.86,
  review: 0.4,
};

const $ = (sel) => document.querySelector(sel);
const pct = (n) => `${Math.round(n * 100)}%`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function statusOf(entry) {
  const decision = entry.kind === "pair" ? state.decisions.get(entry.sourceId) : null;
  if (decision) return decision;
  if (entry.kind === "pair") return entry.status;
  return "unmatched";
}

function entries() {
  const rows = [];
  for (const p of state.result.pairs) {
    rows.push({
      kind: "pair",
      sourceId: p.sourceId,
      targetId: p.targetId,
      score: p.score,
      status: p.status,
      diffs: p.diffs,
      signals: p.signals,
      source: p.source,
      target: p.target,
    });
  }
  for (const s of state.result.unmatchedSource) rows.push({ kind: "source-only", sourceId: s.id, source: s });
  for (const t of state.result.unmatchedTarget) rows.push({ kind: "target-only", targetId: t.id, target: t });
  return rows;
}

function matchesSearch(entry, q) {
  if (!q) return true;
  const hay = [entry.source, entry.target]
    .filter(Boolean)
    .map((r) => [r.id, r.name, r.email, r.phone, r.company, r.city].join(" "))
    .join(" ")
    .toLowerCase();
  return hay.includes(q.toLowerCase());
}

function visible(rows) {
  const q = state.search.trim();
  return rows.filter((entry) => {
    if (!matchesSearch(entry, q)) return false;
    if (state.filter === "all") return true;
    if (state.filter === "unmatched") return entry.kind !== "pair";
    return entry.kind === "pair" && statusOf(entry) === state.filter;
  });
}

function counts(rows) {
  return {
    all: rows.length,
    auto: rows.filter((r) => r.kind === "pair" && statusOf(r) === "auto").length,
    review: rows.filter((r) => r.kind === "pair" && statusOf(r) === "review").length,
    unmatched: rows.filter((r) => r.kind !== "pair").length,
  };
}

function renderKpis() {
  const m = state.metrics;
  const rows = entries();
  const c = counts(rows);
  const decided = state.decisions.size;
  const kpis = [
    { label: "Records", value: `${state.source.length} → ${state.target.length}`, sub: "old CRM to new CRM", cls: "" },
    { label: "Auto-matched", value: c.auto, sub: `${m.precision}% precision against ground truth`, cls: "good" },
    { label: "Needs review", value: c.review, sub: "confidence below the threshold", cls: "warn" },
    { label: "Left unmatched", value: c.unmatched, sub: "refused to guess", cls: "" },
    { label: "F1 score", value: m.f1, sub: `recall ${m.recall}% · with review ${m.recallIncludingReview}%`, cls: "" },
  ];
  $("#kpis").innerHTML = kpis
    .map(
      (k) => `<div class="kpi ${k.cls}"><div class="label">${k.label}</div>
        <div class="value">${k.value}</div><div class="sub">${k.sub}</div></div>`,
    )
    .join("");
  if (decided) {
    $("#kpis").insertAdjacentHTML(
      "beforeend",
      `<div class="kpi"><div class="label">Decisions</div><div class="value">${decided}</div>
       <div class="sub">${[...state.decisions.values()].filter((v) => v === "confirmed").length} confirmed · ${[...state.decisions.values()].filter((v) => v === "rejected").length} rejected</div></div>`,
    );
  }
}

function renderTabs() {
  const c = counts(entries());
  const tabs = [
    ["all", "All", c.all],
    ["auto", "Auto-matched", c.auto],
    ["review", "Needs review", c.review],
    ["unmatched", "Unmatched", c.unmatched],
  ];
  $("#tabs").innerHTML = tabs
    .map(
      ([key, label, n]) =>
        `<button class="tab" role="tab" data-filter="${key}" aria-selected="${state.filter === key}">${label}<span class="count">${n}</span></button>`,
    )
    .join("");
}

function scoreColor(score) {
  if (score >= state.auto) return "var(--green)";
  if (score >= state.review) return "var(--amber)";
  return "var(--muted)";
}

function renderRows() {
  const rows = visible(entries());
  const tbody = $("#rows");
  if (!rows.length) {
    tbody.innerHTML = "";
    $("#empty").hidden = false;
    return;
  }
  $("#empty").hidden = true;
  tbody.innerHTML = rows
    .map((entry) => {
      const status = statusOf(entry);
      const pill = `<span class="pill ${status}">${status === "auto" ? "Matched" : status === "review" ? "Review" : status === "confirmed" ? "Confirmed" : status === "rejected" ? "Rejected" : "Unmatched"}</span>`;
      const left = entry.source
        ? `<span class="cell-name">${esc(entry.source.name)}</span><span class="cell-meta">${esc(entry.source.id)} · ${esc(entry.source.email)}</span>`
        : `<span class="cell-meta">no old-CRM record</span>`;
      const right = entry.target
        ? `<span class="cell-name">${esc(entry.target.name)}</span><span class="cell-meta">${esc(entry.target.id)} · ${esc(entry.target.company)}</span>`
        : `<span class="cell-meta">no new-CRM record</span>`;
      const scoreCell =
        entry.kind === "pair"
          ? `<span class="score">${entry.score.toFixed(2)}</span>
             <div class="bar"><span style="width:${pct(entry.score)};background:${scoreColor(entry.score)}"></span></div>`
          : `<span class="score" style="color:var(--muted)">-</span><div class="bar"><span style="width:0"></span></div>`;
      const diffCell = entry.kind === "pair" ? `<span class="diffcount">${entry.diffs.length || "none"}</span>` : `<span class="diffcount">-</span>`;
      const key = entry.sourceId || `t:${entry.targetId}`;
      const selected = state.selected === key ? " class=\"selected\"" : "";
      return `<tr data-key="${esc(key)}"${selected}>
        <td>${pill}</td><td>${left}</td><td>${right}</td><td>${scoreCell}</td><td>${diffCell}</td>
      </tr>`;
    })
    .join("");
}

function signalRow(label, value) {
  return `<div class="signal"><span>${label}</span>
    <span class="track"><span style="width:${pct(value)}"></span></span>
    <span class="num">${value.toFixed(2)}</span></div>`;
}

function renderDetail() {
  const el = $("#detail");
  const rows = entries();
  const entry = rows.find((r) => (r.sourceId || `t:${r.targetId}`) === state.selected);
  if (!entry) {
    el.innerHTML = `<h2>Pick a record</h2>
      <p class="hint">Every row shows what the matcher decided and why. Select one to see the score breakdown, the fields that changed, and to confirm or reject the pairing.</p>
      <h3>What the bands mean</h3>
      <div class="signal"><span>Auto</span><span class="track"><span style="width:100%"></span></span><span class="num">≥ ${state.auto.toFixed(2)}</span></div>
      <div class="signal"><span>Review</span><span class="track"><span style="width:60%"></span></span><span class="num">≥ ${state.review.toFixed(2)}</span></div>
      <div class="signal"><span>Unmatched</span><span class="track"><span style="width:22%"></span></span><span class="num">&lt;</span></div>`;
    return;
  }

  if (entry.kind === "pair") {
    const status = statusOf(entry);
    const diffs = entry.diffs.length
      ? `<table class="diffs">${entry.diffs
          .map((d) => `<tr><td class="field">${esc(d.field)}</td><td><span class="old">${esc(d.source)}</span><br /><span class="new">${esc(d.target)}</span></td></tr>`)
          .join("")}</table>`
      : `<p class="hint">No field changed. This pair is a clean match.</p>`;
    el.innerHTML = `
      <h2>${esc(entry.source.name)}</h2>
      <p class="hint">${esc(entry.source.id)} matched to ${esc(entry.target.id)} · confidence ${entry.score.toFixed(2)}</p>
      <h3>Score breakdown</h3>
      ${signalRow("Email", entry.signals.email)}
      ${signalRow("Name", entry.signals.name)}
      ${signalRow("Phone", entry.signals.phone)}
      ${signalRow("Company", entry.signals.company)}
      ${signalRow("City", entry.signals.city)}
      ${signalRow("Value", entry.signals.arr)}
      <h3>Fields that changed in the migration</h3>
      ${diffs}
      <div class="actions">
        <button class="btn primary" data-decision="confirmed" data-key="${esc(entry.sourceId)}">Confirm match</button>
        <button class="btn danger" data-decision="rejected" data-key="${esc(entry.sourceId)}">Reject</button>
      </div>
      <p class="hint" style="margin-top:12px">Status: <span class="pill ${status}">${status}</span></p>`;
    return;
  }

  const row = entry.source || entry.target;
  const side = entry.kind === "source-only" ? state.target : state.source;
  const suggestions = side
    .map((candidate) => ({ candidate, score: scorePair(row, candidate).score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .filter((s) => s.score > 0.25);
  el.innerHTML = `
    <h2>${esc(row.name)}</h2>
    <p class="hint">${esc(row.id)} · ${entry.kind === "source-only" ? "only in the old CRM" : "only in the new CRM"} · ${esc(row.company)}</p>
    <h3>Closest records on the other side</h3>
    ${
      suggestions.length
        ? suggestions
            .map(
              (s) =>
                `<div class="suggest"><span>${esc(s.candidate.name)}<br /><span class="cell-meta">${esc(s.candidate.id)} · ${esc(s.candidate.email)}</span></span><span>${s.score.toFixed(2)}</span></div>`,
            )
            .join("")
        : `<p class="hint">Nothing on the other side scores above 0.25. This record looks genuinely absent.</p>`
    }
    <p class="hint" style="margin-top:14px">Left unmatched on purpose: the matcher only reports what it can support.</p>`;
}

function render() {
  renderKpis();
  renderTabs();
  renderRows();
  renderDetail();
}

function runMatch() {
  state.result = matchRows(state.source, state.target, { autoThreshold: state.auto, reviewThreshold: state.review });
  state.metrics = state.truth ? evaluate(state.result, state.truth) : { precision: 0, recall: 0, recallIncludingReview: 0, f1: 0 };
}

function csvEscape(value) {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportCsv() {
  const lines = [["old_id", "new_id", "old_name", "new_name", "score", "status", "decision", "fields_changed"].join(",")];
  for (const entry of entries()) {
    const decision = entry.sourceId ? state.decisions.get(entry.sourceId) || "" : "";
    lines.push(
      [
        entry.sourceId || "",
        entry.targetId || "",
        entry.source?.name || "",
        entry.target?.name || "",
        entry.kind === "pair" ? entry.score.toFixed(3) : "",
        entry.kind === "pair" ? entry.status : "unmatched",
        decision,
        entry.kind === "pair" ? entry.diffs.map((d) => d.field).join(" ") : "",
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "matchpoint-decisions.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

async function boot() {
  const [srcCsv, tgtCsv, truth] = await Promise.all([
    fetch("data/source.csv").then((r) => r.text()),
    fetch("data/target.csv").then((r) => r.text()),
    fetch("data/truth.json").then((r) => r.json()).catch(() => null),
  ]);
  state.source = parseCsv(srcCsv);
  state.target = parseCsv(tgtCsv);
  state.truth = truth;
  $("#dataset").textContent = `${state.source.length} old records · ${state.target.length} new records · synthetic demo`;
  runMatch();
  // Open on a pair the matcher was unsure about: it is the part of the tool worth looking at.
  const firstReview = state.result.pairs.find((p) => p.status === "review") || state.result.pairs[0];
  state.selected = firstReview ? firstReview.sourceId : null;
  render();

  $("#tabs").addEventListener("click", (e) => {
    const tab = e.target.closest("[data-filter]");
    if (!tab) return;
    state.filter = tab.dataset.filter;
    render();
  });
  $("#rows").addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-key]");
    if (!tr) return;
    state.selected = tr.dataset.key;
    render();
  });
  $("#detail").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-decision]");
    if (!btn) return;
    state.decisions.set(btn.dataset.key, btn.dataset.decision);
    render();
  });
  $("#search").addEventListener("input", (e) => {
    state.search = e.target.value;
    render();
  });
  $("#threshold").addEventListener("input", (e) => {
    state.auto = Number(e.target.value);
    $("#thresholdOut").textContent = state.auto.toFixed(2);
    runMatch();
    render();
  });
  $("#export").addEventListener("click", exportCsv);
}

boot();
