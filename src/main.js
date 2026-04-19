import './style.css';
import cagedTex from '../CAGED.atex?raw';
import { renderAtexWithVexflow } from './atexVexflow.js';
import { cagedOpenChordsJp, renderJpChordRow } from './jpChordDiagrams.js';

const vfEl = document.getElementById('vexflowScore');
const jpRow = document.getElementById('jpChordDiagrams');

renderJpChordRow(jpRow, cagedOpenChordsJp);

await renderAtexWithVexflow(vfEl, cagedTex);

