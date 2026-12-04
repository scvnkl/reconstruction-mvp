/* Нить · полевые этюды. Illustration coordinates use a 900 × 440 table. */
(() => {
  "use strict";
  const W = 900,
    H = 440;
  const black = "#090909",
    dark = "#222222",
    mid = "#777777";
  const light = "#bbbbbb",
    white = "#eeeeee",
    red = "#fc3318",
    blue = "#37bfff";
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const box = (g, x, y, w, h, color) => {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  };
  function path(g, points, color, width = 2, fill = false) {
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    if (fill) {
      g.closePath();
      g.fillStyle = color;
      g.fill();
    } else {
      g.lineWidth = width;
      g.strokeStyle = color;
      g.stroke();
    }
  }
  function disk(g, x, y, r, color) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  function outline(g, x, y, w, h, c, size = 2) {
    g.lineWidth = size;
    g.strokeStyle = c;
    g.strokeRect(x, y, w, h);
  }
  function type(g, text, x, y, size, c = black, font = "monospace") {
    g.fillStyle = c;
    g.font = "bold " + size + "px " + font;
    g.fillText(text, x, y);
  }
  function paper(g, w, h, tone) {
    box(g, 6, 8, w, h, black);
    box(g, 0, 0, w, h, tone);
    path(
      g,
      [
        [1, h - 1],
        [1, 1],
        [w - 1, 1],
      ],
      white,
      3,
    );
  }
  function stair(g, x, y, w, h) {
    g.save();
    g.translate(x, y);
    g.scale(w / 210, h / 146);
    box(g, 0, 0, 210, 146, dark);
    path(
      g,
      [
        [0, 0],
        [59, 0],
        [107, 45],
        [104, 93],
        [0, 143],
      ],
      mid,
      0,
      true,
    );
    path(
      g,
      [
        [210, 0],
        [162, 0],
        [141, 46],
        [139, 86],
        [210, 140],
      ],
      "#535353",
      0,
      true,
    );
    path(
      g,
      [
        [0, 0],
        [210, 0],
        [146, 40],
        [102, 40],
      ],
      "#363636",
      0,
      true,
    );
    box(g, 107, 34, 43, 59, light);
    box(g, 113, 41, 31, 49, "#494949");
    box(g, 117, 43, 23, 22, "#aaaaaa");
    box(g, 127, 42, 3, 23, dark);
    path(
      g,
      [
        [0, 146],
        [210, 146],
        [143, 83],
        [104, 83],
      ],
      dark,
      0,
      true,
    );
    for (let i = 0; i < 10; i++) {
      const t = Math.pow((i + 1) / 10, 1.65),
        yy = 83 + 67 * t;
      path(
        g,
        [
          [104 - 109 * t, yy],
          [143 + 74 * t, yy],
        ],
        i % 3 === 0 ? light : mid,
        2 + 3 * t,
      );
    }
    for (const [a, b] of [
      [7, 113],
      [28, 108],
      [51, 98],
      [77, 90],
    ]) {
      path(
        g,
        [
          [a, b + 21],
          [a, b - 11],
        ],
        dark,
        3,
      );
    }
    path(
      g,
      [
        [0, 108],
        [98, 76],
        [103, 76],
      ],
      white,
      4,
    );
    path(
      g,
      [
        [156, 74],
        [209, 97],
      ],
      light,
      3,
    );
    path(
      g,
      [
        [0, 18],
        [60, 38],
        [96, 53],
      ],
      "#494949",
      3,
    );
    g.restore();
  }
  const cards = [
    { x: 89, y: 76, w: 254, h: 236, a: -0.1, pin: [125, 12] },
    { x: 368, y: 236, w: 188, h: 130, a: 0.065, pin: [93, 13] },
    { x: 581, y: 74, w: 207, h: 194, a: 0.105, pin: [105, 12] },
  ];
  function pinned(c) {
    const [x, y] = c.pin;
    return [
      c.x + x * Math.cos(c.a) - y * Math.sin(c.a),
      c.y + x * Math.sin(c.a) + y * Math.cos(c.a),
    ];
  }
  function reel(g, x, y, r) {
    disk(g, x, y, r, light);
    disk(g, x, y, r * 0.89, mid);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - 0.3;
      disk(
        g,
        x + Math.cos(a) * r * 0.58,
        y + Math.sin(a) * r * 0.58,
        r * 0.22,
        dark,
      );
    }
    disk(g, x, y, r * 0.21, black);
    disk(g, x, y, r * 0.07, white);
  }
  function drawCard(g, c, i) {
    g.save();
    g.translate(c.x, c.y);
    g.rotate(c.a);
    if (i === 0) {
      paper(g, c.w, c.h, "#cdcdcd");
      stair(g, 13, 26, 228, 158);
      box(g, 15, 193, 51, 3, dark);
      type(g, "A / 17", 15, 223, 27, dark);
      for (let j = 0; j < 12; j++)
        box(g, 155 + j * 6, 204, j % 3 === 0 ? 4 : 2, 13, dark);
    } else if (i === 1) {
      paper(g, c.w, c.h, "#a6a6a6");
      outline(g, 7, 7, c.w - 14, c.h - 14, dark, 2);
      disk(g, 25, 61, 11, dark);
      disk(g, 25, 61, 5, black);
      for (let j = 0; j < 8; j++)
        box(g, 46 + 4 * (j % 3), 28 + j * 10, 3, 5, dark);
      type(g, "42", 64, 92, 76, dark, "serif");
      box(g, 62, 101, 103, 4, mid);
    } else {
      paper(g, c.w, c.h, light);
      box(g, 11, 24, 185, 131, dark);
      reel(g, 73, 81, 48);
      reel(g, 148, 101, 34);
      path(
        g,
        [
          [27, 91],
          [39, 133],
          [155, 140],
          [176, 122],
        ],
        light,
        3,
      );
      disk(g, 40, 130, 6, mid);
      type(g, "R / 04", 14, 183, 25, dark);
    }
    g.restore();
  }
  function thread(g, p, q, sag, bright) {
    g.beginPath();
    g.moveTo(...p);
    g.quadraticCurveTo((p[0] + q[0]) / 2, (p[1] + q[1]) / 2 + sag, ...q);
    g.lineWidth = bright ? 5 : 3.4;
    g.strokeStyle = bright ? red : "#9c251b";
    g.stroke();
  }
  function board(g, s) {
    const poses = cards.map((c, i) =>
      i === s.held
        ? {
            ...c,
            x: c.x + s.liftX,
            y: c.y + s.liftY,
            a: c.a + s.liftX * 0.0012,
          }
        : c,
    );
    poses.forEach((c, i) => drawCard(g, c, i));
    const pins = poses.map(pinned);
    const motion = s.reduced ? 0 : s.py * 17 + s.px * 4 + s.pluck;
    [
      [0, 1],
      [1, 2],
      [0, 2],
    ].forEach(([a, b], k) => {
      const active = a === s.active || b === s.active;
      thread(
        g,
        pins[a],
        pins[b],
        (k === 2 ? 39 : 28) + (active ? motion : 0),
        active,
      );
    });
    pins.forEach(([x, y], i) => {
      disk(g, x + 2, y + 4, 7, black);
      disk(g, x, y, i === s.active ? 7 : 5, red);
      disk(g, x - 1, y - 2, 2, white);
    });
    // Registration pencil strokes, not connections between exhibits.
    path(
      g,
      [
        [68, 340],
        [76, 354],
        [132, 349],
      ],
      "#555555",
      2,
    );
    path(
      g,
      [
        [737, 298],
        [742, 306],
        [769, 300],
      ],
      "#555555",
      2,
    );
  }

  function lamp(g, lit) {
    box(g, 0, 0, 190, 126, mid);
    box(g, 3, 3, 184, 120, "#383838");
    for (let j = 0; j < 4; j++) {
      box(g, 11 + j * 46, 7, 33, 78, j % 2 ? "#606060" : "#777777");
      box(g, 14 + j * 46, 10, 26, 62, "#444444");
    }
    path(
      g,
      [
        [0, 120],
        [190, 99],
        [190, 126],
        [0, 126],
      ],
      light,
      0,
      true,
    );
    path(
      g,
      [
        [24, 126],
        [49, 87],
        [100, 87],
        [120, 122],
      ],
      black,
      0,
      true,
    );
    path(
      g,
      [
        [53, 85],
        [61, 40],
        [88, 26],
      ],
      light,
      4,
    );
    path(
      g,
      [
        [82, 23],
        [100, 17],
        [114, 37],
        [82, 44],
      ],
      white,
      0,
      true,
    );
    if (lit)
      path(
        g,
        [
          [90, 46],
          [112, 41],
          [153, 84],
          [77, 92],
        ],
        "#aaaaaa",
        0,
        true,
      );
    box(g, 29, 91, 97, 5, white);
  }
  function filmFrame(g, i, x, y, w, h, active) {
    g.save();
    g.translate(x, y);
    g.scale(w / 190, h / 126);
    if (i === 2) {
      box(g, 0, 0, 190, 126, black);
      for (let row = 0; row < 5; row++)
        for (let col = 0; col < 11; col++)
          box(g, col * 18 + 5, row * 22 + 14, 2, 2, mid);
      path(
        g,
        [
          [75, 62],
          [115, 62],
        ],
        mid,
        4,
      );
    } else if (i === 0) {
      stair(g, 0, 0, 190, 126);
    } else {
      lamp(g, i === 3);
    }
    g.restore();
    if (active) {
      const d = 12;
      [
        [0, 0, 1, 1],
        [w, 0, -1, 1],
        [0, h, 1, -1],
        [w, h, -1, -1],
      ].forEach(([dx, dy, a, b]) => {
        path(
          g,
          [
            [x + dx + a * d, y + dy],
            [x + dx, y + dy],
            [x + dx, y + dy + b * d],
          ],
          blue,
          4,
        );
      });
    }
  }
  function film(g, s) {
    // A continuous strip advances through a fixed optical gate.
    const spacing = 265,
      center = 450,
      top = 120;
    g.save();
    g.translate(0, 4);
    g.rotate(-0.022);
    box(g, -35, top - 39, 1000, 237, "#777777");
    box(g, -35, top - 35, 1000, 230, dark);
    for (let i = -1; i < 5; i++) {
      const left = center + (i - s.travel) * spacing - 115;
      if (left > 925 || left + 250 < 0) continue;
      for (let k = 0; k < 8; k++) {
        const kx = left + k * 33;
        box(g, kx, top - 27, 19, 12, light);
        box(g, kx, top + 174, 19, 12, light);
      }
      if (i < 0 || i > 3) {
        outline(g, left, top, 232, 153, mid);
        continue;
      }
      filmFrame(g, i, left, top, 232, 153, i === s.index);
      type(
        g,
        i === 2 ? "--" : "0" + (i === 3 ? 3 : i + 1),
        left,
        top + 170,
        15,
        light,
      );
    }
    g.restore();
    path(
      g,
      [
        [427, 67],
        [473, 67],
        [450, 86],
      ],
      blue,
      0,
      true,
    );
    path(
      g,
      [
        [450, 327],
        [438, 342],
        [462, 342],
      ],
      blue,
      0,
      true,
    );
    for (let i = 0; i < 25; i++) {
      const x = 135 + i * 26.2;
      box(g, x, 362, 2, i % 4 === 0 ? 14 : 6, mid);
    }
  }

  const peaks = [12, 19, 29, 37, 48, 54, 67, 75, 84, 93];
  const heights = [0.22, 0.54, 0.32, 0.82, 0.16, 0.47, 1, 0.28, 0.59, 0.19];
  function scope(g, s) {
    // A bench instrument, with a folded CRT bezel and a knurled range dial.
    path(
      g,
      [
        [90, 108],
        [117, 72],
        [783, 72],
        [811, 104],
      ],
      mid,
      0,
      true,
    );
    box(g, 90, 104, 721, 234, mid);
    outline(g, 96, 109, 709, 220, light, 4);
    box(g, 114, 335, 81, 12, dark);
    box(g, 697, 335, 81, 12, dark);
    box(g, 119, 128, 473, 177, dark);
    outline(g, 125, 133, 461, 166, light, 3);
    box(g, 136, 145, 440, 141, black);
    for (let i = 0; i < 10; i++)
      path(
        g,
        [
          [150 + i * 45, 150],
          [150 + i * 45, 279],
        ],
        "#333333",
        2,
      );
    for (let i = 0; i < 5; i++)
      path(
        g,
        [
          [145, 155 + i * 29],
          [570, 155 + i * 29],
        ],
        "#333333",
        2,
      );
    path(
      g,
      [
        [145, 268],
        [568, 268],
      ],
      mid,
      3,
    );
    peaks.forEach((p, i) => {
      const x = 148 + p * 4.4,
        group = p < 34 ? 0 : p < 62 ? 1 : 2;
      const y = 268 - heights[i] * 109;
      path(
        g,
        [
          [x, 267],
          [x, y],
        ],
        group === s.active ? blue : light,
        group === s.active ? 5 : 3,
      );
      if (group === s.active) box(g, x - 3, y - 2, 7, 4, white);
    });
    const center = [247, 356, 481][s.active];
    path(
      g,
      [
        [center - 9, 151],
        [center + 9, 151],
        [center, 162],
      ],
      blue,
      0,
      true,
    );
    box(g, 604, 128, 180, 177, "#5a5a5a");
    for (let j = 0; j < 5; j++) box(g, 622, 140 + j * 6, 85, 2, dark);
    disk(g, 693, 231, 51, black);
    disk(g, 693, 231, 45, light);
    disk(g, 693, 231, 37, mid);
    for (let j = 0; j < 18; j++) {
      const a = (j * Math.PI) / 9;
      path(
        g,
        [
          [693 + 40 * Math.cos(a), 231 + 40 * Math.sin(a)],
          [693 + 45 * Math.cos(a), 231 + 45 * Math.sin(a)],
        ],
        dark,
        2,
      );
    }
    const a = -2.55 + s.travel * 0.99;
    path(
      g,
      [
        [693, 231],
        [693 + 31 * Math.cos(a), 231 + 31 * Math.sin(a)],
      ],
      black,
      6,
    );
    disk(g, 762, 150, 6, blue);
    for (const [x, y] of [
      [105, 117],
      [795, 117],
      [105, 316],
      [795, 316],
    ]) {
      disk(g, x, y, 4, black);
      path(
        g,
        [
          [x - 2, y + 1],
          [x + 2, y - 1],
        ],
        light,
        1.5,
      );
    }
  }
  const scenes = {
    board: { size: 3, render: board },
    film: { size: 4, render: film },
    scope: { size: 3, render: scope },
  };

  // Sample the original drawings into a printable ASCII palette. The output
  // surface only receives text. Coloured ink is reserved for thread and focus.
  const chars = " .,:;-~=+!*ox%#@";
  const inks = [
    "#342b27",
    "#514239",
    "#856c57",
    "#aa8970",
    "#c6a889",
    "#e6c6a3",
    "#e9d2b0",
    "#fff0d0",
    "#ff7654",
    "#da5842",
    "#aee4e3",
  ];
  // ANSI-style paper behind light characters makes the negative legible at thumbnail sizes.
  const paperInks = [
    "",
    "",
    "#2d2925",
    "#3c342d",
    "#574a3b",
    "#7a6652",
    "#a88e72",
    "#c8ae8c",
    "#9f3024",
    "#702e24",
    "#508a8b",
  ];
  const COLS = 204,
    ROWS = 68;
  function glyphAt(r, g, b, x, y) {
    if (r > g * 1.6 && r > 54)
      return (r > 154 ? 8 : 9) * 16 + (r > 154 ? 15 : 12);
    if (b > r * 1.25 && g > r * 1.12 && b > 67) return 10 * 16 + 14;
    const gain = r / 255;
    if (gain < 0.045) return 0;
    const grain = ((x * 17 + y * 29 + x * y * 7) % 23) / 23 - 0.5;
    const tone = clamp(Math.round(gain * 7 + 0.32 + grain * 0.42), 1, 7);
    const symbol = clamp(Math.round(2 + gain * 10 + grain * 5), 1, 15);
    return tone * 16 + symbol;
  }
  function hit(scene, x, y) {
    if (scene === "scope") {
      if (x >= 612 && x <= 782 && y >= 153 && y <= 303) return "dial";
      if (x < 126 || x > 586 || y < 128 || y > 304) return -1;
      return x < 298 ? 0 : x < 411 ? 1 : 2;
    }
    if (scene === "film") return y >= 75 && y <= 339 ? "strip" : -1;
    return cards.findIndex((c) => {
      const dx = x - c.x,
        dy = y - c.y,
        lx = dx * Math.cos(c.a) + dy * Math.sin(c.a),
        ly = dy * Math.cos(c.a) - dx * Math.sin(c.a);
      return lx >= 0 && lx <= c.w && ly >= 0 && ly <= c.h;
    });
  }
  const descriptions = {
    board:
      "Доска с тремя материалами. Потяните карточку за край или выберите её стрелками.",
    film: "Контактный лист. Тяните плёнку или листайте стрелками. Третья позиция — пропуск.",
    scope:
      "Спектрометр. Выберите участок экрана или поверните ручку. Доступны стрелки.",
  };
  class NitAscii extends HTMLElement {
    static get observedAttributes() {
      return ["scene", "index", "legends"];
    }
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).innerHTML =
        '<style>:host{display:block;position:relative;aspect-ratio:900/440;min-width:0;background-color:var(--nit-ascii-ground,#1d1b19);background-image:radial-gradient(#b28a521c .65px,transparent .8px);background-size:11px 9px}canvas{display:block;width:100%;height:100%;touch-action:pan-y}canvas:focus-visible{outline:2px solid #a7d7d4;outline-offset:-4px}</style><canvas tabindex="0" role="slider" aria-valuemin="1" aria-orientation="horizontal"></canvas>';
      this.canvas = this.shadowRoot.querySelector("canvas");
      this.output = this.canvas.getContext("2d", { alpha: true });
      const source = document.createElement("canvas");
      source.width = COLS;
      source.height = ROWS;
      this.plate = source.getContext("2d", { willReadFrequently: true });
      this.motion = matchMedia("(prefers-reduced-motion: reduce)");
      this.frame = 0;
      this.visible = true;
      this.reset();
    }
    reset() {
      this.hover = -1;
      this.px = 0;
      this.py = 0;
      this.angleX = 0;
      this.angleY = 0;
      this.travel = this.index;
      this.impulse = 0;
      this.drag = null;
      this.held = -1;
      this.liftX = 0;
      this.liftY = 0;
      this.aimX = 0;
      this.aimY = 0;
    }
    get scene() {
      const name = this.getAttribute("scene");
      return Object.hasOwn(scenes, name) ? name : "board";
    }
    get index() {
      return clamp(
        Math.round(Number(this.getAttribute("index")) || 0),
        0,
        scenes[this.scene].size - 1,
      );
    }
    set index(n) {
      this.setAttribute("index", String(n));
    }
    connectedCallback() {
      this.reset();
      this.listeners = new AbortController();
      const options = { signal: this.listeners.signal },
        c = this.canvas;
      c.addEventListener("pointermove", (e) => this.onMove(e), options);
      c.addEventListener("pointerdown", (e) => this.onDown(e), options);
      c.addEventListener("pointerup", (e) => this.onUp(e), options);
      c.addEventListener("pointercancel", () => this.clearPointer(), options);
      c.addEventListener(
        "lostpointercapture",
        () => {
          if (this.drag) this.clearPointer();
        },
        options,
      );
      c.addEventListener(
        "pointerleave",
        () => {
          if (!this.drag) this.clearPointer();
        },
        options,
      );
      c.addEventListener(
        "keydown",
        (e) => {
          let n = this.index;
          if (e.key === "ArrowRight" || e.key === "ArrowUp") n++;
          else if (e.key === "ArrowLeft" || e.key === "ArrowDown") n--;
          else if (e.key === "Home") n = 0;
          else if (e.key === "End") n = scenes[this.scene].size - 1;
          else return;
          e.preventDefault();
          this.select(n);
        },
        options,
      );
      this.motion.addEventListener("change", () => this.invalidate(), options);
      this.resize = new ResizeObserver(() => this.invalidate());
      this.resize.observe(this);
      this.visibility = new IntersectionObserver(([entry]) => {
        this.visible = entry.isIntersecting;
        if (this.visible) this.invalidate();
      });
      this.visibility.observe(this);
      this.updateLabel();
      this.invalidate();
    }
    disconnectedCallback() {
      this.resize?.disconnect();
      this.visibility?.disconnect();
      this.listeners?.abort();
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
    attributeChangedCallback(name, oldValue, newValue) {
      if (oldValue === newValue) return;
      if (name === "scene") this.reset();
      this.updateLabel();
      this.invalidate();
    }
    updateLabel() {
      const i = this.index;
      this.canvas.setAttribute("aria-label", descriptions[this.scene]);
      this.canvas.setAttribute(
        "aria-valuemax",
        String(scenes[this.scene].size),
      );
      this.canvas.setAttribute("aria-valuenow", String(i + 1));
      this.canvas.setAttribute("aria-valuetext", names[this.scene][i]);
    }
    select(n) {
      this.hover = -1;
      const selected = clamp(n, 0, scenes[this.scene].size - 1);
      const changed = selected !== this.index;
      this.index = selected;
      this.impulse = performance.now();
      this.invalidate();
      if (changed)
        this.dispatchEvent(
          new CustomEvent("nit-select", {
            bubbles: true,
            composed: true,
            detail: { scene: this.scene, index: selected },
          }),
        );
    }
    point(e) {
      const r = this.canvas.getBoundingClientRect();
      return [
        ((e.clientX - r.left) * W) / r.width,
        ((e.clientY - r.top) * H) / r.height,
      ];
    }
    clearPointer() {
      this.drag = null;
      this.hover = -1;
      this.px = 0;
      this.py = 0;
      this.aimX = 0;
      this.aimY = 0;
      this.invalidate();
    }
    onDown(e) {
      if (!e.isPrimary || e.button !== 0) return;
      const [x, y] = this.point(e),
        target = hit(this.scene, x, y);
      if (target === -1) return;
      this.drag = { x, y, index: this.index, target };
      this.canvas.setPointerCapture(e.pointerId);
      if (this.scene === "board") {
        this.held = target;
        this.liftX = 0;
        this.liftY = 0;
        this.select(target);
        this.hover = target;
      }
      this.canvas.focus({ preventScroll: true });
    }
    onMove(e) {
      if (!e.isPrimary) return;
      const [x, y] = this.point(e),
        target = hit(this.scene, x, y);
      const d = this.drag;
      this.canvas.style.cursor = d
        ? "grabbing"
        : target === "dial" || target === "strip"
          ? "grab"
          : target !== -1
            ? "pointer"
            : "default";
      this.px = clamp((x - 450) / 450, -1, 1);
      this.py = clamp((y - 220) / 220, -1, 1);
      this.hover = typeof target === "number" ? target : -1;
      if (d && this.scene === "board") {
        this.hover = d.target;
        this.aimX = clamp(x - d.x, -60, 60);
        this.aimY = clamp(y - d.y, -44, 44);
      }
      if (d && this.scene === "film")
        this.select(d.index + Math.round((d.x - x) / 130));
      if (d && d.target === "dial")
        this.select(d.index + Math.round((x - d.x + d.y - y) / 48));
      this.invalidate();
    }
    onUp(e) {
      if (!this.drag) return;
      const [x, y] = this.point(e),
        d = this.drag;
      this.drag = null;
      if (Math.hypot(x - d.x, y - d.y) < 10) {
        if (d.target === "dial") this.select((this.index + 1) % 3);
        else if (d.target === "strip") {
          const offset = Math.round((x - 450) / 265);
          this.select(this.index + offset);
        } else this.select(d.target);
      }
      this.aimX = 0;
      this.aimY = 0;
      if (this.scene === "board") this.impulse = performance.now();
      if (this.canvas.hasPointerCapture(e.pointerId))
        this.canvas.releasePointerCapture(e.pointerId);
      this.canvas.style.cursor = "pointer";
      this.invalidate();
    }
    invalidate() {
      if (this.isConnected && this.visible && !this.frame)
        this.frame = requestAnimationFrame((t) => {
          this.frame = 0;
          this.paint(t);
        });
    }
    paint(t) {
      const c = this.canvas,
        r = c.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dpr = clamp(devicePixelRatio || 1, 1.5, 2);
      const w = Math.round(r.width * dpr),
        h = Math.round(r.height * dpr);
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const still = this.motion.matches,
        ease = still ? 1 : 0.27;
      this.angleX += (this.px - this.angleX) * ease;
      this.angleY += (this.py - this.angleY) * ease;
      this.travel += (this.index - this.travel) * ease;
      this.liftX += (this.aimX - this.liftX) * ease;
      this.liftY += (this.aimY - this.liftY) * ease;
      const elapsed = t - this.impulse;
      const pulse =
        this.scene === "board" && this.impulse > 0 && elapsed < 460 && !still;
      const state = {
        index: this.index,
        active: this.hover < 0 ? this.index : this.hover,
        travel: this.travel,
        held: this.held,
        liftX: this.liftX,
        liftY: this.liftY,
        px: this.angleX,
        py: this.angleY,
        pluck: pulse
          ? Math.sin(elapsed / 39) * Math.exp(-elapsed / 145) * 21
          : 0,
        reduced: still,
      };
      const g = this.plate;
      g.setTransform(COLS / W, 0, 0, ROWS / H, 0, 0);
      box(g, 0, 0, W, H, "#000000");
      scenes[this.scene].render(g, state);
      const pixels = g.getImageData(0, 0, COLS, ROWS).data,
        out = this.output;
      out.clearRect(0, 0, w, h);
      if (this.scene === "board") {
        if (!this.cork || this.cork.width !== w || this.cork.height !== h)
          this.makeCork(w, h);
        out.drawImage(this.cork, 0, 0);
      }
      const cw = w / COLS,
        ch = h / ROWS;
      // Rasterise the palette once at the target DPI. Each painted tile contains one ASCII glyph.
      if (this.tileW !== cw || this.tileH !== ch) this.makeAtlas(cw, ch);
      for (let y = 0; y < ROWS; y++)
        for (let x = 0; x < COLS; x++) {
          const off = (y * COLS + x) * 4;
          const code = glyphAt(
            pixels[off],
            pixels[off + 1],
            pixels[off + 2],
            x,
            y,
          );
          if (!code) continue;
          out.drawImage(
            this.atlas,
            (code % 16) * this.aw,
            Math.floor(code / 16) * this.ah,
            this.aw,
            this.ah,
            Math.round(x * cw),
            Math.round(y * ch),
            Math.max(1, Math.round((x + 1) * cw) - Math.round(x * cw)),
            Math.max(1, Math.round((y + 1) * ch) - Math.round(y * ch)),
          );
        }
      if (this.scene === "board") {
        out.save();
        out.scale(w / W, h / H);
        out.font = "bold 11px monospace";
        out.textBaseline = "middle";
        // подписи булавок: атрибут legends (JSON-массив строк) — коды материалов дела; без него — учебные
        let custom = [];
        try {
          custom = JSON.parse(this.getAttribute("legends") || "[]");
        } catch (e) {
          custom = [];
        }
        const legends = [
          [102, 336, custom[0] || "[ A / 17 ]"],
          [391, 392, custom[1] || "[ B / 42 ]"],
          [606, 300, custom[2] || "[ R / 04 ]"],
        ];
        legends.forEach(([x, y, label], i) => {
          out.fillStyle = i === state.active ? "#f0c6a4" : "#ac9f8b";
          out.fillText(label, x, y);
        });
        out.restore();
      }
      if (
        !still &&
        (pulse ||
          Math.abs(this.liftX - this.aimX) + Math.abs(this.liftY - this.aimY) >
            0.2 ||
          Math.abs(this.travel - this.index) > 0.006 ||
          (this.scene === "board" &&
            Math.abs(this.angleX - this.px) + Math.abs(this.angleY - this.py) >
              0.025))
      )
        this.invalidate();
    }
    makeCork(w, h) {
      const texture = document.createElement("canvas");
      texture.width = w;
      texture.height = h;
      const g = texture.getContext("2d");
      g.scale(w / W, h / H);
      g.fillStyle = "#322922";
      g.fillRect(0, 0, W, H);
      // Fixed seed keeps the flecks and old pin marks anchored when a card moves.
      let seed = 305;
      const sample = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const grain = ".,':-~";
      for (let i = 0; i < 3200; i++) {
        const x = sample() * W,
          y = sample() * H,
          k = sample();
        g.font = (k > 0.86 ? "9" : "6") + "px monospace";
        g.fillStyle = k > 0.82 ? "#4c3b2e" : k > 0.48 ? "#3f3329" : "#2a231e";
        g.fillText(grain[Math.floor(sample() * grain.length)], x, y);
      }
      g.font = "11px monospace";
      g.fillStyle = "#211c18";
      [
        [54, 83],
        [344, 172],
        [551, 138],
        [802, 309],
        [224, 358],
      ].forEach(([x, y]) => g.fillText("o", x, y));
      this.cork = texture;
    }
    makeAtlas(cw, ch) {
      this.tileW = cw;
      this.tileH = ch;
      this.aw = Math.max(9, Math.ceil(cw));
      this.ah = Math.max(14, Math.ceil(ch));
      const a = document.createElement("canvas");
      a.width = this.aw * 16;
      a.height = this.ah * inks.length;
      const g = a.getContext("2d");
      g.font =
        "bold " + Math.min(this.ah * 0.98, this.aw * 1.66) + "px monospace";
      g.textAlign = "center";
      g.textBaseline = "middle";
      inks.forEach((ink, row) => {
        Array.from(chars).forEach((symbol, col) => {
          if (paperInks[row]) {
            g.fillStyle = paperInks[row];
            g.fillRect(col * this.aw, row * this.ah, this.aw, this.ah);
          }
          g.fillStyle = ink;
          g.fillText(symbol, (col + 0.5) * this.aw, (row + 0.51) * this.ah);
        });
      });
      this.atlas = a;
    }
  }
  const names = {
    board: ["Лестничный пролёт", "Гардеробный номерок", "Катушка записи"],
    film: ["Лестница", "Стол у окна", "Пропуск в съёмке", "Включённая лампа"],
    scope: ["Левый участок", "Средний участок", "Правый участок"],
  };
  if (!customElements.get("nit-ascii"))
    customElements.define("nit-ascii", NitAscii);
})();
