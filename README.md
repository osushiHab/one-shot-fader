# ONE SHOT FADER ── 一発勝負PA

Three.js × Web Audio API で作った、音量フェーダー一発勝負のブラウザゲーム。

フェーダーを動かせるのは **1回だけ**。指を離した瞬間に音量が確定し、
曲のドロップで跳ね上がるマスターアウトが「必要最低」を下回れば失敗、
「耳破壊ライン」を超えれば客の耳が終わる。ラインにギリギリ近いほど高スコア。

## 遊ぶ

GitHub Pages: https://osushihab.github.io/one-shot-fader/

## 構成

- `index.html` — 画面・HUD・フェーダー
- `style.css` — デザイン
- `game.js` — ゲームロジック／シンセ（音源ファイルなし、すべて Web Audio で生成）
- `vendor/three.module.min.js` — Three.js (r-latest, ES module)

静的ファイルのみ。ビルド不要で、どの静的ホスティングでもそのまま動く。
