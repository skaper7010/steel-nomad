import { runMatch, makeHouseBot, rulesFor } from "./arena-sim.mjs";
const mod = await import("./controller-steelnomad.js");
const mine = globalThis.controller;
console.log("draft fn type:", typeof mine.draft);
// capture the h passed to draft
const cap = {};
const wrapped = {
  draft(h) { cap.d = JSON.stringify({roster: h.draft?.roster, costs: h.draft?.costs, budget: h.draft?.budget}); const r = mine.draft(h); cap.r = JSON.stringify(r); return r; },
  hello: mine.hello, tick: o => mine.tick(o)
};
const house = makeHouseBot({ style: "holder", seed: 7 });
runMatch(2654435761, wrapped, house, { rules: rulesFor("s3") });
console.log("h.draft:", cap.d);
console.log("returned:", cap.r);
