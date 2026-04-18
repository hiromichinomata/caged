import './style.css';
import * as alphaTab from '@coderline/alphatab';
import cagedTex from '../CAGED.atex?raw';

const el = document.getElementById('alphaTab');

// alphaTab can parse alphaTex either from element text (tex:true) or via loading a file.
// Here we inject the AlphaTex source and let alphaTab parse it.
el.textContent = cagedTex;

// Minimal config for rendering (assets served by @coderline/alphatab-vite plugin)
new alphaTab.AlphaTabApi(el, {
  tex: true,
  core: {
    fontDirectory: '/font/'
  },
  player: {
    enablePlayer: false
  }
});

