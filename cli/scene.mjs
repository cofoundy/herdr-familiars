// The room a hire sleeps in: an isometric desk at night, drawn on the same 30° grid and light as its face
// (top light, right side its own color, left side dark). No text in the SVG: the card writes over it.
import { faceSvg } from "./rules.mjs";

const C30 = Math.cos(Math.PI / 6), S30 = 0.5;
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a, p, b) => "#" + hex(a).map((x, i) => Math.round(x * (1 - p) + hex(b)[i] * p).toString(16).padStart(2, "0")).join("").toUpperCase();
const MIDNIGHT = "#020916";

/** Tones of a surface lit like the faces: top, right (+x), left (+y). */
const tones = (c) => ({ top: mix(c, 0.3, "#FFFFFF"), right: c, left: mix(c, 0.38, MIDNIGHT) });

/** The room, plus where the hire's head is (fractions of the picture) so the card can float its Zzz there. */
export function scene(name, { night = true, unit = 26 } = {}) {
  const P = (x, y, z) => [(x - y) * C30 * unit, (x + y) * S30 * unit - z * unit];
  const pts = (list) => list.map(([x, y, z]) => P(x, y, z).map((v) => v.toFixed(1)).join(",")).join(" ");
  const poly = (list, fill, extra = "") => `<polygon points="${pts(list)}" fill="${fill}" stroke="${fill}" stroke-width="1.2" stroke-linejoin="round"${extra}/>`;
  // A box from (x,y,z) of size (w,d,h); only the three faces the viewer sees.
  const box = (x, y, z, w, d, h, c, extra = "") => {
    const t = tones(c);
    return poly([[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]], t.top, extra)
      + poly([[x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h]], t.right, extra)
      + poly([[x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h]], t.left, extra);
  };

  const N = 10, H = 6.2; // room size and wall height
  const wallL = night ? "#262B55" : "#3A3F78", wallR = night ? "#1D2148" : "#2E3368";
  const floor = night ? "#151936" : "#20255A";
  let s = "";

  // walls: x = 0 (left, faces +x) and y = 0 (right, faces +y); then the floor
  s += poly([[0, 0, 0], [0, N, 0], [0, N, H], [0, 0, H]], wallL);
  s += poly([[0, 0, 0], [N, 0, 0], [N, 0, H], [0, 0, H]], wallR);
  s += poly([[0, 0, 0], [N, 0, 0], [N, N, 0], [0, N, 0]], floor);
  // floor seams, faint
  for (let i = 2; i < N; i += 2) {
    s += `<polyline points="${pts([[i, 0, 0], [i, N, 0]])}" stroke="#FFFFFF" stroke-opacity="0.035" stroke-width="1"/>`;
    s += `<polyline points="${pts([[0, i, 0], [N, i, 0]])}" stroke="#FFFFFF" stroke-opacity="0.035" stroke-width="1"/>`;
  }
  // skirting
  s += poly([[0, 0, 0], [0, N, 0], [0, N, 0.25], [0, 0, 0.25]], mix(wallL, 0.35, MIDNIGHT));
  s += poly([[0, 0, 0], [N, 0, 0], [N, 0, 0.25], [0, 0, 0.25]], mix(wallR, 0.35, MIDNIGHT));

  // window on the right wall: night sky, a moon, a few stars
  const wx0 = 5.6, wx1 = 8.9, wz0 = 2.7, wz1 = 5.4;
  s += poly([[wx0 - 0.15, 0.01, wz0 - 0.15], [wx1 + 0.15, 0.01, wz0 - 0.15], [wx1 + 0.15, 0.01, wz1 + 0.15], [wx0 - 0.15, 0.01, wz1 + 0.15]], "#3B4178");
  s += poly([[wx0, 0.02, wz0], [wx1, 0.02, wz0], [wx1, 0.02, wz1], [wx0, 0.02, wz1]], night ? "#0A0E26" : "#7FB2E8");
  s += `<polyline points="${pts([[(wx0 + wx1) / 2, 0.03, wz0], [(wx0 + wx1) / 2, 0.03, wz1]])}" stroke="#3B4178" stroke-width="2.2"/>`;
  s += `<polyline points="${pts([[wx0, 0.03, (wz0 + wz1) / 2], [wx1, 0.03, (wz0 + wz1) / 2]])}" stroke="#3B4178" stroke-width="2.2"/>`;
  if (night) {
    const [mx, my] = P(8.1, 0.03, 4.75);
    s += `<circle cx="${mx}" cy="${my}" r="${unit * 0.42}" fill="#F4F5EE"/><circle cx="${mx + unit * 0.2}" cy="${my - unit * 0.12}" r="${unit * 0.36}" fill="#0A0E26"/>`;
    for (const [x, z, r] of [[6.1, 5.0, 1.3], [6.7, 4.4, 0.9], [7.6, 5.15, 1.1], [6.3, 3.3, 0.8], [8.4, 3.6, 1.0], [7.3, 3.0, 0.7]]) {
      const [sx, sy] = P(x, 0.03, z);
      s += `<circle cx="${sx}" cy="${sy}" r="${r}" fill="#F4F5EE" opacity="0.8"/>`;
    }
  }

  // a frame on the left wall (the hire's job, as a little chart) and a wall clock
  s += poly([[0.01, 1.4, 3.2], [0.01, 3.6, 3.2], [0.01, 3.6, 4.9], [0.01, 1.4, 4.9]], "#C4A5FF");
  s += poly([[0.02, 1.55, 3.35], [0.02, 3.45, 3.35], [0.02, 3.45, 4.75], [0.02, 1.55, 4.75]], "#141833");
  const bars = [[1.8, 0.5], [2.3, 0.9], [2.8, 0.7], [3.15, 1.15]];
  for (const [y, h] of bars) s += poly([[0.03, y, 3.5], [0.03, y + 0.28, 3.5], [0.03, y + 0.28, 3.5 + h], [0.03, y, 3.5 + h]], "#34D399", ' opacity="0.85"');
  // the clock lies in the left wall's plane: its axes are the wall's y and z
  const [cx, cy] = P(0.01, 6.6, 4.4);
  const wall = (r, fill, extra = "") => `<circle r="${r}" fill="${fill}" transform="matrix(${(-C30).toFixed(3)} ${S30} 0 -1 ${cx.toFixed(1)} ${cy.toFixed(1)})" ${extra}/>`;
  s += wall(unit * 0.62, "#F4F5EE") + wall(unit * 0.5, "#1B1F40");
  const hand = (dy, dz, c) => { const [x2, y2] = P(0.01, 6.6 + dy, 4.4 + dz); return `<line x1="${cx}" y1="${cy}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>`; };
  s += hand(0, 0.4, "#F4F5EE") + hand(0.3, -0.05, "#C4A5FF");

  // moonlight through the window, falling on the floor
  if (night) s += poly([[5.9, 0.3, 0.012], [9.0, 0.3, 0.012], [9.6, 3.9, 0.012], [6.5, 3.9, 0.012]], "#C4D4FF", ' opacity="0.07"');

  // rug under the hire, in its own color
  const color = /fill="(#[0-9A-F]{6})"/.exec(faceSvg(name, "awake").split("<polygon")[3])?.[1] ?? "#A78BFA";
  s += poly([[3.6, 4.6, 0.01], [8.6, 4.6, 0.01], [8.6, 8.9, 0.01], [3.6, 8.9, 0.01]], color, ' opacity="0.16"');

  // desk against the right wall, a monitor (off), a lamp (off) and a mug
  const desk = "#5A5F96";
  s += box(3.4, 0.4, 2.1, 4.9, 2.3, 0.28, desk);
  s += box(3.6, 0.6, 0, 0.3, 0.3, 2.1, mix(desk, 0.3, MIDNIGHT));
  s += box(7.9, 0.6, 0, 0.3, 0.3, 2.1, mix(desk, 0.3, MIDNIGHT));
  s += box(3.6, 2.3, 0, 0.3, 0.3, 2.1, mix(desk, 0.3, MIDNIGHT));
  s += box(7.9, 2.3, 0, 0.3, 0.3, 2.1, mix(desk, 0.3, MIDNIGHT));
  s += box(5.0, 0.9, 2.38, 0.8, 0.5, 0.12, "#2A2E4F"); // monitor foot
  s += box(5.3, 1.05, 2.5, 0.2, 0.2, 0.7, "#2A2E4F");
  s += box(4.3, 0.95, 3.1, 2.3, 0.22, 1.45, "#2A2E4F");
  s += poly([[4.42, 1.175, 3.22], [6.48, 1.175, 3.22], [6.48, 1.175, 4.43], [4.42, 1.175, 4.43]], night ? "#0B0F22" : "#9CC9FF");
  const [lx, ly] = P(6.35, 1.18, 3.32);
  s += `<circle cx="${lx}" cy="${ly}" r="1.8" fill="${night ? "#F59E0B" : "#34D399"}"/>`; // standby light
  s += box(7.2, 1.5, 2.38, 0.5, 0.5, 0.42, "#E8E6F5"); // mug
  s += box(3.85, 0.7, 2.38, 0.55, 0.55, 0.1, "#3B3F66"); // lamp base
  s += box(4.05, 0.9, 2.48, 0.12, 0.12, 1.4, "#3B3F66");
  s += box(3.8, 0.65, 3.85, 0.7, 0.7, 0.3, night ? "#4A4E7A" : "#FACC15");

  // a plant in the far corner
  s += box(0.5, 0.5, 0, 1.1, 1.1, 1.0, "#6B5B95");
  for (const [x, y, z, r] of [[1.05, 1.05, 1.9, 0.75], [0.8, 1.3, 1.5, 0.55], [1.35, 0.8, 1.55, 0.55], [1.05, 1.05, 2.5, 0.5]]) {
    const [px, py] = P(x, y, z);
    s += `<ellipse cx="${px}" cy="${py}" rx="${unit * r}" ry="${unit * r * 0.82}" fill="${night ? "#1F6B52" : "#2FA77A"}"/>`;
  }

  // the hire itself: its own face, asleep, sitting on the rug
  const size = unit * 4.4;
  const [hx, hy] = P(6.3, 6.6, 0);
  const face = faceSvg(name, night ? "asleep" : "awake").replace(' opacity="0.7"', "")
    .replace('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"', `<svg x="${(hx - size / 2).toFixed(1)}" y="${(hy - size * 0.86).toFixed(1)}" width="${size}" height="${size}"`);
  s += `<ellipse cx="${hx}" cy="${hy - unit * 0.05}" rx="${unit * 1.75}" ry="${unit * 0.7}" fill="#000000" opacity="0.28"/>` + face;

  // frame it
  const corners = [P(0, 0, H), P(N, 0, 0), P(0, N, 0), P(N, N, 0), P(0, 0, 0), P(N, 0, H), P(0, N, H)];
  const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
  const pad = unit * 0.6;
  const vb = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...ys) - Math.min(...ys) + 2 * pad];
  const head = [(hx + size * 0.28 - vb[0]) / vb[2], (hy - size * 0.78 - vb[1]) / vb[3]].map((v) => +v.toFixed(3));
  // drawn at twice its size: Herdr rasterizes an SVG at its declared size, and the card shows it smaller
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${(vb[2] * 2).toFixed(0)}" height="${(vb[3] * 2).toFixed(0)}" viewBox="${vb.map((v) => v.toFixed(1)).join(" ")}">${s}</svg>`;
  return { svg, ratio: +(vb[2] / vb[3]).toFixed(4), head };
}

export const sceneSvg = (name, opts) => scene(name, opts).svg;
