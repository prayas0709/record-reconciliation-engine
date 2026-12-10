// Matchpoint matching engine.
// Pure functions only: the browser UI, the node CLI and the tests all import this file.

export const FIELDS = ["name", "email", "phone", "company", "city", "arr"];

const WEIGHTS = { email: 0.30, name: 0.28, phone: 0.14, company: 0.12, city: 0.08, arr: 0.08 };
const COMPANY_SUFFIX = /\b(inc|incorporated|llc|ltd|limited|pvt|private|corp|corporation|co|gmbh|plc|technologies|solutions|systems|labs|group)\b/g;

export function normEmail(value = "") {
  return String(value).trim().toLowerCase().replace(/\s+/g, "");
}

export function emailLocal(value = "") {
  return normEmail(value).split("@")[0].replace(/\+.*$/, "");
}

export function normPhone(value = "") {
  const digits = String(value).replace(/\D/g, "");
  return digits.slice(-10);
}

export function normName(value = "") {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\b(mr|mrs|ms|dr|prof)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normCompany(value = "") {
  return normName(value).replace(COMPANY_SUFFIX, " ").replace(/\s+/g, " ").trim();
}

// Trigram sets are the hot path: every pair touches six of them, so they are cached
// per string. A 500 x 400 demo drops from ~2.5s to ~0.4s.
const triCache = new Map();
function trigrams(text) {
  const cached = triCache.get(text);
  if (cached) return cached;
  const padded = `  ${text} `;
  const out = new Set();
  for (let i = 0; i < padded.length - 2; i += 1) out.add(padded.slice(i, i + 3));
  if (triCache.size < 50000) triCache.set(text, out);
  return out;
}

export function trigramSim(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = trigrams(a);
  const B = trigrams(b);
  let shared = 0;
  for (const t of A) if (B.has(t)) shared += 1;
  return (2 * shared) / (A.size + B.size);
}

export function tokenSim(a, b) {
  if (!a || !b) return 0;
  const A = new Set(a.split(" ").filter(Boolean));
  const B = new Set(b.split(" ").filter(Boolean));
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const t of A) if (B.has(t)) shared += 1;
  return shared / (A.size + B.size - shared); // Jaccard
}

export function nameSim(a, b) {
  const na = normName(a);
  const nb = normName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const sortedA = na.split(" ").sort().join(" ");
  const sortedB = nb.split(" ").sort().join(" ");
  if (sortedA === sortedB) return 0.98; // "Moreau Kabir" vs "Kabir Moreau"
  return 0.55 * trigramSim(na, nb) + 0.45 * tokenSim(na, nb);
}

export function emailSim(a, b) {
  const ea = normEmail(a);
  const eb = normEmail(b);
  if (!ea || !eb) return 0;
  if (ea === eb) return 1;
  const la = emailLocal(ea);
  const lb = emailLocal(eb);
  if (la === lb) return 0.72; // same person, new domain or plus-address
  return 0.9 * trigramSim(la, lb);
}

export function phoneSim(a, b) {
  const pa = normPhone(a);
  const pb = normPhone(b);
  if (!pa || !pb) return 0;
  if (pa === pb) return 1;
  if (pa.slice(-7) === pb.slice(-7)) return 0.8;
  return 0;
}

export function arrSim(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isFinite(na) || !Number.isFinite(nb) || !na || !nb) return 0;
  if (na === nb) return 1;
  const delta = Math.abs(na - nb) / Math.max(na, nb);
  return delta <= 0.25 ? 0.6 : 0;
}

export function scorePair(source, target) {
  const signals = {
    email: emailSim(source.email, target.email),
    name: nameSim(source.name, target.name),
    phone: phoneSim(source.phone, target.phone),
    company: trigramSim(normCompany(source.company), normCompany(target.company)),
    city: normName(source.city) === normName(target.city) ? 1 : 0,
    arr: arrSim(source.arr, target.arr),
  };
  let weight = 0;
  let total = 0;
  for (const [key, w] of Object.entries(WEIGHTS)) {
    weight += w;
    total += w * signals[key];
  }
  let score = total / weight;
  // A shared unique identifier is stronger evidence than a pile of soft matches.
  if (signals.email === 1) score = Math.max(score, 0.97);
  if (signals.phone === 1) score = Math.max(score, 0.9);
  if (signals.email === 1 && signals.name > 0.8) score = 1;
  return { score: Math.round(score * 1000) / 1000, signals };
}

export function fieldDiffs(source, target) {
  const norm = { name: normName, email: normEmail, phone: normPhone, company: normCompany, city: normName, arr: (v) => String(Number(v) || 0) };
  return FIELDS.filter((f) => norm[f](source[f]) !== norm[f](target[f])).map((field) => ({
    field,
    source: source[field],
    target: target[field],
  }));
}

/**
 * Pair every source row with at most one target row.
 * Greedy highest-score-first assignment, which is what migration tools do in practice:
 * cheap, explainable, and it never lets one row absorb two records.
 */
export function matchRows(sourceRows, targetRows, options = {}) {
  const auto = options.autoThreshold ?? 0.86;
  const review = options.reviewThreshold ?? 0.6;
  const candidates = [];

  for (const s of sourceRows) {
    for (const t of targetRows) {
      const { score, signals } = scorePair(s, t);
      if (score >= review) candidates.push({ sourceId: s.id, targetId: t.id, score, signals, source: s, target: t });
    }
  }
  candidates.sort((a, b) => b.score - a.score || String(a.sourceId).localeCompare(String(b.sourceId)));

  const takenSource = new Set();
  const takenTarget = new Set();
  const pairs = [];
  for (const c of candidates) {
    if (takenSource.has(c.sourceId) || takenTarget.has(c.targetId)) continue;
    takenSource.add(c.sourceId);
    takenTarget.add(c.targetId);
    pairs.push({
      sourceId: c.sourceId,
      targetId: c.targetId,
      score: c.score,
      signals: c.signals,
      status: c.score >= auto ? "auto" : "review",
      diffs: fieldDiffs(c.source, c.target),
      source: c.source,
      target: c.target,
    });
  }

  return {
    pairs,
    unmatchedSource: sourceRows.filter((r) => !takenSource.has(r.id)),
    unmatchedTarget: targetRows.filter((r) => !takenTarget.has(r.id)),
  };
}

/** Precision/recall against a known pairing, scored on the pairs the tool matched itself. */
export function evaluate(result, truth) {
  const expected = new Map(truth.map((t) => [t.source_id, t.target_id]));
  const matched = result.pairs;
  const autoPairs = matched.filter((p) => p.status === "auto");
  const correct = autoPairs.filter((p) => expected.get(p.sourceId) === p.targetId).length;
  const wrong = autoPairs.length - correct;
  const totalExpected = expected.size;
  const caught = matched.filter((p) => expected.get(p.sourceId) === p.targetId).length;
  const precision = autoPairs.length ? correct / autoPairs.length : 0;
  const recall = totalExpected ? correct / totalExpected : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    autoMatched: autoPairs.length,
    review: matched.length - autoPairs.length,
    correct,
    wrong,
    missed: totalExpected - caught,
    precision: Math.round(precision * 1000) / 10,
    recall: Math.round(recall * 1000) / 10,
    f1: Math.round(f1 * 1000) / 10,
    recallIncludingReview: Math.round((caught / totalExpected) * 1000) / 10,
  };
}

/** Minimal RFC4180-ish CSV parser. Handles quotes, commas and CRLF. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (ch !== "\r") cell += ch;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}
