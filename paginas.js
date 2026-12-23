// Gera docs/, a versão grátis publicada no GitHub Pages: npm run paginas
// As regras e as telas são as mesmas de src/, sem cópia manual.
const fs = require('node:fs');
const path = require('node:path');

function build(out = path.join(__dirname, 'docs')) {
  const src = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
  const wrap = (name, f) => `mods['${name}'] = ((module) => {\n${src(f)}\nreturn module.exports; })({});\n`;
  fs.mkdirSync(path.join(out, 'orcamento'), { recursive: true });
  fs.writeFileSync(path.join(out, 'nucleo.js'), `// Gerado por paginas.js a partir de src/. Não edite.\nwindow.Retoma = (() => {\nconst mods = { 'node:crypto': {}, 'node:util': { promisify: (f) => f } }, require = (n) => mods[n];\n${wrap('./core', 'src/core.js')}${wrap('./views', 'src/views.js')}return { c: mods['./core'], v: mods['./views'] };\n})();\n`);
  for (const f of ['index.html', 'app.js', 'link.js', 'sw.js', 'manifest.webmanifest', 'orcamento/index.html', 'orcamento/cliente.js']) fs.writeFileSync(path.join(out, f), src('paginas/' + f));
  for (const f of ['style.css', 'form.js', 'favicon.svg']) fs.writeFileSync(path.join(out, f), src('public/' + f));
  for (const f of ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-mask-512.png']) fs.copyFileSync(path.join(__dirname, 'public', f), path.join(out, f));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
}

module.exports = { build };
if (require.main === module) { build(); console.log('docs/ atualizado'); }
