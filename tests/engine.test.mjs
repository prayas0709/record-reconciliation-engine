import test from "node:test";
import assert from "node:assert/strict";
import { matchRows, evaluate, parseCsv, nameSim, emailSim, phoneSim, scorePair } from "../assets/engine.js";

test("names match across common CRM variants", () => {
  assert.equal(nameSim("Kabir Moreau", "Kabir Moreau"), 1);
  assert.ok(nameSim("Kabir Moreau", "Moreau Kabir") > 0.95);
  assert.ok(nameSim("Kabir Moreau", "K. Moreau") > 0.4);
  assert.ok(nameSim("Kabir Moreau", "Ananya Reddy") < 0.35);
});

test("emails match on local part even when the domain changes", () => {
  assert.equal(emailSim("a.b1@gmail.com", "a.b1@gmail.com"), 1);
  assert.ok(emailSim("a.b1@gmail.com", "a.b1+old@company.co") > 0.7);
  assert.ok(emailSim("a.b1@gmail.com", "x.y9@gmail.com") < 0.4);
});

test("phone matching ignores formatting", () => {
  assert.equal(phoneSim("+91 98450 12345", "98450-12345"), 1);
  assert.equal(phoneSim("(98450) 12345", "098450 12345"), 1);
  assert.equal(phoneSim("9845012345", "9845099999"), 0);
});

test("an exact email is enough to clear the auto threshold on its own", () => {
  const { score } = scorePair(
    { name: "Rohan Nair", email: "rohan.nair7@gmail.com", phone: "9845011111", company: "Kestrel Labs", city: "Pune", arr: 9600 },
    { name: "R. Nair", email: "rohan.nair7@gmail.com", phone: "9845099999", company: "Kestrel Labs", city: "Pune", arr: 9600 },
  );
  assert.ok(score >= 0.9, `expected >= 0.9, got ${score}`);
});

test("matching is one-to-one and flags the ambiguous middle band", () => {
  const source = [
    { id: "S1", name: "Meera Iyer", email: "meera@x.com", phone: "9000000001", company: "Helios", city: "Pune", arr: 4800 },
    { id: "S2", name: "Tom Larsen", email: "tom@y.com", phone: "9000000002", company: "Orbit", city: "Austin", arr: 9600 },
  ];
  const target = [
    { id: "T1", name: "Meera Iyer", email: "meera@x.com", phone: "9000000001", company: "Helios", city: "Pune", arr: 4800 },
    { id: "T2", name: "Tom Larsen", email: "tom+old@y.com", phone: "9000000099", company: "Orbit", city: "Austin", arr: 9600 },
  ];
  const result = matchRows(source, target);
  assert.equal(result.pairs.length, 2);
  assert.equal(result.pairs[0].status, "auto");
  assert.equal(result.pairs[1].status, "review");
  assert.equal(new Set(result.pairs.map((p) => p.targetId)).size, 2);
});

test("evaluate scores only the automatic pairs", () => {
  const result = { pairs: [
    { sourceId: "S1", targetId: "T1", status: "auto" },
    { sourceId: "S2", targetId: "T9", status: "auto" },
    { sourceId: "S3", targetId: "T3", status: "review" },
  ] };
  const truth = [{ source_id: "S1", target_id: "T1" }, { source_id: "S2", target_id: "T2" }, { source_id: "S3", target_id: "T3" }];
  const m = evaluate(result, truth);
  assert.equal(m.correct, 1);
  assert.equal(m.wrong, 1);
  assert.equal(m.precision, 50);
  assert.equal(m.recall, 33.3);
  assert.equal(m.recallIncludingReview, 66.7);
});

test("csv parser keeps quoted commas and escaped quotes", () => {
  const rows = parseCsv('id,name,note\r\n1,"Iyer, Meera","said ""hi"""\r\n');
  assert.deepEqual(rows, [{ id: "1", name: "Iyer, Meera", note: 'said "hi"' }]);
});
