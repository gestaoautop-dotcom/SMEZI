/* Dedicated Pages artifact. Never rewrites the original Brand Studio index. */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'studio'), { recursive: true });
fs.copyFileSync(path.join(root, 'content-engine.html'), path.join(dist, 'index.html'));
fs.copyFileSync(path.join(root, 'content-engine.html'), path.join(dist, 'content-engine.html'));
fs.copyFileSync(path.join(root, 'leonardo-ads.html'), path.join(dist, 'leonardo-ads.html'));
fs.copyFileSync(path.join(root, 'ai-lab.html'), path.join(dist, 'ai-lab.html'));
fs.copyFileSync(path.join(root, 'ai-lab.js'), path.join(dist, 'ai-lab.js'));
fs.copyFileSync(path.join(root, 'agents.html'), path.join(dist, 'agents.html'));
fs.copyFileSync(path.join(root, 'agents.js'), path.join(dist, 'agents.js'));
for (const name of ['calendar.html','calendar.js','automations.html','automations.js','painel.html','painel.js','painel.css']) fs.copyFileSync(path.join(root, name), path.join(dist, name));
fs.mkdirSync(path.join(dist, 'privacy'), { recursive: true });
fs.copyFileSync(path.join(root, 'privacy.html'), path.join(dist, 'privacy', 'index.html'));
fs.copyFileSync(path.join(root, 'privacy.html'), path.join(dist, 'privacy.html'));
fs.mkdirSync(path.join(dist, 'terms'), { recursive: true });
fs.copyFileSync(path.join(root, 'terms.html'), path.join(dist, 'terms', 'index.html'));
fs.copyFileSync(path.join(root, 'terms.html'), path.join(dist, 'terms.html'));
fs.copyFileSync(path.join(root, 'tiktokT7BiXkbUqBenOimMCzIM08gFWrszm8uO.txt'), path.join(dist, 'tiktokT7BiXkbUqBenOimMCzIM08gFWrszm8uO.txt'));
fs.copyFileSync(path.join(root, 'tiktokrsN6ZiuJPDMSddRxPNDgvG1XKeQWh3g0.txt'), path.join(dist, 'tiktokrsN6ZiuJPDMSddRxPNDgvG1XKeQWh3g0.txt'));
fs.cpSync(path.join(root, 'engine'), path.join(dist, 'engine'), { recursive: true });
for (const name of ['index.html','app.js','style.css','guide.js','guide.css','library.js','library.css','content-studio.js','content-studio.css','templates-render.js','lib','data','assets']) {
  fs.cpSync(path.join(root, name), path.join(dist, 'studio', name), { recursive: true });
}
fs.writeFileSync(path.join(dist, '_headers'), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
`);
console.log('Content Engine built in dist/; Brand Studio preserved in dist/studio/.');

require('esbuild').buildSync({entryPoints:[path.join(root,'server/worker.mjs')],outfile:path.join(dist,'_worker.js'),bundle:true,format:'esm',platform:'browser',target:'es2022'});
fs.writeFileSync(path.join(dist,'_routes.json'),JSON.stringify({version:1,include:['/','/index.html','/painel.js','/painel.css','/api/*','/r/*','/m/*'],exclude:[]}));
