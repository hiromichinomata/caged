/**
 * 日本の楽譜でよくある「指板が横（上＝1弦・ナットが左）」のコードダイアグラムを SVG で描画する。
 * alphaTab 本体は縦型（弦が左右）固定のため、ここで横表記を別描画する。
 *
 * @param {number[]} frets 長さ6。1弦（高音弦）から順。0=オープン、-1=ミュート
 */

import cagedAtex from '../CAGED.atex?raw';

const DEFAULTS = {
  fretCount: 5,
  fretWidth: 18,
  stringGap: 12,
  nutX: 26,
  leftGutter: 18,
  rightGutter: 10,
  topPad: 18,
  bottomPad: 0
};

function escapeXml(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** @param {Partial<typeof DEFAULTS>} [options] */
export function jpChordDiagramOuterSize(options = {}) {
  const o = { ...DEFAULTS, ...options };
  const boardW = o.nutX + o.fretCount * o.fretWidth + o.rightGutter;
  const width = o.leftGutter + boardW;
  const height = o.topPad + 6 * o.stringGap + o.bottomPad;
  return { width, height };
}

export function createJpChordDiagramSvg(name, frets, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const { fretCount, fretWidth, stringGap, nutX, leftGutter, rightGutter, topPad, bottomPad } = o;

  const boardW = nutX + fretCount * fretWidth + rightGutter;
  const height = topPad + 6 * stringGap + bottomPad;
  const width = leftGutter + boardW;

  /** 各弦の中心＝横線と同じ Y（弦と弦の「間」に置かない） */
  const stringY = (i) => topPad + i * stringGap;

  const lines = [];
  const nutLineX = leftGutter + nutX;
  /** ゼロフレット列（○・×）の左側には弦の横線を引かない。横線はナット以右の指板のみ */
  const stringLineX1 = nutLineX;
  const stringLineX2 = leftGutter + boardW;

  // 弦の横線（上＝1弦）
  for (let i = 0; i < 6; i++) {
    const y = topPad + i * stringGap;
    lines.push(
      `<line x1="${stringLineX1}" y1="${y}" x2="${stringLineX2}" y2="${y}" stroke="#333" stroke-width="${i === 0 || i === 5 ? 1.2 : 0.9}" />`
    );
  }

  // ナット（太めの縦線）
  lines.push(
    `<line x1="${nutLineX}" y1="${topPad}" x2="${nutLineX}" y2="${topPad + 5 * stringGap}" stroke="#111" stroke-width="3" />`
  );

  // フレット線
  for (let f = 1; f <= fretCount; f++) {
    const x = leftGutter + nutX + f * fretWidth;
    lines.push(
      `<line x1="${x}" y1="${topPad}" x2="${x}" y2="${topPad + 5 * stringGap}" stroke="#333" stroke-width="1" />`
    );
  }

  const markers = [];
  for (let si = 0; si < 6; si++) {
    const y = stringY(si);
    const fret = frets[si];
    const cxOpen = leftGutter + nutX / 2;

    if (fret === -1) {
      markers.push(
        `<text x="${cxOpen}" y="${y}" dominant-baseline="middle" text-anchor="middle" font-size="13" font-weight="700" fill="#111">×</text>`
      );
    } else if (fret === 0) {
      markers.push(
        `<circle cx="${cxOpen}" cy="${y}" r="5" fill="none" stroke="#111" stroke-width="1.4" />`
      );
    } else {
      const cx = leftGutter + nutX + (fret - 0.5) * fretWidth;
      markers.push(
        `<circle cx="${cx}" cy="${y}" r="7" fill="#222" />`,
        `<text x="${cx}" y="${y}" dominant-baseline="middle" text-anchor="middle" font-size="11" font-weight="600" fill="#fff">${fret}</text>`
      );
    }
  }

  const title = escapeXml(name);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-label="コード ${title}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#fafafa" rx="4" />
  <text x="${width / 2}" y="12" text-anchor="middle" font-size="13" font-weight="700" fill="#111">${title}</text>
  ${lines.join('\n  ')}
  ${markers.join('\n  ')}
</svg>`;
}

/**
 * @param {{ name: string, frets: number[] }[]} chords
 * @param {Partial<typeof DEFAULTS>} [rowOptions] 列全体に共通の指板幅（高把位の和音向けに fretCount を広げる等）
 */
export function renderJpChordRow(container, chords, rowOptions = {}) {
  container.innerHTML = '';
  container.classList.add('jp-chord-row');

  for (const ch of chords) {
    const wrap = document.createElement('div');
    wrap.className = 'jp-chord-cell';
    wrap.innerHTML = createJpChordDiagramSvg(ch.name, ch.frets, rowOptions);
    container.appendChild(wrap);
  }
}

/** AlphaTex の `\chord ("名" 1弦…6弦)`（`x`＝ミュート）を出現順で列挙する */
const ATEX_CHORD_RE =
  /\\chord\s*\(\s*"([^"]*)"\s+((?:x|\d+)\s+(?:x|\d+)\s+(?:x|\d+)\s+(?:x|\d+)\s+(?:x|\d+)\s+(?:x|\d+))\s*\)/gi;

/** セクション境界（出現順を想定）。`CAGED.atex` のコメント行と揃える */
const ATEX_CMAJ_SECTION = /\/\/\s*C major\b/i;
const ATEX_MINOR_OPEN_SECTION = /\/\/\s*Minor open\b/i;
const ATEX_CMIN_CAGED_SECTION = /\/\/\s*C minor\b/i;

/**
 * @param {string} tex
 * @param {RegExp} re
 */
function matchIndex(tex, re) {
  const m = tex.match(re);
  return m?.index ?? tex.length;
}

/**
 * @param {string} tex
 * @returns {{ name: string, frets: number[], index: number }[]}
 */
function parseChordFretRowsFromAlphaTex(tex) {
  const out = [];
  let m;
  ATEX_CHORD_RE.lastIndex = 0;
  while ((m = ATEX_CHORD_RE.exec(tex)) !== null) {
    const name = m[1];
    const parts = m[2].trim().split(/\s+/);
    if (parts.length !== 6) continue;
    const frets = parts.map((p) => {
      const t = p.trim().toLowerCase();
      if (t === 'x') return -1;
      const n = Number.parseInt(t, 10);
      if (!Number.isFinite(n)) {
        throw new Error(`AlphaTex \\chord "${name}" のフレットが不正です: ${p}`);
      }
      return n;
    });
    out.push({ name, frets, index: m.index });
  }
  return out;
}

/**
 * @param {string} tex
 * @returns {{
 *   openMajor: { name: string, frets: number[] }[],
 *   cmajorCaged: { name: string, frets: number[] }[],
 *   minorOpen: { name: string, frets: number[] }[],
 *   cminorCaged: { name: string, frets: number[] }[]
 * }}
 */
export function chordDiagramSectionsFromAlphaTex(tex) {
  let i1 = matchIndex(tex, ATEX_CMAJ_SECTION);
  let i2 = matchIndex(tex, ATEX_MINOR_OPEN_SECTION);
  let i3 = matchIndex(tex, ATEX_CMIN_CAGED_SECTION);
  if (i2 < i1) i2 = i1;
  if (i3 < i2) i3 = i2;

  const openMajor = [];
  const cmajorCaged = [];
  const minorOpen = [];
  const cminorCaged = [];
  for (const row of parseChordFretRowsFromAlphaTex(tex)) {
    const { index, ...ch } = row;
    if (index < i1) openMajor.push(ch);
    else if (index < i2) cmajorCaged.push(ch);
    else if (index < i3) minorOpen.push(ch);
    else cminorCaged.push(ch);
  }
  return { openMajor, cmajorCaged, minorOpen, cminorCaged };
}

const {
  openMajor: cagedOpenChordsJp,
  cmajorCaged: cmajCagedChordsJp,
  minorOpen: minorOpenChordsJp,
  cminorCaged: cminCagedChordsJp
} = chordDiagramSectionsFromAlphaTex(cagedAtex);

export { cagedOpenChordsJp, cmajCagedChordsJp, minorOpenChordsJp, cminCagedChordsJp };

export const jpChordDefinitions = [
  ...cagedOpenChordsJp,
  ...cmajCagedChordsJp,
  ...minorOpenChordsJp,
  ...cminCagedChordsJp
];

/** @param {string} name */
export function jpChordEntryByName(name) {
  return jpChordDefinitions.find((c) => c.name === name) ?? null;
}

/** @param {number[]} frets */
export function jpDiagramOptionsForFrets(frets) {
  const maxFret = Math.max(0, ...frets.filter((f) => f > 0));
  if (maxFret <= 5) return {};
  return { fretCount: Math.min(15, maxFret + 1), fretWidth: 10 };
}
