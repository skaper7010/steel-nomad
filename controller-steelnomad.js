// SteelNomad v2 — battle.training Armor controller (s3-aware)
// Draft: missile(4) + mbt(4) + drone(2) + scout(2) = 12 points
// v2: sticky objective assignment, defend-when-leading, stand-inside-radius,
//     weapons gated on canMove, calmer drone.

const FP = 65536;
const FULL = 4096;

let rules, map, side;
const mem = { contacts: new Map(), assign: new Map(), tick: 0 };

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

function distT(ax, ay, bx, by) { const dx = (bx - ax) / FP, dy = (by - ay) / FP; return Math.sqrt(dx * dx + dy * dy); }
function angleTo(ax, ay, bx, by) { return Math.round((Math.atan2(by - ay, bx - ax) / (2 * Math.PI)) * FULL) & (FULL - 1); }
function angDiff(a, b) { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; }
function passable(x, y) {
  const tx = Math.floor(x / FP), ty = Math.floor(y / FP);
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
  return (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? 0) > 0;
}
function clearAhead(x, y, a) {
  const rad = (a / FULL) * 2 * Math.PI, cx = Math.cos(rad), cy = Math.sin(rad);
  return passable(x + cx * FP * 1.5, y + cy * FP * 1.5) && passable(x + cx * FP * 3, y + cy * FP * 3);
}
function steerTowards(u, goal, speedFrac) {
  // already at the goal: hold position (angleTo(same point) is 0 = east — never steer "towards yourself")
  if (distT(u.x, u.y, goal[0], goal[1]) < 0.3) return { throttle: 0, steer: 0 };
  let want = angleTo(u.x, u.y, goal[0], goal[1]);
  const offsets = [0, 205, -205, 410, -410, 683, -683, 1024, -1024, 1365, -1365, 2048, -2048];
  let picked = false;
  for (const off of offsets) {
    const a = (want + off) & (FULL - 1);
    if (clearAhead(u.x, u.y, a)) { want = a; picked = true; break; }
  }
  if (!picked) return { throttle: -Math.round(FP * 0.6), steer: FP };
  const d = angDiff(u.heading, want);
  const spec = rules.units[u.kind];
  const steer = clampInt((d / (spec.turnRate || 128)) * FP, -FP, FP);
  const throttle = Math.abs(d) > 683 ? Math.round(FP * 0.25) : Math.round(FP * speedFrac);
  return { throttle, steer };
}
function segDist(px, py, ax, ay, bx, by) {
  const vx = (bx - ax) / FP, vy = (by - ay) / FP;
  const wx = (px - ax) / FP, wy = (py - ay) / FP;
  const L2 = vx * vx + vy * vy;
  let t = L2 > 0 ? (wx * vx + wy * vy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = wx - t * vx, dy = wy - t * vy;
  return Math.sqrt(dx * dx + dy * dy);
}
function friendlyInLine(o, u, tx, ty, pad) {
  for (const f of o.units) {
    if (!f.alive || f.id === u.id) continue;
    if (segDist(f.x, f.y, u.x, u.y, tx, ty) < pad) return true;
  }
  return false;
}
function kindValue(k) {
  return { scout: 1, drone: 2, engineer: 3, apc: 4, missile: 5, artillery: 5, mbt: 5 }[k] ?? 3;
}
// point on the circle of objective ob towards u, so the unit parks just inside
function objPoint(ob, u) {
  const d = distT(u.x, u.y, ob.x, ob.y);
  const r = (ob.radius / FP) * 0.6;
  if (d <= r) return [u.x, u.y];
  const t = r / d;
  return [Math.round(u.x + (ob.x - u.x) * t), Math.round(u.y + (ob.y - u.y) * t)];
}

globalThis.controller = {
  draft(h) {
    const d = h.draft;
    if (!d) return undefined;
    const pick = ["missile","mbt","drone","scout"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },

  hello(h) {
    rules = h.rules; map = h.map; side = h.side;
    mem.contacts = new Map(); mem.assign = new Map();
  },

  tick(o) {
    mem.tick = o.tick;
    for (const c of o.contacts) {
      mem.contacts.set(c.id, { x: c.x, y: c.y, tick: o.tick, kind: c.kind, hpFrac: c.hpFrac, heading: c.heading, speed: c.speed });
    }
    for (const [id, m] of mem.contacts) if (o.tick - m.tick > 300) mem.contacts.delete(id);

    let focus = null, fscore = -1;
    for (const c of o.contacts) {
      const s = kindValue(c.kind) * (0.5 + c.hpFrac / 65536);
      if (s > fscore) { fscore = s; focus = c; }
    }

    // game mode: leading/even => hold what we have; losing => push
    const us = o.score[side], them = o.score[1 - side];
    const leading = us >= them;

    const orders = [];
    for (const u of o.units) {
      if (!u.alive) continue;
      const spec = rules.units[u.kind];
      const order = { id: u.id };
      const maxR = spec.gun && spec.gun.maxRange ? spec.gun.maxRange / FP : 0;

      let near = null, nd = Infinity;
      for (const c of o.contacts) { const d = distT(u.x, u.y, c.x, c.y); if (d < nd) { nd = d; near = c; } }

      // --- artillery dodge ---
      let dodging = false;
      for (const inc of o.incoming || []) {
        if (inc.ticks < 25 && distT(u.x, u.y, inc.x, inc.y) < 2.5) {
          const away = angleTo(inc.x, inc.y, u.x, u.y);
          const rad = (away / FULL) * 2 * Math.PI;
          Object.assign(order, steerTowards(u, [Math.round(u.x + Math.cos(rad) * FP * 3), Math.round(u.y + Math.sin(rad) * FP * 3)], 1));
          dodging = true;
          break;
        }
      }

      // --- sticky objective choice for ground units ---
      let goal = null;
      if (!dodging) {
        const myObj = mem.assign.get(u.id);
        const stillGood = myObj !== undefined && o.objectives[myObj] &&
          !(leading && o.objectives[myObj].owner === side && o.objectives[myObj].state === "held") &&
          !(!leading && o.objectives[myObj].owner === side && o.objectives[myObj].state === "held" && o.objectives.length > 1);
        if (!stillGood) {
          // pick: if leading, best objective we hold (defend); else best unheld by weight/distance
          let best = -1, bs = -Infinity;
          o.objectives.forEach((ob, i) => {
            const d = distT(u.x, u.y, ob.x, ob.y);
            let s;
            if (leading) {
              s = ob.weight * 2 / (1 + d / FP) - (ob.owner === side && ob.state === "held" ? 0 : 1000);
              if (ob.owner !== side || ob.state !== "held") s -= 500;
            } else {
              s = ob.weight / (1 + d / FP) + (ob.owner === side ? 0.5 : 0);
            }
            if (s > bs) { bs = s; best = i; }
          });
          if (best >= 0) { mem.assign.set(u.id, best); }
        }
        const ob = o.objectives[mem.assign.get(u.id)];
        if (ob) goal = objPoint(ob, u);
      }

      // --- role movement ---
      if (!dodging && o.canMove) {
        if (u.kind === "missile" || u.kind === "artillery") {
          let g = null;
          if (near) {
            if (u.kind === "artillery" && nd < maxR * 0.3) g = [u.x * 2 - near.x, u.y * 2 - near.y];
            else if (u.kind === "missile" && nd < maxR * 0.45) g = [u.x * 2 - near.x, u.y * 2 - near.y];
            else if (nd > maxR * 0.75) g = [near.x, near.y];
          } else if (goal && distT(u.x, u.y, goal[0], goal[1]) > maxR * 0.5) {
            g = goal;
          }
          if (g) Object.assign(order, steerTowards(u, g, 0.8));
        } else if (u.kind === "drone") {
          let g;
          if (focus) g = [focus.x, focus.y];
          else if (goal) g = goal;
          else g = [Math.round(map.width / 2 * FP), Math.round(map.height / 2 * FP)];
          if (near && nd < 17) g = [u.x * 2 - near.x, u.y * 2 - near.y]; // scout AA reaches 18: stay out
          else if (near && nd < 22) g = [u.x, u.y]; // hover at ~20 tiles, still spotting (sensor 36)
          Object.assign(order, steerTowards(u, g, 1));
        } else {
          // mbt / scout: go stand on the objective
          let g = goal;
          if (u.kind === "scout" && !focus) {
            // scout screens towards enemy side when nothing to spot
            const esp = map.spawns[1 - side];
            g = [esp[0] * FP, esp[1] * FP];
          }
          if (u.kind === "scout" && near && nd < maxR * 0.5) g = [u.x * 2 - near.x, u.y * 2 - near.y];
          if (g && distT(u.x, u.y, g[0], g[1]) > 1) Object.assign(order, steerTowards(u, g, 1));
          else { order.throttle = 0; order.steer = 0; }
        }
        if (u.blocked) { order.throttle = -FP; order.steer = FP; }
      }

      // --- weapons (only when moving is allowed: no startup refusals) ---
      if (o.canMove && near) {
        const gun = spec.gun;
        if (u.kind === "missile") {
          // save the 6 rounds: only lock targets worth a 70 dmg missile (skip scouts/drones unless alone)
          let tgt = focus || near;
          if (focus && kindValue(focus.kind) < 3) tgt = near;
          if (kindValue(tgt.kind) < 3 && o.contacts.length > 1) tgt = null;
          if (!tgt) { orders.push(order); continue; }
          order.target = tgt.id;
          const td = distT(u.x, u.y, tgt.x, tgt.y);
          if (u.reload === 0 && u.lockTarget === tgt.id && u.lockTicks >= (gun.lockTicks || 40) && u.ammo !== 0
              && td >= (gun.minRange || 0) / FP && td <= gun.maxRange / FP) {
            order.fire = true;
          }
        } else if (gun && gun.mode === "indirect") {
          const tgt = focus || near;
          if (u.reload === 0 && u.ammo !== 0) {
            const d = distT(u.x, u.y, tgt.x, tgt.y);
            if (d >= (gun.minRange || 0) / FP && d <= gun.maxRange / FP) order.fire = [tgt.x, tgt.y];
          }
        } else if (gun && gun.mode === "direct") {
          let tx = near.x, ty = near.y;
          if (near.speed) {
            const shellT = nd / ((gun.shellSpeed || 131072) / FP);
            const rad = (near.heading / FULL) * 2 * Math.PI;
            tx += Math.cos(rad) * near.speed * shellT;
            ty += Math.sin(rad) * near.speed * shellT;
          }
          const friendly = rules.friendlyFire ? friendlyInLine(o, u, tx, ty, 1.2) : false;
          if (!friendly) {
            order.aimAt = [Math.round(tx), Math.round(ty)];
            const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, tx, ty))) <= (gun.aimTolerance || 102);
            const hold = u.ammo !== -1 && u.ammo <= 4 && nd > gun.maxRange / FP * 0.6;
            if (u.reload === 0 && aimed && nd <= gun.maxRange / FP && !hold) order.fire = true;
          }
        }
      }

      orders.push(order);
    }
    return { units: orders };
  },
};
