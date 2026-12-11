// build_pak.js (汎用OSSゲーム パック化スクリプト)
const fs = require('fs');
const path = require('path');

// 対象とする拡張子とMIMEタイプ
const MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.json': 'application/json'
};

// 1. リポジトリ内の全ファイルを再帰的に取得
function walkDir(dir, baseDir = dir) {
  let results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results = results.concat(walkDir(fullPath, baseDir));
    } else {
      const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      results.push({ fullPath, relPath });
    }
  }
  return results;
}

const allFiles = walkDir('.');

// 2. メインのindex.htmlを探す
const indexEntry = allFiles.find(f => f.relPath.toLowerCase() === 'index.html')
                || allFiles.find(f => f.relPath.toLowerCase().endsWith('index.html'));

if (!indexEntry) {
  console.error('Error: index.html not found.');
  process.exit(1);
}

const rootDir = path.dirname(indexEntry.fullPath);
const gameFiles = walkDir(rootDir, rootDir);

// 3. アセットのData URIマップと、CSS/JSのテキストマップを作成
const assetMap = {};
const textMap = {};

for (const file of gameFiles) {
  const ext = path.extname(file.relPath).toLowerCase();
  if (MIME_TYPES[ext]) {
    const b64 = fs.readFileSync(file.fullPath).toString('base64');
    assetMap[file.relPath] = `data:${MIME_TYPES[ext]};base64,${b64}`;
  } else if (ext === '.js' || ext === '.css') {
    textMap[file.relPath] = fs.readFileSync(file.fullPath, 'utf8');
  }
}

// 4. CSSとJS内のアセット参照パスをData URIに置換
function replaceAssets(code) {
  // パスが長い順（サブフォルダ付き優先）に置換
  const sortedPaths = Object.keys(assetMap).sort((a, b) => b.length - a.length);
  for (const relPath of sortedPaths) {
    const dataUri = assetMap[relPath];
    const fileName = path.basename(relPath);
    // "./img/a.png", "img/a.png", "/img/a.png" 等を置換
    const patterns = [
      `./${relPath}`,
      `/${relPath}`,
      relPath
    ];
    for (const p of patterns) {
      code = code.split(`"${p}"`).join(`"${dataUri}"`);
      code = code.split(`'${p}'`).join(`'${dataUri}'`);
      code = code.split(`(${p})`).join(`(${dataUri})`);
    }
  }
  return code;
}

for (const key of Object.keys(textMap)) {
  textMap[key] = replaceAssets(textMap[key]);
}

// 5. HTMLの読み込みと、CSS/JSのインライン展開
let html = fs.readFileSync(indexEntry.fullPath, 'utf8');
html = replaceAssets(html);

// <link rel="stylesheet" href="..."> を <style>...</style> に展開
html = html.replace(/<link[^>]+href=["']([^"']+\.css)["'][^>]*>/gi, (match, href) => {
  const cleanHref = href.replace(/^\.?\//, '').split('?')[0];
  if (textMap[cleanHref]) {
    return `<style>\n${textMap[cleanHref]}\n</style>`;
  }
  return match;
});

// <script src="..."></script> を <script>...</script> に展開
html = html.replace(/<script[^>]+src=["']([^"']+\.js)["'][^>]*><\/script>/gi, (match, src) => {
  const cleanSrc = src.replace(/^\.?\//, '').split('?')[0];
  if (textMap[cleanSrc]) {
    return `<script>\n${textMap[cleanSrc]}\n</script>`;
  }
  return match;
});

// 6. data: URL環境用の安全シム（localStorage / cookie / fetchの保護）を先頭に注入
const envShim = `<script>
(function() {
  const _mem = {};
  const safeStore = {
    getItem: k => Object.prototype.hasOwnProperty.call(_mem, k) ? _mem[k] : null,
    setItem: (k, v) => { _mem[k] = String(v); },
    removeItem: k => { delete _mem[k]; },
    clear: () => { for (const k in _mem) delete _mem[k]; }
  };
  try { window.localStorage.getItem('test'); } catch (e) {
    Object.defineProperty(window, 'localStorage', { value: safeStore });
  }
  try { window.sessionStorage.getItem('test'); } catch (e) {
    Object.defineProperty(window, 'sessionStorage', { value: safeStore });
  }
})();
</script>`;

html = html.replace(/<head[^>]*>/i, match => `${match}\n${envShim}`);

// 7. 出力（リポジトリ名またはゲーム名をファイル名にする）
const repoName = (process.env.GITHUB_REPOSITORY || 'game').split('/').pop().toLowerCase();
const outName = `${repoName}.pak.mod`;

fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync(path.join('dist', outName), html, 'utf8');
console.log(`Successfully built dist/${outName} (${Buffer.byteLength(html, 'utf8')} bytes)`);
