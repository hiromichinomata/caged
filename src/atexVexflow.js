/**
 * AlphaTex (.atex) を alphaTab の {@link importer.ScoreLoader} でパースし、
 * VexFlow で **五線譜（標準記譜）＋タブ譜** を描画する。
 *
 * 制限: 複雑な奏法は未対応。ギターの和音・休符を想定。
 *
 * 五線の音高: alphaTab の `Note.realValue` は**実音（鳴っている高さ）**。
 * ト音記号のギター五線は慣例で**1オクターブ高く書く**（alphaTab 表示も同様）ため、
 * 弦楽器かつト音記号のときだけ五線用 MIDI に +12 する。タブのフレットは実音に対応したまま。
 */

import {
  Annotation,
  AnnotationHorizontalJustify,
  AnnotationVerticalJustify,
  BarlineType,
  Formatter,
  GhostNote,
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  TabNote,
  TabStave,
  Voice,
  VoiceMode
} from 'vexflow';
import { importer, model, Settings } from '@coderline/alphatab';

const { ScoreLoader } = importer;
const { Duration, Clef } = model;

/** @param {number} midi */
function midiToKey(midi) {
  const names = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
  const octave = Math.floor(midi / 12) - 1;
  return `${names[midi % 12]}/${octave}`;
}

/** @param {number} d alphaTab Duration */
function durationToVf(d) {
  const m = {
    [Duration.QuadrupleWhole]: 'w',
    [Duration.DoubleWhole]: '1',
    [Duration.Whole]: 'w',
    [Duration.Half]: 'h',
    [Duration.Quarter]: 'q',
    [Duration.Eighth]: '8',
    [Duration.Sixteenth]: '16',
    [Duration.ThirtySecond]: '32',
    [Duration.SixtyFourth]: '64',
    [Duration.OneHundredTwentyEighth]: '128',
    [Duration.TwoHundredFiftySixth]: '256'
  };
  return m[d] ?? 'q';
}

/** @param {model.Clef} clef */
function clefToVf(clef) {
  switch (clef) {
    case Clef.F4:
      return 'bass';
    case Clef.C3:
    case Clef.C4:
      return 'alto';
    case Clef.Neutral:
      return 'percussion';
    case Clef.G2:
    default:
      return 'treble';
  }
}

/**
 * alphaTab: 1弦=最細=タブ最下線。VexFlow TabNote: str 1=最上線（細弦）。
 * @param {number} alphaString 1..n
 * @param {number} nStrings
 */
function alphaStringToVfStr(alphaString, nStrings) {
  return nStrings + 1 - alphaString;
}

/** @param {import('@coderline/alphatab').model.Staff} staff */
function stringCountForStaff(staff) {
  const t = staff.tuning;
  if (t && t.length > 0) return t.length;
  return 6;
}

/**
 * 五線譜に書くための MIDI（ギター＋ト音記号は実音より +12）。
 * @param {import('@coderline/alphatab').model.Note} note
 * @param {import('@coderline/alphatab').model.Staff} staff
 * @param {string} clefStr VexFlow clef id（'treble' | 'bass' | …）
 */
function writtenMidiForStave(note, staff, clefStr) {
  let m = note.realValue;
  if (staff.isStringed && clefStr === 'treble') {
    m += 12;
  }
  const disp = staff.displayTranspositionPitch;
  if (disp) m += disp;
  return m;
}

/**
 * @param {import('@coderline/alphatab').model.Beat} beat
 * @param {import('@coderline/alphatab').model.Staff} staff
 * @param {string} clefStr
 */
function beatToStaveNote(beat, staff, clefStr) {
  const dur = durationToVf(beat.duration);
  const dots = beat.dots || 0;

  if (beat.isEmpty || beat.isRest || beat.notes.length === 0) {
    const sn = new StaveNote({
      keys: ['b/4'],
      duration: dur,
      dots,
      type: 'r'
    });
    addBeatText(sn, beat, staff);
    return sn;
  }

  const notes = beat.notes.filter((n) => n.isVisible);
  if (notes.length === 0) {
    return new StaveNote({
      keys: ['b/4'],
      duration: dur,
      dots,
      type: 'r'
    });
  }

  const keys = [...new Set(notes.map((n) => midiToKey(writtenMidiForStave(n, staff, clefStr))))].sort((a, b) => {
    return keyToMidi(a) - keyToMidi(b);
  });

  const sn = new StaveNote({
    keys,
    duration: dur,
    dots,
    autoStem: true
  });
  addBeatText(sn, beat, staff);
  return sn;
}

/**
 * @param {import('@coderline/alphatab').model.Beat} beat
 * @param {number} nStrings
 */
function beatToTabNote(beat, nStrings) {
  const dur = durationToVf(beat.duration);
  const dots = beat.dots || 0;

  if (beat.isEmpty || beat.isRest || beat.notes.length === 0) {
    return new GhostNote({ duration: dur, dots });
  }

  const notes = beat.notes.filter((n) => n.isVisible && n.isStringed);
  if (notes.length === 0) {
    return new GhostNote({ duration: dur, dots });
  }

  const positions = notes
    .map((n) => ({
      str: alphaStringToVfStr(n.string, nStrings),
      fret: n.fret < 0 || n.isDead ? 'x' : n.fret
    }))
    .sort((a, b) => a.str - b.str);

  const drawStem =
    beat.duration !== Duration.Whole &&
    beat.duration !== Duration.DoubleWhole &&
    beat.duration !== Duration.QuadrupleWhole;

  return new TabNote({ positions, duration: dur, dots }, drawStem);
}

function keyToMidi(key) {
  const [n, o] = key.split('/');
  const names = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
  const oct = Number(o);
  const idx = names.indexOf(n.toLowerCase());
  if (idx < 0) return 0;
  return (oct + 1) * 12 + idx;
}

/**
 * @param {StaveNote} sn
 * @param {import('@coderline/alphatab').model.Beat} beat
 * @param {import('@coderline/alphatab').model.Staff} staff
 */
function addBeatText(sn, beat, staff) {
  let label = beat.text;
  if (!label && beat.chordId && staff.chords) {
    const ch = staff.getChord(beat.chordId);
    if (ch?.name) label = ch.name;
  }
  if (!label) return;

  const ann = new Annotation(label)
    .setFont('sans-serif', 10)
    .setVerticalJustification(AnnotationVerticalJustify.TOP)
    .setJustification(AnnotationHorizontalJustify.CENTER);
  sn.addModifier(ann, 0);
}

/**
 * 標準譜用 Staff とタブ用 Staff（同一または別）を解決する。
 * @param {import('@coderline/alphatab').model.Track} track
 */
function resolveStaves(track) {
  const std =
    track.staves.find((s) => s.showStandardNotation) ||
    track.staves[0] ||
    null;
  if (!std) return { std: null, tab: null };

  if (std.showTablature) {
    return { std, tab: std };
  }

  const tabOnly = track.staves.find((s) => s.showTablature && s !== std) || std;
  return { std, tab: tabOnly };
}

/**
 * @param {HTMLElement} container
 * @param {string} tex AlphaTex ソース
 */
export async function renderAtexWithVexflow(container, tex) {
  await document.fonts.ready;

  container.innerHTML = '';
  const inner = document.createElement('div');
  inner.className = 'vexflow-inner';
  container.appendChild(inner);

  let score;
  try {
    score = ScoreLoader.loadAlphaTex(tex, new Settings());
  } catch (e) {
    inner.textContent = `AlphaTex の読み込みに失敗しました: ${e?.message ?? e}`;
    return;
  }

  const track = score.tracks[0];
  if (!track?.staves?.length) {
    inner.textContent = 'トラックがありません。';
    return;
  }

  const { std: stdStaff, tab: tabStaff } = resolveStaves(track);
  if (!stdStaff) {
    inner.textContent = 'Staff がありません。';
    return;
  }

  const showTab = tabStaff?.showTablature ?? false;
  const nStrings = stringCountForStaff(tabStaff ?? stdStaff);

  const measureWidth = 168;
  const leftMargin = 20;
  const barCount = stdStaff.bars.length;
  const totalW = leftMargin + barCount * measureWidth + 40;

  const yTop = 36;
  const yTab = 118;
  const renderH = showTab ? 280 : 220;

  const renderer = new Renderer(inner, Renderer.Backends.SVG);
  renderer.resize(totalW, renderH);
  const ctx = renderer.getContext();

  let x = leftMargin;

  for (let bi = 0; bi < barCount; bi++) {
    const stdBar = stdStaff.bars[bi];
    const tabBar =
      showTab && tabStaff && tabStaff !== stdStaff
        ? tabStaff.bars[bi] ?? stdBar
        : stdBar;

    const mb = stdBar.masterBar;
    const timeStr = `${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator}`;
    const clefStr = clefToVf(stdBar.clef ?? stdStaff.bars[0]?.clef ?? Clef.G2);

    const stave = new Stave(x, yTop, measureWidth);
    if (bi === 0) {
      stave.addClef(clefStr).addTimeSignature(timeStr);
    } else {
      stave.setBegBarType(BarlineType.SINGLE);
    }
    if (bi === barCount - 1) {
      stave.setEndBarType(BarlineType.END);
    }

    const stdVoice0 = stdBar.voices[0];
    const stdTickables = [];
    for (const beat of stdVoice0.beats) {
      stdTickables.push(beatToStaveNote(beat, stdStaff, clefStr));
    }

    if (showTab) {
      const tabStave = new TabStave(x, yTab, measureWidth, { numLines: nStrings });
      if (bi === 0) {
        tabStave.addTabGlyph();
      } else {
        tabStave.setBegBarType(BarlineType.SINGLE);
      }
      if (bi === barCount - 1) {
        tabStave.setEndBarType(BarlineType.END);
      }

      const tabVoice0 = tabBar.voices[0];
      const tabTickables = [];
      for (const beat of tabVoice0.beats) {
        tabTickables.push(beatToTabNote(beat, nStrings));
      }

      if (stdTickables.length > 0 && tabTickables.length > 0) {
        const nv = new Voice(timeStr).setMode(VoiceMode.SOFT).addTickables(stdTickables);
        const tv = new Voice(timeStr).setMode(VoiceMode.SOFT).addTickables(tabTickables);

        new Formatter().joinVoices([nv]).joinVoices([tv]).formatToStave([nv, tv], stave);

        stave.setContext(ctx).draw();
        tabStave.setContext(ctx).draw();

        nv.setContext(ctx).setStave(stave).drawWithStyle();
        tv.setContext(ctx).setStave(tabStave).drawWithStyle();

        new StaveConnector(stave, tabStave).setType('brace').setContext(ctx).draw();
      } else {
        stave.setContext(ctx).draw();
        tabStave.setContext(ctx).draw();
      }
    } else {
      if (stdTickables.length === 0) {
        stave.setContext(ctx).draw();
        x += measureWidth;
        continue;
      }
      const vfVoice = new Voice(timeStr).setMode(VoiceMode.SOFT).addTickables(stdTickables);
      new Formatter().joinVoices([vfVoice]).formatToStave([vfVoice], stave);
      stave.setContext(ctx).draw();
      vfVoice.setContext(ctx).setStave(stave).drawWithStyle();
    }

    x += measureWidth;
  }
}
