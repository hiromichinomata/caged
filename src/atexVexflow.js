/**
 * AlphaTex (.atex) を alphaTab の {@link importer.ScoreLoader} でパースし、
 * VexFlow で **五線譜（標準記譜）＋タブ譜** を描画する。
 *
 * 制限: 複雑な奏法は未対応。ギターの和音・休符を想定。
 *
 * 五線の音高: alphaTab の `Note.realValue` は**実音（鳴っている高さ）**。
 * ト音記号のギター五線は慣例で**1オクターブ高く書く**（alphaTab 表示も同様）ため、
 * 弦楽器かつト音記号のときだけ五線用 MIDI に +12 する。タブのフレットは実音に対応したまま。
 *
 * 和音記号がある拍は、各音符の右横に**固定ド**（C＝ドの絶対音）を付す（重複音もその都度表示）。
 * 臨時記号は `Accidental.applyAccidentals`（調は C／AlphaTex に調号がない前提）で付与する。
 * 各小節は横一列の列として、**その小節の和音名に対応する日本式コード図**を五線・タブの直上に置く。
 */

import {
  Accidental,
  Annotation,
  AnnotationHorizontalJustify,
  AnnotationVerticalJustify,
  BarlineType,
  Formatter,
  FretHandFinger,
  GhostNote,
  Modifier,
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
import {
  createJpChordDiagramSvg,
  jpChordDiagramOuterSize,
  jpChordEntryByName,
  jpDiagramOptionsForFrets
} from './jpChordDiagrams.js';

const { ScoreLoader } = importer;
const { Duration, Clef } = model;

/** AlphaTex に調号がないため。臨時の #/♭/♮ はこれと実際の音名の差から付く。 */
const ACCIDENTAL_KEY_SIG = 'C';

/** 固定ド表記の文字色（`FretHandFinger` は `draw` 内で `applyStyle` しないためサブクラスで着色） */
const SOLFEGE_FILL = '#2563eb';

/**
 * 符頭右横テキスト用。親と同じ配置計算のあと `fillStyle` を適用してから描画する。
 */
class SolfegeSideLabel extends FretHandFinger {
  draw() {
    const ctx = this.checkContext();
    const note = this.checkAttachedNote();
    this.setRendered();
    const start = note.getModifierStartXY(this.position, this.index);
    let dotX = start.x + this.xOffset;
    let dotY = start.y + this.yOffset + 5;
    if (this.position === Modifier.Position.RIGHT) {
      dotX += 1;
    } else {
      super.draw();
      return;
    }
    ctx.save();
    this.applyStyle(ctx);
    this.renderText(ctx, dotX, dotY);
    ctx.restore();
  }
}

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

/** 弦楽器でフレット `x`（ミュート）の音は鳴らさないので、譜面の和音から除く */
function isAudibleStringNote(n) {
  if (!n.isStringed) return true;
  if (n.fret < 0) return false;
  if (n.isDead) return false;
  return true;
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

  const notes = beat.notes.filter((n) => n.isVisible && isAudibleStringNote(n));
  if (notes.length === 0) {
    const sn = new StaveNote({
      keys: ['b/4'],
      duration: dur,
      dots,
      type: 'r'
    });
    addBeatText(sn, beat, staff);
    return sn;
  }

  const sortedNotes = [...notes].sort(
    (a, b) => writtenMidiForStave(a, staff, clefStr) - writtenMidiForStave(b, staff, clefStr)
  );
  const keys = sortedNotes.map((n) => midiToKey(writtenMidiForStave(n, staff, clefStr)));

  const sn = new StaveNote({
    keys,
    duration: dur,
    dots,
    autoStem: true
  });
  addBeatText(sn, beat, staff);
  addChordSolfegePerNotehead(sn, beat, staff, sortedNotes);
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

  const notes = beat.notes.filter(
    (n) => n.isVisible && n.isStringed && isAudibleStringNote(n)
  );
  if (notes.length === 0) {
    return new GhostNote({ duration: dur, dots });
  }

  const positions = notes
    .map((n) => ({
      str: alphaStringToVfStr(n.string, nStrings),
      fret: n.fret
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

/** @param {number} midi */
function pitchClass(midi) {
  return ((midi % 12) + 12) % 12;
}

/**
 * 固定ド（C＝ド）。実音のピッチクラスから半音階名を返す。
 * @param {number} pc ピッチクラス 0=C … 11=B
 */
function pitchClassToJpFixedDo(pc) {
  const i = ((pc % 12) + 12) % 12;
  const chromatic = ['ド', 'ド♯', 'レ', 'レ♯', 'ミ', 'ファ', 'ファ♯', 'ソ', 'ソ♯', 'ラ', 'ラ♯', 'シ'];
  return chromatic[i];
}

/**
 * コード名から短調ルートのピッチクラスを得る（例: Cm, CmのGmフォーム → 0）。長調は null。
 * @param {string} chordName
 * @returns {number | null}
 */
function minorChordRootPc(chordName) {
  const stem = chordName.split('の')[0].split('/')[0].trim();
  const mm = stem.match(/^([A-Ga-g])([#♯♭b]?)m(?!aj)/i);
  if (!mm) return null;
  const letter = mm[1].toUpperCase();
  const acc = mm[2] || '';
  const base = { A: 9, B: 11, C: 0, D: 2, E: 4, F: 5, G: 7 }[letter];
  if (base === undefined) return null;
  let rootPc = base;
  if (acc === '#' || acc === '♯') rootPc = (rootPc + 1) % 12;
  if (acc === 'b' || acc === '♭') rootPc = (rootPc + 11) % 12;
  return rootPc;
}

/**
 * 短3度の絶対ピッチクラスに対し、固定ドで「ミ♭」「シ♭」のようにフラット表記を優先する。
 * @param {number} rootPc 0..11
 */
function minorThirdJpFixedDo(rootPc) {
  /** ルート別・短3度の固定ド表記（C→ミ♭, G→シ♭ …） */
  const labels = [
    'ミ♭',
    'ミ',
    'ファ',
    'ファ♯',
    'ソ',
    'ラ♭',
    'ラ',
    'シ♭',
    'シ',
    'ド',
    'レ♭',
    'レ'
  ];
  return labels[((rootPc % 12) + 12) % 12];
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
 * 各音符頭の右横に固定ド（C＝ド）。`sortedNotes` は `keys` と同じ並び（低い音→高い音）。
 * @param {StaveNote} sn
 * @param {import('@coderline/alphatab').model.Beat} beat
 * @param {import('@coderline/alphatab').model.Staff} staff
 * @param {import('@coderline/alphatab').model.Note[]} sortedNotes
 */
function addChordSolfegePerNotehead(sn, beat, staff, sortedNotes) {
  if (!beat.chordId || !staff.chords) return;
  const ch = staff.getChord(beat.chordId);
  if (!ch?.name) return;

  const minorRootPc = minorChordRootPc(ch.name);
  const thirdPc =
    minorRootPc === null ? null : (minorRootPc + 3) % 12;

  for (let i = 0; i < sortedNotes.length; i++) {
    const n = sortedNotes[i];
    const pc = pitchClass(n.realValue);
    const label =
      minorRootPc !== null && thirdPc !== null && pc === thirdPc
        ? minorThirdJpFixedDo(minorRootPc)
        : pitchClassToJpFixedDo(pc);
    const fh = new SolfegeSideLabel(label).setPosition(Modifier.Position.RIGHT).setFont('sans-serif', 9);
    fh.setStyle({ ...fh.getStyle(), fillStyle: SOLFEGE_FILL });
    sn.addModifier(fh, i);
  }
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
 * 小節の先頭付近の和音名（コードダイアグラム用）。
 * @param {import('@coderline/alphatab').model.Bar} stdBar
 * @param {import('@coderline/alphatab').model.Staff} stdStaff
 */
function primaryChordLabelForBar(stdBar, stdStaff) {
  const v0 = stdBar?.voices?.[0];
  if (!v0?.beats?.length) return null;
  for (const beat of v0.beats) {
    if (beat.isRest || beat.isEmpty) continue;
    if (beat.text) return beat.text.trim();
    if (beat.chordId && stdStaff.chords) {
      const ch = stdStaff.getChord(beat.chordId);
      if (ch?.name) return ch.name.trim();
    }
  }
  return null;
}

/**
 * @param {HTMLElement} container
 * @param {string} tex AlphaTex ソース
 */
export async function renderAtexWithVexflow(container, tex) {
  await document.fonts.ready;

  if (container._vexflowWindowResize) {
    window.removeEventListener('resize', container._vexflowWindowResize);
    container._vexflowWindowResize = undefined;
  }

  container.innerHTML = '';
  const inner = document.createElement('div');
  inner.className = 'vexflow-inner vexflow-measures-row';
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

  /** 譜面グリッドの列数（`style.css` の `repeat(5, …)` と一致） */
  const MEASURES_PER_ROW = 5;
  /** `style.css` の `.vexflow-measures-row { column-gap }` と同じ値にすること */
  const GRID_COL_GAP_PX = 4;

  const rectW = container.getBoundingClientRect().width;
  const layoutW =
    rectW > 1
      ? rectW
      : typeof window !== 'undefined'
        ? Math.min(window.innerWidth - 96, 1040)
        : 900;
  const hostW = Math.max(280, layoutW);
  const colBudget = Math.floor(
    (hostW - (MEASURES_PER_ROW - 1) * GRID_COL_GAP_PX) / MEASURES_PER_ROW
  );

  const leftMargin =
    colBudget >= 130 ? 20 : Math.max(6, Math.floor(colBudget * 0.12));
  const staveRightPad =
    colBudget >= 130 ? 28 : Math.max(6, Math.floor(colBudget * 0.14));
  const measureWidth = Math.max(24, colBudget - leftMargin - staveRightPad);
  const barCount = stdStaff.bars.length;

  /** 小さいほどコード図に近づく（上の注釈・拍のテキスト用に最低限だけ確保） */
  const yTop = 22;
  const yTab = yTop + 82;
  const renderH = showTab ? 268 : 210;

  for (let bi = 0; bi < barCount; bi++) {
    const stdBar = stdStaff.bars[bi];
    const tabBar =
      showTab && tabStaff && tabStaff !== stdStaff
        ? tabStaff.bars[bi] ?? stdBar
        : stdBar;

    const mb = stdBar.masterBar;
    const timeStr = `${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator}`;
    const clefStr = clefToVf(stdBar.clef ?? stdStaff.bars[0]?.clef ?? Clef.G2);

    const col = document.createElement('div');
    col.className = 'measure-stack';

    const chordName = primaryChordLabelForBar(stdBar, stdStaff);
    const entry = chordName ? jpChordEntryByName(chordName) : null;
    const diagramEl = document.createElement('div');
    diagramEl.className = 'measure-diagram';
    if (entry) {
      const dOpts = jpDiagramOptionsForFrets(entry.frets);
      diagramEl.innerHTML = createJpChordDiagramSvg(entry.name, entry.frets, dOpts);
    } else if (chordName) {
      const fb = document.createElement('div');
      fb.className = 'measure-diagram-fallback';
      fb.textContent = chordName;
      diagramEl.appendChild(fb);
    }
    col.appendChild(diagramEl);

    const staveHost = document.createElement('div');
    staveHost.className = 'measure-stave-host';
    col.appendChild(staveHost);
    inner.appendChild(col);

    const mini = new Renderer(staveHost, Renderer.Backends.SVG);
    mini.resize(colBudget, renderH);
    const ctx = mini.getContext();
    const x = leftMargin;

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

        Accidental.applyAccidentals([nv], ACCIDENTAL_KEY_SIG);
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
        continue;
      }
      const vfVoice = new Voice(timeStr).setMode(VoiceMode.SOFT).addTickables(stdTickables);
      Accidental.applyAccidentals([vfVoice], ACCIDENTAL_KEY_SIG);
      new Formatter().joinVoices([vfVoice]).formatToStave([vfVoice], stave);
      stave.setContext(ctx).draw();
      vfVoice.setContext(ctx).setStave(stave).drawWithStyle();
    }
  }

  // 譜コンテナの ResizeObserver は避ける: `.sheet` に縦スクロールバーが付くと幅が変わり、
  // スクロールのたびに再描画されて先頭に戻ってしまう。ウィンドウ幅の変更だけ追う。
  if (typeof window !== 'undefined') {
    let resizeT = 0;
    const onWinResize = () => {
      clearTimeout(resizeT);
      resizeT = window.setTimeout(() => {
        void renderAtexWithVexflow(container, tex);
      }, 120);
    };
    container._vexflowWindowResize = onWinResize;
    window.addEventListener('resize', onWinResize);
  }
}
