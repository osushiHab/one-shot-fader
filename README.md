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
- `game.js` — ゲームロジック／音響エンジン
- `audio/one-shot-drop.mp3` — ライブ音源（Suno「ONE SHOT DROP」/ pich4to、42.85秒・160kbps）
- `vendor/three.module.min.js` — Three.js (r-latest, ES module)

静的ファイルのみ。ビルド不要で、どの静的ホスティングでもそのまま動く。

## 音源

`audio/one-shot-drop.mp3` は Suno で作られた「ONE SHOT DROP」(pich4to) から
無音をトリミングし、ピーク -1.3dBFS / 一体ラウドネス -14.3 LUFS に整えたもの。
再生は曲のドロップ（27.5秒）がゲーム内のサビ頭（bar 6）に重なる位置（17.36秒）から始め、
ループする。フェーダーで音量・ローパス・歪みがリアルタイムに変化する。
読み込みに失敗した場合だけ、従来のシンセ演奏（Web Audio 生成）に切り替わる。
