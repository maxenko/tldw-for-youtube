// Panel styles, scoped by the shadow root. The panel carries its own light and dark
// palettes instead of borrowing YouTube's CSS variables: YouTube renamed those once
// already (--yt-spec-* -> --yt-sys-color-*, seen 2026-11), which left dark text on the
// dark theme. content/index.ts sets data-theme on the host from YouTube's theme.
export const PANEL_CSS = `
:host {
  all: initial; display: block;
  --fg: #0f0f0f;
  --muted: #606060;
  --card: #f2f2f2;
  --layer: rgba(0, 0, 0, 0.08);
  --layer-strong: rgba(0, 0, 0, 0.14);
  --link: #065fd4;
  --danger: #cc0000;
  --primary-bg: #0f0f0f;
  --primary-fg: #ffffff;
  /* Fact-check verdicts. */
  --v-accurate: #1e8e3e;
  --v-misleading: #e37400;
  --v-false: #d93025;
  --v-unsupported: #8e63ce;
  --v-unverifiable: #9aa0a6;
  color-scheme: light;
}
:host([data-theme="dark"]) {
  --fg: #f1f1f1;
  --muted: #aaaaaa;
  --card: #272727;
  --layer: rgba(255, 255, 255, 0.1);
  --layer-strong: rgba(255, 255, 255, 0.2);
  --link: #3ea6ff;
  --danger: #ff6b6b;
  --primary-bg: #f1f1f1;
  --primary-fg: #0f0f0f;
  --v-accurate: #5bb974;
  --v-misleading: #fbbc04;
  --v-false: #f28b82;
  --v-unsupported: #c58af9;
  --v-unverifiable: #80868b;
  color-scheme: dark;
}
.card {
  /* Spacing below the panel lives here, not on :host: page CSS beats :host rules. */
  margin-bottom: 24px;
  font-family: "Roboto", "Arial", sans-serif;
  color: var(--fg);
  background: var(--card);
  border-radius: 12px;
  overflow: hidden;
}
header {
  display: flex; align-items: center; gap: 8px;
  padding: 10px 12px;
}
header .title { font-size: 16px; font-weight: 500; flex: 1; cursor: pointer; user-select: none; display: flex; align-items: center; gap: 6px; }
header .chev { display: inline-block; transition: transform .15s; font-size: 12px; color: var(--muted); }
.collapsed header .chev { transform: rotate(-90deg); }
.collapsed .body { display: none; }
button {
  font: inherit; font-size: 14px; font-weight: 500;
  border: none; border-radius: 18px; padding: 0 14px; height: 32px;
  cursor: pointer;
  background: var(--layer);
  color: var(--fg);
}
button:hover { background: var(--layer-strong); }
button:focus-visible { outline: 2px solid var(--link); outline-offset: 1px; }
button:disabled { opacity: .4; cursor: default; }
button:disabled:hover { background: var(--layer); }
/* !important: display rules on button classes (button.icon) would otherwise beat it. */
button[hidden] { display: none !important; }
.actions { display: flex; align-items: center; gap: 6px; }
button.icon { width: 34px; height: 34px; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
button.icon svg { width: 20px; height: 20px; fill: currentColor; }
/* The result on show: its button takes the strong colour. */
button.icon[aria-pressed="true"] { background: var(--primary-bg); color: var(--primary-fg); }
button.icon[aria-pressed="true"]:hover { background: var(--primary-bg); opacity: .85; }
button.icon[aria-pressed="true"]:disabled:hover { opacity: .4; }
button.icon[data-action="stop"] { color: var(--danger); }
.body { padding: 0 14px 12px; font-size: 14px; line-height: 1.5; }
.status { color: var(--muted); padding: 4px 0 2px; display: flex; align-items: center; gap: 8px; }
.status.error { color: var(--danger); }
.spinner {
  width: 14px; height: 14px; border-radius: 50%;
  border: 2px solid var(--layer-strong);
  border-top-color: var(--fg);
  animation: spin .8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
.summary { max-height: 60vh; overflow-y: auto; padding-right: 4px; }
.summary:empty { display: none; }
.summary h3, .summary h4, .summary h5, .summary h6 { font-size: 15px; margin: 12px 0 4px; font-weight: 600; }
.summary h3:first-child, .summary p:first-child { margin-top: 4px; }
.summary p { margin: 6px 0; }
.summary ul, .summary ol { margin: 6px 0; padding-left: 20px; }
.summary li { margin: 3px 0; }
.summary code { font-family: monospace; font-size: 13px; background: var(--layer); padding: 0 4px; border-radius: 4px; }
.summary blockquote { margin: 6px 0; padding-left: 10px; border-left: 3px solid var(--layer-strong); color: var(--muted); }
.summary hr { border: none; border-top: 1px solid var(--layer-strong); margin: 10px 0; }
.summary a { color: var(--link); text-decoration: none; }
.summary a:hover { text-decoration: underline; }
.summary .ts {
  height: auto; padding: 0 5px; border-radius: 4px; font-size: 13px; font-weight: 500;
  background: var(--layer);
  color: var(--link);
}
/* Accuracy card above a fact-check. The headline takes the band's colour: green only when
   every judged claim is accurate. */
.score { margin: 4px 0 10px; padding: 10px 12px; border-radius: 10px; background: var(--layer); }
.score:empty { display: none; }
.score { --band: var(--v-unverifiable); }
.score.band-good { --band: var(--v-accurate); }
.score.band-mixed { --band: var(--v-misleading); }
.score.band-poor { --band: var(--v-false); }
.score-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; }
.score-pct { font-size: 24px; font-weight: 700; line-height: 1.1; color: var(--band); }
.score-word { font-size: 15px; font-weight: 600; color: var(--band); }
.score.band-good .score-word { padding: 1px 8px; border-radius: 10px; background: var(--v-accurate); color: var(--card); }
.score-off { margin-left: auto; font-size: 13px; font-weight: 500; color: var(--muted); }
.score-sub { font-size: 12px; color: var(--muted); margin: 2px 0 8px; }
.score-bar { display: flex; gap: 2px; height: 8px; border-radius: 4px; overflow: hidden; }
.score-bar .seg { flex: 1 1 0; min-width: 4px; }
.score-legend { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; color: var(--muted); }
.score-legend li { display: flex; align-items: center; gap: 5px; }
.score-legend .dot { width: 8px; height: 8px; border-radius: 50%; }
.v-accurate { background: var(--v-accurate); }
.v-misleading { background: var(--v-misleading); }
.v-false { background: var(--v-false); }
.v-unsupported { background: var(--v-unsupported); }
.v-unverifiable { background: var(--v-unverifiable); }
/* Run card at the top of a result: who wrote it, and a model menu to run it again. */
.runcard { margin: 4px 0 10px; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--layer-strong); font-size: 12px; color: var(--muted); }
.runcard:empty { display: none; }
.runcard .info { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: 6px; }
.runcard .row { display: flex; gap: 6px; align-items: center; }
.runcard .label { font-weight: 500; color: var(--fg); }
.runcard button { height: 26px; font-size: 12px; padding: 0 10px; }
.runcard select {
  flex: 1; min-width: 0; height: 26px; font: inherit; font-size: 12px; font-weight: 500;
  color: var(--fg); background: var(--layer); border: none; border-radius: 13px; padding: 0 8px; cursor: pointer;
}
.runcard select:hover { background: var(--layer-strong); }
.runcard select:focus-visible { outline: 2px solid var(--link); outline-offset: 1px; }.intro { color: var(--muted); margin: 2px 0 8px; }
`;
