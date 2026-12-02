// Replaces the phone number on the three vendor flyer PNGs (originals kept in original-0707/).
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const dir = __dirname, chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const slash = p => p.split(path.sep).join('/');
// y/h = area to wipe in PNG px (halved for CSS); bg = footer colour; fg = text colour
const jobs = [
  { f: 'Main@2x.png',        bg: '#1A1A1A', fg: '#ffffff', y: 1448, h: 42 },
  { f: 'CreamMarket@2x.png', bg: '#FF521B', fg: '#ffffff', y: 1428, h: 42 },
  { f: 'MarketGreen@2x.png', bg: '#F7F5F3', fg: '#161210', y: 1443, h: 42 },
];
for (const j of jobs) {
  const src = 'file:///' + slash(path.join(dir, 'original-0707', j.f));
  const html = path.join(dir, '_patch.html');
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@700&display=swap');
*{margin:0}html,body{width:581px;height:816px;overflow:hidden}
img{position:absolute;left:0;top:0;width:581px;height:816px}
.m{position:absolute;left:437px;width:112px;top:${j.y / 2}px;height:${j.h / 2}px;background:${j.bg}}
.t{position:absolute;right:41px;top:${j.y / 2}px;height:${j.h / 2}px;line-height:${j.h / 2}px;font:700 14.4px/${j.h / 2}px 'Plus Jakarta Sans',sans-serif;letter-spacing:-.2px;color:${j.fg};white-space:nowrap}
</style><img src="${src}"><div class="m"></div><div class="t">0913 358 3018</div>`);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', '--window-size=581,816', '--virtual-time-budget=8000', `--screenshot=${path.join(dir, j.f)}`, 'file:///' + slash(html)], { stdio: 'ignore' });
  console.log('patched', j.f);
}
fs.unlinkSync(path.join(dir, '_patch.html'));
