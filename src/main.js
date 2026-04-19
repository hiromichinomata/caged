import './style.css';
import cagedTex from '../CAGED.atex?raw';
import { renderAtexWithVexflow } from './atexVexflow.js';

const vfEl = document.getElementById('vexflowScore');

await renderAtexWithVexflow(vfEl, cagedTex);
