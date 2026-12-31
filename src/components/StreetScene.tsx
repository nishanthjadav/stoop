"use client";

// A quiet street along the bottom of a page: a line-drawn row of brownstones that drifts
// sideways very slowly. Now and then a window lights up, a grade appears above a roof, a
// tree sways, a train passes, or someone rides or walks through. It is decoration: hidden
// from screen readers, still when reduced motion is on, and removed when the window is too
// short to show it clear of the page's content.
//
// Put it last inside a page wrapper that has `ui.street`.

import { useLayoutEffect, useRef } from "react";
import {
  EASE,
  S,
  VH,
  buildFar,
  buildStreet,
  type Roof,
} from "@/lib/street-drawing";
import styles from "./StreetScene.module.css";

export default function StreetScene() {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!ref.current) return;
    return runStreet(ref.current);
  }, []);

  return (
    <div ref={ref} className={styles.scene} aria-hidden="true">
      <div className={styles.track} data-part="back">
        <svg />
      </div>
      <svg
        className={`${styles.fig} ${styles.train}`}
        data-part="train"
        viewBox="0 0 327 13"
      />
      <div className={styles.track} data-part="front">
        <svg />
      </div>
      <div className={styles.veil} />
      <div className={styles.track} data-part="marks" />

      <svg
        className={`${styles.fig} ${styles.walker}`}
        data-part="walker"
        viewBox="0 0 16 31"
      >
        <path className="leg a" d="M8 18.5V29.6" />
        <path className="leg b" d="M8 18.5V29.6" />
        <path className="arm b" d="M8 8.6V16.8" />
        <path d="M8 6.5V18.5" />
        <path className="arm a" d="M8 8.6V16.8" />
        <circle className="fill" cx="8.4" cy="3.7" r="2.5" />
      </svg>

      <svg
        className={`${styles.fig} ${styles.cyclist}`}
        data-part="cyclist"
        viewBox="0 0 40 38"
      >
        <circle className="fill" cx="9" cy="29.6" r="7.2" />
        <circle className="fill" cx="31" cy="29.6" r="7.2" />
        <g className="spin" style={{ transformOrigin: "9px 29.6px" }}>
          <path className="spoke" d="M1.8 29.6h14.4M9 22.4v14.4" />
        </g>
        <g className="spin" style={{ transformOrigin: "31px 29.6px" }}>
          <path className="spoke" d="M23.8 29.6h14.4M31 22.4v14.4" />
        </g>
        <path d="M19 29.6 16.2 17.6M16.5 19 27.4 18.4 19 29.6H9L16.5 19M27 15.6 31 29.6M27 15.6l-.4-2 2.7-.6M13.8 17.2h4.4" />
        <path d="M16 15.6 22 21.6 19.6 28.6M16 15.6 23.5 6.8 28.6 13.1" />
        <circle className="fill" cx="25.7" cy="3.8" r="2.4" />
      </svg>
    </div>
  );
}

interface Track {
  tile: string;
  /** Width of one tile, in drawing units. */
  W: number;
  el: HTMLElement;
  copies: number;
  /** Drawing units per second. */
  speed: number;
}

const FRONT_SPEED = 4;
const BACK_SPEED = 1.5;
const GRADES = ["A\u2212", "B+", "A", "B", "A\u2212", "B\u2212", "B+", "C+"];
/** Seconds in one pass of the score below. */
const LOOP = 140;

/** True once the street has been shown, so later pages show it at once instead of fading it in. */
let shown = false;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: T[]): T => list[(Math.random() * list.length) | 0];

/** Draws the street into `scene`, starts it, and returns the function that stops it. */
function runStreet(scene: HTMLDivElement): () => void {
  const part = <T extends Element>(name: string) =>
    scene.querySelector<T>(`[data-part="${name}"]`)!;
  const host = scene.parentElement!;
  const walker = part<SVGSVGElement>("walker");
  const cyclist = part<SVGSVGElement>("cyclist");
  const train = part<SVGSVGElement>("train");
  const marks = part<HTMLElement>("marks");

  const street = buildStreet();
  const roofs: Roof[] = street.roofs;
  const front: Track = {
    tile: street.tile,
    W: street.W,
    el: part("front"),
    copies: 0,
    speed: FRONT_SPEED,
  };
  const back: Track = {
    ...buildFar(),
    el: part("back"),
    copies: 0,
    speed: BACK_SPEED,
  };
  let wins: SVGElement[] = [];
  let sways: SVGElement[] = [];

  let cars = "";
  for (let i = 0; i < 5; i++) {
    const x = i * 66;
    cars += `<rect class="t" x="${x + 0.5}" y="0.5" width="62" height="11.5" rx="3"/>`;
    cars += `<path d="M${x + 6} 5.2h51" stroke-dasharray="6 3"/>`;
  }
  train.innerHTML = cars;

  /** One drawing unit, in px. */
  const unit = () =>
    scene.clientHeight ? Math.max(scene.clientHeight / VH, 0.66) : 0;

  // Each track holds enough copies of its tile to cover the page width plus one.
  function mount(track: Track): boolean {
    const u = unit();
    if (!u) return false;
    const need = Math.max(2, Math.ceil(scene.clientWidth / u / track.W) + 1);
    if (track.copies >= need) return false;
    track.copies = need;
    const svg = track.el.querySelector("svg")!;
    let groups = "";
    for (let k = 0; k < need; k++)
      groups += `<g transform="translate(${k * track.W})">${track.tile}</g>`;
    svg.setAttribute("viewBox", `0 0 ${need * track.W} ${VH}`);
    svg.style.setProperty("--tw", String(need * track.W));
    svg.innerHTML = groups;
    setDrift(track.el, track);
    if (track === front) setDrift(marks, track); // grades ride an unfaded twin of the front row
    return true;
  }

  // The drift is a function of the clock, not of when this page opened.
  function setDrift(el: HTMLElement, track: Track) {
    const seconds = track.W / track.speed;
    el.style.setProperty("--tile", String(track.W));
    el.style.setProperty("--dur", `${seconds}s`);
    el.style.setProperty("--delay", `${-((Date.now() / 1000) % seconds)}s`);
  }

  // Keep the street clear of the page's content, and drop it when there is no room.
  function fit() {
    const last = host.querySelector("main")?.lastElementChild;
    const want = Math.max(170, Math.min(330, window.innerHeight * 0.3));
    const room = last
      ? host.getBoundingClientRect().bottom -
        last.getBoundingClientRect().bottom -
        28
      : want;
    const height = Math.min(want, room);
    if (height < 96) {
      scene.hidden = true;
      return;
    }
    scene.hidden = false;
    scene.style.setProperty("--scene-h", `${Math.round(height)}px`);
    mount(back);
    if (mount(front)) {
      wins = Array.from(front.el.querySelectorAll<SVGElement>(".win.lo"));
      sways = Array.from(front.el.querySelectorAll<SVGElement>(".sway"));
    }
  }

  // The director: one pausable clock, a short score, and a handful of events.
  const clock = {
    t: 0,
    last: 0,
    timer: 0,
    queue: [] as { t: number; fn: () => void }[],
  };
  const anims = new Set<Animation>();
  const state = { live: false, loops: 0 };
  let gradeIndex = 0;
  let lastChipX = -1;

  const after = (seconds: number, fn: () => void) => {
    clock.queue.push({ t: clock.t + seconds, fn });
  };
  function tick() {
    const now = performance.now();
    clock.t += Math.min(1, (now - clock.last) / 1000);
    clock.last = now;
    const due = clock.queue
      .filter((e) => e.t <= clock.t)
      .sort((a, b) => a.t - b.t);
    if (!due.length) return;
    clock.queue = clock.queue.filter((e) => e.t > clock.t);
    due.forEach((e) => e.fn());
  }
  function stop() {
    window.clearInterval(clock.timer);
    clock.timer = 0;
  }
  function run() {
    stop();
    clock.last = performance.now();
    clock.timer = window.setInterval(tick, 200);
  }
  function keep(animation: Animation, done?: () => void) {
    anims.add(animation);
    animation.onfinish = () => {
      anims.delete(animation);
      done?.();
    };
    return animation;
  }

  // A window comes on, stays on for half a minute, and goes off.
  function lightWindow(still = false, atX?: number) {
    const width = scene.clientWidth;
    const u = unit();
    if (!wins.length || !u) return;
    const minX = still
      ? width * 0.04
      : Math.min(width * 0.45, width * 0.04 + 150 * u);
    const inView = (box: DOMRect) =>
      box.left > minX && box.right < width * 0.97;

    let chosen: SVGElement | undefined;
    if (atX !== undefined) {
      // Still frame: the nearest window to a given spot, favouring an upper floor.
      const atY = scene.getBoundingClientRect().bottom - (S + 78) * u;
      let best = Infinity;
      for (const candidate of wins) {
        if (candidate.dataset.lit) continue;
        const box = candidate.getBoundingClientRect();
        const distance = Math.abs(box.left - atX) + 3 * Math.abs(box.top - atY);
        if (inView(box) && distance < best) {
          best = distance;
          chosen = candidate;
        }
      }
    } else {
      for (let i = 0; i < 90 && !chosen; i++) {
        const candidate = pick(wins);
        if (!candidate.dataset.lit && inView(candidate.getBoundingClientRect()))
          chosen = candidate;
      }
    }
    if (!chosen) return;

    const pane = chosen;
    pane.dataset.lit = "1";
    const glow = pane.cloneNode(false) as SVGElement;
    glow.setAttribute("class", "glow");
    glow.removeAttribute("data-lit");
    pane.parentNode?.insertBefore(glow, pane);
    if (still) {
      glow.style.opacity = "1";
      return;
    }

    const on = keep(
      glow.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 2800,
        easing: EASE,
        fill: "forwards",
      }),
      () => {
        glow.style.opacity = "1";
        on.cancel();
      },
    );
    after(rand(26, 40), () => {
      if (!glow.isConnected) return;
      const off = keep(
        glow.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 3800,
          easing: "ease-in-out",
          fill: "forwards",
        }),
        () => {
          glow.remove();
          delete pane.dataset.lit;
          off.cancel();
        },
      );
    });
  }

  // A report-card grade appears above one of the lower roofs.
  function showChip(still = false, atX?: number) {
    const width = scene.clientWidth;
    const u = unit();
    if (!u) return;
    const offset =
      front.el.getBoundingClientRect().left -
      scene.getBoundingClientRect().left;
    const spots: { x: number; top: number; screenX: number }[] = [];
    for (let k = 0; k < front.copies; k++) {
      for (const roof of roofs) {
        if (roof.top > 150 || (S + 3 + roof.top) * u + 36 > scene.clientHeight)
          continue;
        const x = k * front.W + roof.cx;
        const screenX = offset + x * u;
        if (
          screenX > Math.max(40, width * 0.12) &&
          screenX < Math.min(width - 40, width * 0.9) &&
          x !== lastChipX
        )
          spots.push({ x, top: roof.top, screenX });
      }
    }
    if (!spots.length) return;
    const spot =
      atX !== undefined
        ? spots.reduce((a, b) =>
            Math.abs(b.screenX - atX) < Math.abs(a.screenX - atX) ? b : a,
          )
        : pick(spots);
    lastChipX = spot.x;

    const chip = document.createElement("div");
    chip.className = styles.chip;
    chip.style.left = `calc(var(--u) * ${spot.x})`;
    chip.style.bottom = `calc(var(--u) * ${S + spot.top + 3})`;
    chip.innerHTML = `<b>${GRADES[gradeIndex++ % GRADES.length]}</b><i></i>`;
    marks.appendChild(chip);
    if (still) {
      chip.style.opacity = "1";
      return;
    }

    const rise = keep(
      chip.animate(
        [
          { opacity: 0, transform: "translate(-50%, 6px)" },
          { opacity: 1, transform: "translate(-50%, 0)" },
        ],
        { duration: 1400, easing: EASE, fill: "forwards" },
      ),
      () => {
        chip.style.opacity = "1";
        rise.cancel();
      },
    );
    after(8, () => {
      if (!chip.isConnected) return;
      const fade = keep(
        chip.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 1800,
          easing: "ease-in-out",
          fill: "forwards",
        }),
        () => {
          chip.remove();
          fade.cancel();
        },
      );
    });
  }

  // A light gust moves one tree and dies away.
  function gust() {
    const width = scene.clientWidth;
    const inView = sways.filter((tree) => {
      const box = tree.getBoundingClientRect();
      return box.left > width * 0.03 && box.right < width * 0.98;
    });
    if (!inView.length) return;
    const tree = pick(inView);
    const px = Number(tree.dataset.px);
    const py = Number(tree.dataset.py);
    const lean = (angle: number) =>
      `translate(${px}px, ${py}px) rotate(${angle}deg) translate(${-px}px, ${-py}px)`;
    keep(
      tree.animate(
        [0, 2.4, -1.6, 1.2, -0.7, 0.3, 0].map((angle) => ({
          transform: lean(angle),
          easing: "ease-in-out",
        })),
        { duration: 11000 },
      ),
    );
  }

  // Something crosses: the far train, a cyclist, or a walker.
  function cross(figure: SVGSVGElement, speed: number, direction: 1 | -1) {
    const u = unit();
    const width = scene.clientWidth;
    if (!u) return;
    const own = figure.getBoundingClientRect().width || 40;
    const from = direction > 0 ? -own - 6 : width + 6;
    const to = direction > 0 ? width + 6 : -own - 6;
    figure.style.visibility = "visible";
    figure.dataset.on = "1";
    keep(
      figure.animate(
        [
          { transform: `translate3d(${from}px, 0, 0)` },
          { transform: `translate3d(${to}px, 0, 0)` },
        ],
        {
          duration: (Math.abs(to - from) / (speed * u)) * 1000,
          easing: "linear",
        },
      ),
      () => {
        figure.style.visibility = "hidden";
        delete figure.dataset.on;
      },
    );
  }
  const runTrain = () => cross(train, 62, -1);
  const runTraveller = () =>
    state.loops % 2 ? cross(walker, 24, -1) : cross(cyclist, 82, 1);

  // The score, in seconds. Never more than a couple of things in motion; most of the time
  // only a window, or nothing at all.
  const SCORE: [number, () => void][] = [
    [0.9, lightWindow],
    [5.5, lightWindow],
    [11, showChip],
    [19, gust],
    [25, runTrain],
    [40, lightWindow],
    [58, runTraveller],
    [68, lightWindow],
    [86, showChip],
    [97, gust],
    [106, lightWindow],
    [121, lightWindow],
  ];
  function cycle() {
    SCORE.forEach(([seconds, event]) => after(seconds, () => event()));
    after(LOOP, () => {
      state.loops++;
      cycle();
    });
  }

  function clearEvents() {
    anims.forEach((animation) => {
      animation.onfinish = null;
      animation.cancel();
    });
    anims.clear();
    scene
      .querySelectorAll(`.glow, .${styles.chip}`)
      .forEach((node) => node.remove());
    wins.forEach((pane) => {
      delete pane.dataset.lit;
    });
    [walker, cyclist, train].forEach((figure) => {
      figure.style.visibility = "hidden";
      delete figure.dataset.on;
    });
    clock.queue.length = 0;
    clock.t = 0;
    state.loops = 0;
    gradeIndex = 0;
    lastChipX = -1;
  }

  // The still version: no drift, a few windows on, one grade showing.
  function stillFrame() {
    clearEvents();
    if (scene.hidden) return;
    const width = scene.clientWidth;
    (width < 640 ? [0.3, 0.74] : [0.2, 0.47, 0.83]).forEach((at) =>
      lightWindow(true, width * at),
    );
    showChip(true, width * 0.64);
  }

  function freeze() {
    stop();
    scene.dataset.paused = "1";
    anims.forEach((animation) => animation.pause());
  }
  function thaw() {
    delete scene.dataset.paused;
    anims.forEach((animation) => animation.play());
    run();
  }
  function goLive() {
    clearEvents();
    delete scene.dataset.paused;
    scene.dataset.live = "1";
    state.live = true;
    cycle();
    if (document.hidden) freeze();
    else run();
  }
  function goStill() {
    stop();
    delete scene.dataset.live;
    delete scene.dataset.paused;
    state.live = false;
    stillFrame();
  }

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const onReduce = () => (reduce.matches ? goStill() : goLive());
  const onVisibility = () => {
    if (!state.live) return;
    if (document.hidden) freeze();
    else thaw();
  };
  let frame = 0;
  let appear = 0;
  const refit = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      fit();
      if (!state.live) stillFrame();
    });
  };

  fit();
  onReduce();
  if (shown) {
    scene.dataset.instant = "1";
    scene.dataset.ready = "1";
  } else {
    appear = requestAnimationFrame(() => {
      scene.dataset.ready = "1";
    });
  }
  shown = true;

  reduce.addEventListener("change", onReduce);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("resize", refit);
  // The content above can grow or shrink (a validation note, a font arriving).
  const observer = new ResizeObserver(refit);
  const main = host.querySelector("main");
  if (main) observer.observe(main);

  return () => {
    cancelAnimationFrame(frame);
    cancelAnimationFrame(appear);
    observer.disconnect();
    reduce.removeEventListener("change", onReduce);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("resize", refit);
    stop();
    clearEvents();
    delete scene.dataset.live;
    delete scene.dataset.paused;
  };
}
