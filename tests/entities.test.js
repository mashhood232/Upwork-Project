// Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../extension/entities.js");

const A = require("./fixtures/client-a.json").items; // real phrasing, names replaced
const B = require("./fixtures/client-b.json").items; // synthetic edge cases

const person = (res, name) => res.people.find((p) => p.name.split(" ")[0] === name);
const company = (res, name) => res.companies.find((c) => c.name.toLowerCase() === name.toLowerCase());

test("A: repeated first name across freelancers is a strong lead", () => {
  const r = analyze(A);
  const dana = person(r, "Dana");
  assert.ok(dana, "Dana found");
  assert.equal(dana.confidence, "strong");
  assert.equal(dana.freelancers, 7); // 8 reviews, but Freelancer M wrote two: counted once
  assert.equal(r.people[0].name, "Dana");
  assert.match(r.verdict, /^Likely contact: Dana/);
  assert.equal(r.stats.reviewsUsed, 18);
});

test("A: no false people from ordinary capitalised words", () => {
  const r = analyze(A);
  const names = r.people.map((p) => p.name);
  for (const bad of ["Great", "Client", "Upwork", "Very", "Good", "Ended", "Thanks", "Hoping", "Simply", "GO"]) {
    assert.ok(!names.includes(bad), `${bad} should not be a person`);
  }
  assert.equal(names.length, 1, `only Dana expected, got ${names.join(", ")}`);
});

test("A: company from review and website from job title are weak", () => {
  const r = analyze(A);
  const co = company(r, "BrightCoach-HarborGroup");
  assert.ok(co, "company found");
  assert.equal(co.confidence, "weak");
  const site = company(r, "vineyardkit.com");
  assert.ok(site, "job-title website found");
  assert.deepEqual(site.kinds, ["job-title"]);
});

test("A: client's feedback about freelancers is never used", () => {
  const r = analyze(A);
  assert.ok(!r.people.some((p) => p.name.startsWith("Freelancer")));
});

test("B: two contacts, roles and company", () => {
  const r = analyze(B);
  const john = person(r, "John");
  const sarah = person(r, "Sarah");
  assert.equal(john.confidence, "strong"); // Mike, Leo, Priya
  assert.equal(john.freelancers, 3);
  assert.equal(sarah.freelancers, 2); // Ana (twice) + Tom; Kim's duplicate skipped
  assert.equal(sarah.confidence, "possible");
  assert.ok(sarah.roleHints.includes("project manager"));
  const acme = company(r, "Acme Media");
  assert.ok(acme);
  assert.equal(acme.sources, 2);
  assert.equal(acme.confidence, "possible");
  assert.equal(r.stats.duplicatesSkipped, 1);
  assert.deepEqual(r.people.map((p) => p.name).sort(), ["John", "Sarah"], "company words are not people");
});

test("a person whose name also starts a company stays a person", () => {
  const items = ["A B.", "C D.", "E F."].map((f, i) => ({
    freelancer: f, period: "Jan 2026", title: "t" + i,
    feedbackToClient: { rating: 5, text: i ? "John was great to work with." : "Working with John at John Smith Consulting was easy." },
  }));
  const r = analyze(items);
  assert.equal(person(r, "John").freelancers, 3);
  assert.ok(company(r, "John Smith Consulting"));
});

test("B: freelancer naming themself and freelancer-side text are ignored", () => {
  const r = analyze(B);
  assert.ok(!person(r, "Mike"));
  assert.ok(!person(r, "Zoe"));
  assert.ok(!r.companies.some((c) => /wordpress/i.test(c.name)));
});

test("same first name as a freelancer lowers confidence", () => {
  const items = ["Ann B.", "Cal D.", "Eve F."].map((f, i) => ({
    freelancer: f, period: "Jan 2026", title: "t" + i,
    feedbackToClient: { rating: 5, text: "Great working with Cal, very clear." },
  }));
  const r = analyze(items);
  const cal = person(r, "Cal");
  // Cal D. names himself (skipped), so 2 freelancers -> possible, then downgraded.
  assert.equal(cal.freelancers, 2);
  assert.equal(cal.confidence, "weak");
  assert.ok(cal.notes.some((n) => /same first name/.test(n)));
});

// ---- regressions from 22 real client histories (2026-12-13), names replaced ----
const mk = (texts) =>
  texts.map((t, i) => ({
    freelancer: `Free${String.fromCharCode(65 + i)} X.`, period: "Jan 2025 - Feb 2025", title: "job " + i,
    feedbackToClient: { rating: 5, text: t },
  }));

test("real-world: common sentence-start words are not people", () => {
  const r = analyze(mk([
    "Payment was prompt, and the entire process was smooth.",
    "Work was interesting. Expectations clearly outlined.",
    "It's been a pleasure. It's great to work here.",
    "Closing Contract On Non Payment Despite of Couple of reminders.",
    "Very Nice and Professional Client, Clear Requirements. Ended Contract Because Hiring Me For New Job.",
  ]));
  assert.deepEqual(r.people.map((p) => p.name), []);
});

test("real-world: 'X is a nice place to work' is a company", () => {
  const r = analyze(mk(["Birchwood is a nice place to work for. The work culture is top-notch."]));
  assert.ok(!person(r, "Birchwood"));
  assert.ok(company(r, "Birchwood"));
});

test("real-world: agency sign-off is a company, not a person", () => {
  const r = analyze(mk(Array(4).fill("Thank you for working with Clever Coders!").map((t, i) => t + " ".repeat(i))));
  assert.ok(!r.people.some((p) => /Clever/.test(p.name)));
});

test("real-world: full name kept together, Spanish cue, and PM found", () => {
  const r = analyze(mk([
    "Interacting directly with Rafa and his close team was a unique experience.",
    "I really enjoyed working with her and Rafa Montoya. I would love more projects with Lina in the future!",
    "Excelente experiencia trabajando de forma directa con Rafa Montoya y su equipo.",
    "Lina is a great manager to work with.",
  ]));
  const rafa = person(r, "Rafa");
  assert.equal(rafa.name, "Rafa Montoya");
  assert.equal(rafa.freelancers, 3);
  assert.equal(rafa.confidence, "strong");
  assert.ok(!person(r, "Montoya"));
  assert.ok(person(r, "Lina"));
});

test("real-world: nickname and full name merge", () => {
  const r = analyze(mk(["Great working with Alex.", "Working with Alexander was great.", "Alexander is a great client."]));
  assert.equal(r.people.length, 1);
  assert.equal(r.people[0].name, "Alexander");
  assert.equal(r.people[0].freelancers, 3);
});

test("real-world: generic org words and tool sites are not companies", () => {
  const items = mk(["He is the owner of a tiny Digital Agency.", "Thanks for the work on UpWork."]);
  items[0].title = "Automation with Make.com and Zapier";
  const r = analyze(items);
  assert.deepEqual(r.companies.map((c) => c.name), []);
});

test("real-world: many mentions survive a freelancer with the same first name", () => {
  const items = mk(Array.from({ length: 6 }, (_, i) => `Working with Evie was great ${i}.`));
  items.push({ freelancer: "Evie C.", period: "Jan 2025", title: "x", feedbackToClient: null });
  const r = analyze(items);
  assert.equal(person(r, "Evie").confidence, "strong");
});

test("no written feedback gives an honest verdict", () => {
  const r = analyze([{ freelancer: "X Y.", feedbackToClient: { rating: 5, text: null } }]);
  assert.equal(r.people.length, 0);
  assert.match(r.verdict, /No written feedback/);
  assert.deepEqual(analyze(undefined).people, []);
});
