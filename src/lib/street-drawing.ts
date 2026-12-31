// The line drawing behind the home and Explore pages: a row of brownstones, walk-ups, and
// corner shops, with a far skyline and an elevated line behind it. Everything here builds
// SVG markup as text; StreetScene mounts it and runs the few things that move.
//
// Units: the scene is 260 tall, the pavement line sits at y = 228, and every helper takes
// heights measured up from the pavement.

interface Options {
  floors?: number;
  bays?: number;
  door?: "l" | "r";
  arch?: boolean;
  lift?: number;
  fe?: boolean;
}
/** One building's markup and the height of its roof, used to place grade marks. */
interface Built {
  s: string;
  top: number;
}
type Builder = (x: number, w: number, o?: Options) => Built;
export interface Roof {
  cx: number;
  top: number;
}

export const VH = 260;
const G = 228;
/** Depth of the roadway strip below the pavement. */
export const S = VH - G;
export const EASE = "cubic-bezier(0.2, 0.7, 0.2, 1)";
const r2 = (n: number) => Math.round(n * 100) / 100;
const Y = (h: number) => r2(G - h);
const P = (cls: string, d: string) => `<path class="${cls}" d="${d}"/>`;
const R = (cls: string, x: number, top: number, w: number, h: number) =>
  `<rect class="${cls}" x="${r2(x)}" y="${Y(top)}" width="${r2(w)}" height="${r2(h)}"/>`;

// A window: outline, a faint sash rail, a sill, and sometimes a lintel.
// `top` is the height of its top edge. Windows low enough to stay clear
// of the fade are tagged "lo" and are the ones that can light up.
function win(
  x: number,
  top: number,
  w: number,
  h: number,
  o: { arch?: boolean; lintel?: boolean } = {},
) {
  const y = Y(top),
    lo = top <= 136 ? " lo" : "";
  let s = o.arch
    ? `<path class="win${lo}" d="M${r2(x)} ${r2(y + h)}V${r2(y + 3)}Q${r2(x + w / 2)} ${r2(y - 2)} ${r2(x + w)} ${r2(y + 3)}V${r2(y + h)}Z"/>`
    : `<rect class="win${lo}" x="${r2(x)}" y="${y}" width="${w}" height="${h}"/>`;
  s += P("d", `M${r2(x)} ${r2(y + h * 0.47)}h${w}`);
  s += P("s", `M${r2(x - 1.8)} ${r2(y + h + 1.6)}h${r2(w + 3.6)}`);
  if (o.lintel && !o.arch)
    s += P("d", `M${r2(x - 1.8)} ${r2(y - 2.8)}h${r2(w + 3.6)}`);
  return s;
}

// Brownstone: raised parlour floor, a stoop up to the door, bracketed cornice.
function brownstone(x: number, w: number, o: Options = {}): Built {
  const base = 20,
    floors = o.floors || 4;
  const fh = [34, 30, 28, 26].slice(0, floors);
  const body =
    base + fh.reduce((a, b) => a + b, 0) + (o.lift == null ? 3 : o.lift);
  const bw = w / 3,
    ww = 13,
    db = o.door === "r" ? 2 : 0;
  const cx = (i: number) => x + bw * (i + 0.5);

  let s = P("l", `M${x} ${G}V${Y(body)}h${w}V${G}`);
  s += P("l", `M${x} ${Y(body)}v-4.5h${w}v4.5`);
  s += P("l", `M${x - 1.5} ${Y(body + 4.5)}v-2.5h${w + 3}v2.5z`);
  let br = "";
  for (let i = 0; i < 7; i++)
    br += `M${r2(x + 4 + (i * (w - 8)) / 6)} ${Y(body)}v3.2`;
  s += P("d", br);
  s += P("d", `M${x} ${Y(base)}h${w}`);

  let fy = base;
  fh.forEach((f, i) => {
    const wh = i === 0 ? 24 : f - 11,
      sill = fy + (i === 0 ? 5 : 6);
    for (let b = 0; b < 3; b++) {
      if (i === 0 && b === db) continue;
      s += win(cx(b) - ww / 2, sill + wh, ww, wh, {
        arch: o.arch,
        lintel: true,
      });
    }
    fy += f;
  });
  for (let b = 0; b < 3; b++) if (b !== db) s += R("l", cx(b) - 6, 14, 12, 8);

  // door
  const dx = cx(db),
    dw = 15,
    dh = 30,
    l = r2(dx - dw / 2);
  s += o.arch
    ? P(
        "l",
        `M${l} ${Y(base)}V${Y(base + dh - 5)}Q${r2(dx)} ${Y(base + dh + 3)} ${r2(l + dw)} ${Y(base + dh - 5)}V${Y(base)}`,
      )
    : P("l", `M${l} ${Y(base)}v${-dh}h${dw}v${dh}`);
  s += P(
    "d",
    `M${l} ${Y(base + dh - 7)}h${dw}M${r2(dx)} ${Y(base)}V${Y(base + dh - 7)}`,
  );
  if (!o.arch) {
    s += P("l", `M${r2(l - 3)} ${Y(base + dh + 3)}h${dw + 6}`);
    s += P(
      "d",
      `M${r2(l - 1.5)} ${Y(base + dh + 3)}v3M${r2(l + dw + 1.5)} ${Y(base + dh + 3)}v3`,
    );
  }

  // the stoop: five risers, two newel posts, two rails
  const sw = dw + 5,
    sl = r2(dx - sw / 2);
  let st = `M${sl} ${G}V${Y(base)}h${sw}V${G}`;
  for (let k = 1; k < 5; k++) st += `M${sl} ${Y(base - k * 4)}h${sw}`;
  s += P("l", st);
  [
    [sl - 3.2, l - 1],
    [sl + sw + 0.6, l + dw + 1],
  ].forEach(([nx, jamb]) => {
    s += R("l", nx, 10, 2.6, 10);
    s += P("l", `M${r2(nx - 0.7)} ${Y(10)}h4`);
    s += P("l n", `M${r2(nx + 1.3)} ${Y(10)}L${r2(jamb)} ${Y(base + 10)}`);
  });
  return { s, top: body + 7 };
}

// Walk-up: flat brick front, dentilled cornice, optional fire escape.
function walkup(x: number, w: number, o: Options = {}): Built {
  const floors = o.floors || 5,
    bays = o.bays || 4,
    base = 5,
    g = 31,
    f = 27;
  const body = base + g + (floors - 1) * f + 4,
    bw = w / bays,
    ww = 12;
  const cx = (i: number) => x + bw * (i + 0.5);

  let s = P("l", `M${x} ${G}V${Y(body)}h${w}V${G}`);
  s += P("l", `M${x} ${Y(body)}v-6h${w}v6`);
  s += P("l", `M${x - 2} ${Y(body + 6)}v-3h${w + 4}v3z`);
  let dn = "";
  for (let i = 0; 4 + i * 5 <= w - 4; i++)
    dn += `M${r2(x + 4 + i * 5)} ${Y(body + 1.5)}v-2.5`;
  s += P("d", dn);
  s += P("d", `M${x} ${Y(base + g)}h${w}`);

  const dx = x + w / 2,
    dw = 15,
    dh = 25,
    l = r2(dx - dw / 2);
  s += P(
    "l",
    `M${r2(l - 4)} ${G}V${Y(base)}h${dw + 8}V${G}M${r2(l - 4)} ${Y(base / 2)}h${dw + 8}`,
  );
  s += P("l", `M${l} ${Y(base)}v${-dh}h${dw}v${dh}`);
  s += P(
    "d",
    `M${l} ${Y(base + dh - 6)}h${dw}M${r2(dx)} ${Y(base)}V${Y(base + dh - 6)}`,
  );
  s += P("l", `M${r2(l - 3)} ${Y(base + dh + 2.5)}h${dw + 6}`);

  const side = (w - dw - 8) / 2;
  [0.27, 0.73].forEach((t) => {
    s += win(x + side * t - 6, base + 25, 12, 19, { lintel: true });
    s += win(x + w - side * t - 6, base + 25, 12, 19, { lintel: true });
  });
  for (let i = 1; i < floors; i++) {
    const fl = base + g + (i - 1) * f;
    for (let b = 0; b < bays; b++)
      s += win(cx(b) - ww / 2, fl + 22, ww, 16, { lintel: true });
  }

  if (o.fe) {
    const a = r2(x + bw + 2),
      b = r2(x + bw * (bays - 1) - 2);
    let d = "";
    for (let i = 1; i < floors; i++) {
      const p = base + g + (i - 1) * f + 2.5;
      d += `M${a} ${Y(p)}H${b}M${a} ${Y(p)}v-9.5H${b}v9.5`;
      if (i < floors - 1) {
        d +=
          i % 2
            ? `M${r2(a + 5)} ${Y(p)}L${r2(b - 5)} ${Y(p + f)}`
            : `M${r2(b - 5)} ${Y(p)}L${r2(a + 5)} ${Y(p + f)}`;
      }
    }
    const p1 = base + g + 2.5;
    d += `M${r2(a + 6)} ${Y(p1)}v13M${r2(a + 9.5)} ${Y(p1)}v13`;
    s += P("d", d);
  }
  return { s, top: body + 9 };
}

// Apartment block: taller, plainer, a raised centre parapet and a canopy.
function apartment(x: number, w: number, o: Options = {}): Built {
  const floors = o.floors || 7,
    bays = o.bays || 6,
    g = 36,
    f = 26;
  const body = g + (floors - 1) * f + 5,
    bw = w / bays,
    ww = 13;
  const cx = (i: number) => x + bw * (i + 0.5);
  const m0 = r2(bw * (bays >= 6 ? 2 : 1)),
    m1 = r2(w - 2 * m0);

  let s = P("l", `M${x} ${G}V${Y(body)}h${m0}v-5h${m1}v5h${m0}V${G}`);
  s += P("d", `M${x} ${Y(body - 4)}h${w}`);
  s += P(
    "d",
    `M${r2(x + m0)} ${Y(g)}V${Y(body)}M${r2(x + m0 + m1)} ${Y(g)}V${Y(body)}`,
  );
  s += P("l n", `M${x} ${Y(g)}h${w}`);

  const dx = x + w / 2,
    dw = 20,
    dh = 27,
    l = r2(dx - dw / 2);
  s +=
    P("l", `M${l} ${G}v${-dh}h${dw}v${dh}`) + P("d", `M${r2(dx)} ${G}v${-dh}`);
  s += R("l", dx - 18, dh + 5, 36, 3);
  for (let b = 0; b < bays; b++) {
    if (Math.abs(cx(b) - dx) < bw) continue;
    s += win(cx(b) - 8, 28, 16, 20, { lintel: true });
  }
  for (let i = 1; i < floors; i++) {
    const fl = g + (i - 1) * f;
    for (let b = 0; b < bays; b++) s += win(cx(b) - ww / 2, fl + 21, ww, 15);
  }
  return { s, top: body + 5 };
}

// Corner shop: glazed front under an awning, a round blade sign, flats above.
function shop(x: number, w: number, o: Options = {}): Built {
  const floors = o.floors || 3,
    bays = o.bays || 3,
    g = 40,
    f = 29;
  const body = g + (floors - 1) * f + 4,
    bw = w / bays,
    ww = 13;
  const right = o.door !== "l";

  let s = P("l", `M${x} ${G}V${Y(body)}h${w}V${G}`);
  s += P("l", `M${x - 1.5} ${Y(body)}v-5h${w + 3}v5z`);
  s += P("l n", `M${x} ${Y(g)}h${w}M${x} ${Y(g - 6)}h${w}`);

  const dw = 15,
    dh = 27,
    dl = right ? x + w - 9 - dw : x + 9;
  s +=
    P("l", `M${dl} ${G}v${-dh}h${dw}v${dh}`) +
    R("d", dl + 2.5, dh - 3, dw - 5, 16);

  const a = right ? x + 7 : dl + dw + 6,
    b = right ? dl - 6 : x + w - 7;
  s += R("l", a, 24, b - a, 17);
  s += P(
    "d",
    `M${r2(a + (b - a) / 3)} ${Y(24)}v17M${r2(a + (2 * (b - a)) / 3)} ${Y(24)}v17`,
  );
  s += P(
    "l",
    `M${a + 1} ${Y(33)}H${b - 1}L${b + 2} ${Y(27)}v2.6H${a - 2}v-2.6Z`,
  );
  s += P("l n", `M${a - 2} ${Y(27)}H${b + 2}`);
  let stripes = "";
  for (let sx = a + 10; sx < b - 5; sx += 10)
    stripes += `M${sx} ${Y(33)}V${Y(27)}`;
  s += P("d", stripes);

  const ex = right ? x + w : x,
    dir = right ? 1 : -1;
  s += P("d", `M${ex} ${Y(37.5)}h${dir * 7}v1`);
  s += `<circle class="l" cx="${ex + dir * 7}" cy="${Y(32.5)}" r="4"/>`;

  for (let i = 1; i < floors; i++) {
    const fl = g + (i - 1) * f;
    for (let k = 0; k < bays; k++)
      s += win(x + bw * (k + 0.5) - ww / 2, fl + 24, ww, 18, { lintel: true });
  }
  return { s, top: body + 5 };
}

// Carriage house: low, gabled, one wide arched door.
function carriage(x: number, w: number): Built {
  const body = 72,
    cm = x + w / 2;
  let s = P(
    "l",
    `M${x} ${G}V${Y(body)}L${r2(cm)} ${Y(body + 9)}L${x + w} ${Y(body)}V${G}`,
  );
  s +=
    P("d", `M${x} ${Y(body)}h${w}`) +
    `<circle class="d" cx="${r2(cm)}" cy="${Y(body + 3.4)}" r="1.9"/>`;
  const cl = x + 9,
    cw = 34;
  s += P(
    "l",
    `M${cl} ${G}V${Y(26)}Q${cl + cw / 2} ${Y(34)} ${cl + cw} ${Y(26)}V${G}`,
  );
  s += P("d", `M${cl + cw / 2} ${G}V${Y(30)}M${cl} ${Y(17)}h${cw}`);
  const dl = x + w - 21;
  s += P("l", `M${dl} ${G}v-25h12v25`) + P("d", `M${dl} ${Y(19)}h12`);
  [-15, 0, 15].forEach((o) => {
    s += win(cm + o - 5.5, 62, 11, 16, { lintel: true });
  });
  return { s, top: body + 9 };
}

// Street tree: trunk, a few branches, one loose crown outline.
function tree(x: number, k = 1) {
  const cx = x + 0.5,
    cy = G - 55 * k,
    rx = 20.5 * k,
    ry = 19 * k,
    py = Y(24 * k);
  // a loose, slightly uneven outline: eight points on an ellipse, smoothed
  const m = [1, 0.97, 1.03, 0.96, 1, 0.97, 1.04, 0.96];
  const pt = m.map((f, i) => {
    const a = (i / m.length) * Math.PI * 2 + 0.3;
    return [cx + Math.cos(a) * rx * f, cy + Math.sin(a) * ry * f];
  });
  const at = (i: number) => pt[(i + pt.length) % pt.length];
  let c = `M${r2(pt[0][0])} ${r2(pt[0][1])}`;
  for (let i = 0; i < pt.length; i++) {
    const p0 = at(i - 1),
      p1 = at(i),
      p2 = at(i + 1),
      p3 = at(i + 2);
    c +=
      `C${r2(p1[0] + (p2[0] - p0[0]) / 6)} ${r2(p1[1] + (p2[1] - p0[1]) / 6)} ` +
      `${r2(p2[0] - (p3[0] - p1[0]) / 6)} ${r2(p2[1] - (p3[1] - p1[1]) / 6)} ${r2(p2[0])} ${r2(p2[1])}`;
  }
  c += "Z";
  const b =
    `M${x} ${Y(30 * k)}L${r2(x - 10 * k)} ${Y(47 * k)}M${x} ${Y(36 * k)}L${r2(x + 9 * k)} ${Y(52 * k)}` +
    `M${x} ${Y(44 * k)}L${r2(x - 5 * k)} ${Y(60 * k)}M${x} ${Y(50 * k)}L${r2(x + 4 * k)} ${Y(65 * k)}`;
  return (
    P("l n", `M${x} ${G}V${py}`) +
    `<g class="sway" data-px="${x}" data-py="${py}">` +
    P("crown", c) +
    P("l n", `M${x} ${py}V${Y(50 * k)}`) +
    P("d", b) +
    `</g>`
  );
}

// Lamp post with a crook and a small lantern.
function lamp(x: number, dir = 1) {
  const hx = x + dir * 10;
  return (
    P("l", `M${x - 1.6} ${G}v-5h3.2v5`) +
    P(
      "l n",
      `M${x} ${Y(5)}V${Y(50)}C${x} ${Y(59)} ${hx} ${Y(59)} ${hx} ${Y(52)}`,
    ) +
    P("l", `M${hx - 2.6} ${Y(52)}h5.2l-1.3 5.6h-2.6z`)
  );
}

// Low fence for the garden lot.
function fence(x: number, w: number) {
  let d = `M${x} ${Y(12)}h${w}M${x} ${Y(3)}h${w}`;
  for (let px = x + 5; px < x + w - 2; px += 5) d += `M${px} ${G}V${Y(13.5)}`;
  return P("d", d);
}

// The front row. Returns one tile of SVG, its width, and the roof of
// every building (used to place grade chips).
export function buildStreet() {
  let x = 0,
    s = "",
    over = "";
  const roofs: Roof[] = [];
  const add = (fn: Builder, w: number, o?: Options) => {
    const r = fn(x, w, o);
    s += r.s;
    roofs.push({ cx: x + w / 2, top: r.top });
    x += w;
  };
  const gap = (w: number) => {
    x += w;
  };
  const T = (dx: number, k: number) => {
    over += tree(x + dx, k);
  };
  const L = (dx: number, dir: number) => {
    over += lamp(x + dx, dir);
  };

  add(brownstone, 84, { floors: 4, door: "l" });
  T(-2, 0.96);
  add(brownstone, 80, { floors: 3, door: "l", arch: true, lift: 7 });
  add(brownstone, 84, { floors: 4, door: "r", lift: 5 });
  add(walkup, 112, { floors: 5, fe: true });
  L(4, -1);
  add(brownstone, 80, { floors: 3, door: "l" });
  add(shop, 118, { floors: 3 });
  T(38, 1.02);
  L(73, 1);
  gap(92);
  add(apartment, 168, { floors: 7, bays: 6 });
  add(brownstone, 84, { floors: 4, door: "l", lift: 2 });
  T(0, 0.92);
  add(brownstone, 84, { floors: 4, door: "l", arch: true, lift: 5 });
  add(carriage, 74);
  add(brownstone, 82, { floors: 3, door: "r", lift: 6 });
  add(walkup, 104, { floors: 4 });
  T(-3, 1);
  add(brownstone, 86, { floors: 4, door: "l" });
  s += tree(x + 20, 0.82) + tree(x + 50, 1.02) + fence(x, 70);
  gap(70);
  add(brownstone, 80, { floors: 3, door: "l", lift: 4 });
  add(apartment, 150, { floors: 6, bays: 5 });
  L(5, -1);
  add(brownstone, 84, { floors: 4, door: "r" });
  add(brownstone, 80, { floors: 4, door: "l", arch: true, lift: 6 });
  T(-1, 0.95);
  add(walkup, 112, { floors: 5, fe: true });
  add(brownstone, 82, { floors: 3, door: "l", lift: 3 });
  add(shop, 110, { floors: 2, door: "r" });
  T(33, 0.95);
  L(63, 1);
  gap(80);
  add(brownstone, 84, { floors: 4, door: "l", lift: 4 });
  add(brownstone, 80, { floors: 3, door: "r", arch: true, lift: 8 });

  s += over;
  s += P("l n", `M0 ${G}H${x}`) + P("d", `M0 ${G + 5.5}H${x}`);
  return { tile: s, W: x, roofs };
}

// The far layer: plain outlines of taller buildings and an elevated line.
export function buildFar() {
  const W = 1680,
    deck = 160;
  let seed = 11,
    x = 0,
    s = "";
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  while (x < W) {
    let w = 56 + rnd() * 88;
    if (W - (x + w) < 64) w = W - x;
    const h = 168 + rnd() * 62,
      t = rnd();
    s += P("f", `M${r2(x)} ${G}V${Y(h)}h${r2(w)}V${G}`);
    if (t < 0.3)
      s += P("f", `M${r2(x + w * 0.25)} ${Y(h)}v-11h${r2(w * 0.5)}v11`);
    x += w + (rnd() < 0.35 ? 16 + rnd() * 30 : 0);
  }
  let v = `M0 ${Y(deck)}H${W}M0 ${Y(deck - 3.5)}H${W}`;
  for (let c = 70; c < W; c += 140) {
    v += `M${c - 2} ${G}V${Y(deck - 3.5)}M${c + 2} ${G}V${Y(deck - 3.5)}`;
    v += `M${c - 10} ${Y(deck - 3.5)}L${c - 2} ${Y(deck - 11)}M${c + 10} ${Y(deck - 3.5)}L${c + 2} ${Y(deck - 11)}`;
  }
  s += P("f n", v);
  return { tile: s, W };
}
