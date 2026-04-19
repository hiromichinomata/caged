import './style.css';
import * as alphaTab from '@coderline/alphatab';
import cagedTex from '../CAGED.atex?raw';
import { cagedOpenChordsJp, renderJpChordRow } from './jpChordDiagrams.js';

const el = document.getElementById('alphaTab');
const jpRow = document.getElementById('jpChordDiagrams');

renderJpChordRow(jpRow, cagedOpenChordsJp);

// alphaTab can parse alphaTex either from element text (tex:true) or via loading a file.
// Here we inject the AlphaTex source and let alphaTab parse it.
el.textContent = cagedTex;

// Minimal config for rendering (assets served by @coderline/alphatab-vite plugin)
new alphaTab.AlphaTabApi(el, {
  tex: true,
  core: {
    fontDirectory: '/font/'
  },
  notation: {
    // 縦型（弦が左右）の組み込みダイアグラムは非表示。横型は jpChordDiagrams で表示。
    elements: {
      chordDiagrams: false
    }
  },
  player: {
    enablePlayer: false
  }
});

