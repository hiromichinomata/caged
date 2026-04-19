# caged

alphaTab（AlphaTex）で **ギターのオープンコード C / A / G / E / D（CAGED）** を表示する最小サンプルです。

## Files

- `CAGED.atex`: CAGED の譜面（TAB+五線）
- `index.html` / `src/main.js`: alphaTab で `CAGED.atex` を読み込んで描画
- `src/jpChordDiagrams.js`: **日本式の横指板コード図**（上＝1弦・ナットが左）。alphaTab 本体は縦型ダイアグラムのみ対応のため、ここで別描画し、組み込みダイアグラムは `notation.elements.chordDiagrams: false` で非表示にしています。

## Setup

```bash
npm install
```

## Run (dev)

```bash
npm run dev
```

表示されたURL（例: `http://localhost:5173`）をブラウザで開くと譜面が表示されます。

## Build

```bash
npm run build
npm run preview
```

