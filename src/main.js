import './style.css';
import cagedTex from '../CAGED.atex?raw';
import { renderAtexWithVexflow } from './atexVexflow.js';
import { cagedOpenChordsJp, cmajCagedChordsJp, renderJpChordRow } from './jpChordDiagrams.js';

const vfEl = document.getElementById('vexflowScore');
const jpRow = document.getElementById('jpChordDiagrams');

const jpChords = [...cagedOpenChordsJp, ...cmajCagedChordsJp];
const maxFret = Math.max(
  ...jpChords.flatMap((c) => c.frets.filter((f) => f > 0))
);
const jpBoard =
  maxFret > 5 ? { fretCount: Math.min(15, maxFret + 1), fretWidth: 10 } : {};
renderJpChordRow(jpRow, jpChords, jpBoard);

await renderAtexWithVexflow(vfEl, cagedTex);

