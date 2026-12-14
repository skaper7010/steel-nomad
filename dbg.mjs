import { runMatch, makeHouseBot, rulesFor } from "./arena-sim.mjs";
const mod = await import("./controller-steelnomad.js");
const mine = globalThis.controller;
const ref = {};
for (const seed of [2027808452, 2654435761]) for (const side of [0,1]) {
  const wrapped = { draft: mine.draft, hello: mine.hello, tick: o => mine.tick(o) };
  const house = makeHouseBot({ style: "holder", seed: 7 });
  const a = side === 0 ? wrapped : house, b = side === 0 ? house : wrapped;
  runMatch(seed, a, b, { rules: rulesFor("s3"), onTick: (st, ev) => {
    for (const e of ev) if (e.kind === "refused" && e.side === side) {
      const k = `${e.part||"?"}:${e.reason||"?"}`;
      ref[k] = (ref[k]||0)+1;
    }
  }});
}
console.log(JSON.stringify(ref, null, 1));
