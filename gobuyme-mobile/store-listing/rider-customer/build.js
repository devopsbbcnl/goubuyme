// Builds 6 flyers (3 rider, 3 customer) in the vendor flyer formats. Run: node build.js
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const QR = require('../../../backend/node_modules/qrcode');
const dir = __dirname;
const PHONE = '0913 358 3018', WA = 'WhatsApp · 7am–10pm';
const I = {
  cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
  bike: '<circle cx="6" cy="16" r="3"/><circle cx="18" cy="16" r="3"/><path d="M6 16l4-7h5l3 7M10 9l2 7M9 6h3"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  shop: '<path d="M4 9l1.5-5h13L20 9M4 9v11h16V9M4 9h16M9 20v-6h6v6"/>',
  tap: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  bag: '<path d="M5 8h14l-1 13H6zM9 8a3 3 0 0 1 6 0"/>',
};
const ic = n => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${I[n]}</svg>`;
const chk = '<span class="chk"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>';

const css = `
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Kaushan+Script&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:581px;height:816px;overflow:hidden}
body{font-family:'Plus Jakarta Sans',sans-serif;position:relative;-webkit-font-smoothing:antialiased}
.script{font-family:'Kaushan Script',cursive;color:#FF521B;font-weight:400}
.o{color:#FF521B}
.logo{display:flex;align-items:center;gap:9px;font-weight:800;font-size:22px;letter-spacing:-.5px}
.logo img{width:36px;height:36px;border-radius:7px}
.pill{font-weight:800;font-size:13px;letter-spacing:.8px;padding:8px 16px;border-radius:999px}
.badge{position:absolute;border-radius:9999px;background:#FF521B;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;line-height:1}
.badge small{font-weight:700;font-size:12px;letter-spacing:.6px;text-transform:uppercase}
.badge b{font-weight:800;letter-spacing:-2px;margin:4px 0}
.badge em{font-style:normal;font-weight:600;font-size:13px;max-width:110px;line-height:1.15}
.ic{width:24px;height:24px;flex:none}
.chk{width:26px;height:26px;border-radius:9999px;background:#FF521B;display:flex;align-items:center;justify-content:center;flex:none}
.chk svg{width:15px;height:15px}
h1{font-weight:800;letter-spacing:-2.5px;line-height:.98}
.foot{position:absolute;left:0;right:0;bottom:0;height:114px;display:flex;align-items:center;gap:20px;padding:0 41px}
.qr{width:84px;height:84px;background:#fff;border-radius:6px;padding:8px;flex:none}
.qr img{width:100%;height:100%;display:block}
.foot .t{flex:1}.foot .t b{display:block;font-weight:700;font-size:18px;letter-spacing:-.3px}
.foot .t span{font-weight:600;font-size:13.5px}
.foot .w{text-align:right;font-size:12px;font-weight:500}
.foot .w b{display:block;font-weight:700;font-size:16px;margin-bottom:3px}
/* dark */
.dark{background:linear-gradient(180deg,#0E0E0E,#1c1411 60%,#0E0E0E);color:#fff}
.dark .photo{position:absolute;left:0;top:0;width:581px;height:358px;border-left:4px solid #FF521B;border-bottom:4px solid #FF521B;border-bottom-left-radius:300px 170px;overflow:hidden}
.dark .photo img{width:100%;height:100%;object-fit:cover}
.dark .logo{position:absolute;left:42px;top:40px;background:rgba(20,20,20,.75);padding:8px 14px 8px 10px;border-radius:999px}
.dark .pill{position:absolute;right:41px;top:42px;background:#FF521B;color:#fff}
.dark .badge{width:136px;height:136px;right:42px;top:258px;border:4px solid #0E0E0E;box-shadow:0 0 0 2px #FF521B}
.dark .badge b{font-size:44px}
.dark .script{position:absolute;left:42px;top:362px;font-size:34px;transform:rotate(-3deg)}
.dark h1{position:absolute;left:42px;top:422px;font-size:60px}
.dark p{position:absolute;left:42px;right:42px;top:544px;font-size:18px;line-height:1.45;color:#b8b2ad;font-weight:500}
.dark .feats{position:absolute;left:42px;right:30px;top:612px;display:flex;justify-content:space-between;font-weight:700;font-size:16px;letter-spacing:-.3px}
.dark .feats div{display:flex;align-items:center;gap:8px}.dark .feats .ic{color:#FF521B}
.dark .foot{background:#1A1A1A;border-top:3px solid #FF521B}
.dark .foot .t span{color:#FF521B}.dark .foot .w{color:#9c9690}.dark .foot .w b{color:#fff}
/* cream */
.cream{background:#F7F5F3;color:#161210}
.cream .logo{position:absolute;left:42px;top:36px}
.cream .pill{position:absolute;right:41px;top:42px;color:#7a736d;padding:0;font-size:13px}
.cream .card{position:absolute;left:41px;top:100px;width:236px;height:332px;background:#fff;padding:9px;border-radius:5px;transform:rotate(-3deg);box-shadow:0 14px 30px rgba(0,0,0,.14)}
.cream .card img{width:100%;height:100%;object-fit:cover;border-radius:3px}
.cream .badge{width:118px;height:118px;left:318px;top:108px;transform:rotate(-8deg)}
.cream .badge b{font-size:40px}
.cream .script{position:absolute;left:316px;top:236px;font-size:28px;line-height:1.05;transform:rotate(-5deg);width:240px}
.cream .feats{position:absolute;left:318px;top:306px;display:flex;flex-direction:column;gap:17px;font-weight:700;font-size:15.5px;letter-spacing:-.3px}
.cream .feats div{display:flex;align-items:center;gap:11px}.cream .feats .ic{color:#FF521B}
.cream h1{position:absolute;left:42px;top:490px;font-size:62px}
.cream p{position:absolute;left:42px;right:42px;top:620px;font-size:17.5px;line-height:1.45;color:#6a635d;font-weight:500}
.cream .foot{background:#FF521B;color:#fff}.cream .foot .w b{color:#fff}.cream .foot .w{color:#ffe3d8}
/* green */
.green{background:radial-gradient(ellipse at 30% 30%,#17492f,#103a25 60%,#0e3220);color:#fff}
.green .logo{position:absolute;left:42px;top:36px}
.green .pill{position:absolute;right:41px;top:36px;border:2px solid #fff}
.green .circ{position:absolute;right:-90px;top:100px;width:360px;height:360px;border-radius:9999px;border:7px solid #FF521B;overflow:hidden}
.green .circ img{width:100%;height:100%;object-fit:cover}
.green .script{position:absolute;left:42px;top:118px;font-size:30px;transform:rotate(-4deg)}
.green h1{position:absolute;left:42px;top:178px;font-size:60px;color:#F7F5F3}
.green .tag{display:inline-block;background:#F7F5F3;color:#FF521B;padding:2px 20px 6px 18px;transform:rotate(-2deg);margin-top:6px;margin-left:-6px}
.green .badge{width:112px;height:112px;left:312px;top:404px;border:4px solid #103a25;box-shadow:0 0 0 2px #FF521B}
.green .badge b{font-size:34px}.green .badge small{font-size:10.5px}.green .badge em{font-size:11.5px}
.green p{position:absolute;left:42px;right:42px;top:524px;font-size:18px;line-height:1.45;color:#c6d3cb;font-weight:500}
.green .list{position:absolute;left:42px;top:578px;display:flex;flex-direction:column;gap:12px;font-weight:700;font-size:17px;letter-spacing:-.3px}
.green .list div{display:flex;align-items:center;gap:14px}
.green .foot{background:#F7F5F3;color:#161210}.green .foot .t span{color:#d8420f}.green .foot .w{color:#7a736d}.green .foot .w b{color:#161210}
`;

const ft = (cta, url) => `<div class="foot"><div class="qr"><img src="qr-${url.key}.svg"></div><div class="t"><b>${cta}</b><span>${url.label}</span></div><div class="w"><b>${PHONE}</b>${WA}</div></div>`;
const logo = '<div class="logo"><img src="../../assets/icon-512.png">GoBuyMe</div>';
const P = f => `../../../photos/${f}`;
const feats = d => d.f.map(([i, t]) => `<div>${ic(i)}${t}</div>`).join('');

const dark = d => `<body class="dark"><div class="photo"><img src="${P(d.photo)}" style="object-position:${d.pos || '50% 50%'}"></div>${logo}<div class="pill">${d.pill}</div>
<div class="badge"><small>${d.b1}</small><b>${d.b2}</b><em>${d.b3}</em></div><div class="script">${d.script}</div>
<h1>${d.h1}<br>${d.h2}</h1><p>${d.p}</p><div class="feats">${feats(d)}</div>${ft(d.cta, d.url)}</body>`;
const cream = d => `<body class="cream">${logo}<div class="pill">${d.pill}</div><div class="card"><img src="${P(d.photo)}" style="object-position:${d.pos || '50% 50%'}"></div>
<div class="badge"><small>${d.b1}</small><b>${d.b2}</b><em>${d.b3}</em></div><div class="script">${d.script}</div>
<div class="feats">${feats(d)}</div><h1>${d.h1}<br><span class="o">${d.h2}</span></h1><p>${d.p}</p>${ft(d.cta, d.url)}</body>`;
const green = d => `<body class="green">${logo}<div class="pill">${d.pill}</div><div class="circ"><img src="${P(d.photo)}" style="object-position:${d.pos || '50% 50%'}"></div>
<div class="script">${d.script}</div><h1>${d.h1}<br>${d.h2}<br><span class="tag">${d.h3}</span></h1>
<div class="badge"><small>${d.b1}</small><b>${d.b2}</b><em>${d.b3}</em></div><p>${d.p}</p><div class="list">${d.f.map(t => `<div>${chk}${t}</div>`).join('')}</div>${ft(d.cta, d.url)}</body>`;

const RU = { key: 'rider', href: 'https://gobuyme.shop/riders', label: 'gobuyme.shop/riders' };
const CU = { key: 'customer', href: 'https://gobuyme.shop/downloads', label: 'gobuyme.shop/downloads' };
const flyers = [
  ['rider-1-dark', dark, { photo: 'photoErrand.jpg', pos: '50% 40%', pill: 'RIDER PARTNERS', b1: 'Keep', b2: '85%', b3: 'of every delivery fee', script: 'Your bike, your hours.', h1: 'RIDE MORE', h2: 'WITH <span class="o">GOBUYME</span>', p: 'Now signing up delivery riders across Owerri. Go online when you want, pick your jobs, get paid.', f: [['cash', 'Daily payouts'], ['bike', 'Go online anytime'], ['pin', 'Pick your jobs']], cta: 'Scan to sign up in 2 mins', url: RU }],
  ['rider-2-cream', cream, { photo: 'photoErrand.jpg', pos: '52% 50%', pill: 'FOR RIDERS', b1: 'Keep', b2: '85%', b3: 'of delivery fee', script: 'Paid out every day.', h1: 'Your wheels.', h2: 'Your hours.', p: 'Delivery riders wanted in Owerri: sign up and start earning on GoBuyMe.', f: [['pin', 'Choose the jobs you take'], ['chart', 'Live earnings tracker'], ['bike', 'Live map for every drop']], cta: 'Scan to join today', url: RU }],
  ['rider-3-green', green, { photo: 'photoErrand.jpg', pos: '50% 50%', pill: 'RIDERS WANTED', b1: 'Keep', b2: '85%', b3: 'of every delivery fee', script: 'Hey, riders!', h1: 'Ride it.', h2: 'Drop it.', h3: 'Get paid.', p: 'Deliver for GoBuyMe and start earning across Owerri.', f: ['Keep 85% of every delivery fee', 'Payouts every day', 'You choose which jobs to take'], cta: 'Scan to join', url: RU }],
  ['customer-1-dark', dark, { photo: 'photoSuya.jpg', pos: '50% 50%', pill: 'NOW IN OWERRI', b1: 'Refer a friend', b2: 'FREE', b3: 'delivery credit', script: 'Hungry? Sorted.', h1: 'FOOD AT', h2: '<span class="o">YOUR DOOR</span>', p: 'Restaurants, bukas, supermarkets and pharmacies in Owerri, delivered by GoBuyMe riders.', f: [['pin', 'Live tracking'], ['shop', 'Local vendors'], ['tap', 'Order in the app']], cta: 'Scan to get the app', url: CU }],
  ['customer-2-cream', cream, { photo: 'photoGrocery.jpg', pos: '40% 50%', pill: 'FOR CUSTOMERS', b1: 'One app', b2: '4', b3: 'services', script: 'Craving it? Get it.', h1: 'Order in.', h2: 'Relax.', p: 'Order from Owerri’s restaurants, shops and pharmacies. Track your rider live.', f: [['bag', 'Food from local kitchens'], ['shop', 'Groceries and pharmacy'], ['bike', 'Errands run for you']], cta: 'Scan to get the app', url: CU }],
  ['customer-3-green', green, { photo: 'photoRice.jpg', pos: '50% 45%', pill: 'HELLO, HAPPY CUSTOMER', b1: 'Track it', b2: 'LIVE', b3: 'on the map', script: 'Hungry?', h1: 'Tap it.', h2: 'Track it.', h3: 'Eat it.', p: 'Order on GoBuyMe and watch your rider come to you, live.', f: ['Food, groceries and pharmacy', 'Live rider tracking', 'Free delivery when you refer a friend'], cta: 'Scan to download', url: CU }],
];
(async () => {
  for (const u of [RU, CU]) fs.writeFileSync(path.join(dir, `qr-${u.key}.svg`), await QR.toString(u.href, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }));
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  for (const [name, fn, d] of flyers) {
    const html = path.join(dir, name + '.html');
    fs.writeFileSync(html, `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title><style>${css}</style></head>${fn(d)}</html>`);
    execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', '--window-size=581,816', '--virtual-time-budget=8000', `--screenshot=${path.join(dir, name + '@2x.png')}`, 'file:///' + html.replace(/\\/g, '/')], { stdio: 'ignore' });
    console.log('done', name);
  }
})();
