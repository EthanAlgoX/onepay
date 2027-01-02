'use strict';
// A small extension with no runtime dependencies. Only ship this explicit file
// list. The repository pins JSZip for building; it is not inside the VSIX.
const JSZip = require('jszip');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { basename, join, resolve } = require('node:path');
const p = require('./package.json');
const filename = p.name + '-' + p.version + '.vsix';

async function bundle() {
  const zip = new JSZip();
  const add = (file, data) =>
    zip.file(file, data, {
      date: new Date('2020-01-01T00:00:00.000Z'),
      createFolders: false,
    });
  const esc = (s) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  add(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      Object.entries({
        vsixmanifest: 'text/xml',
        json: 'application/json',
        md: 'text/markdown',
        cjs: 'application/javascript',
        txt: 'text/plain',
      })
        .map(([ext, type]) => '<Default Extension="' + ext + '" ContentType="' + type + '"/>')
        .join('') +
      '</Types>',
  );
  add(
    'extension.vsixmanifest',
    [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">',
      '<Metadata>',
      '<Identity Language="zh-CN" Id="' +
        esc(p.name) +
        '" Version="' +
        esc(p.version) +
        '" Publisher="' +
        esc(p.publisher) +
        '"/>',
      '<DisplayName>' + esc(p.displayName) + '</DisplayName>',
      '<Description xml:space="preserve">' + esc(p.description) + '</Description>',
      '<Tags>onepay,nextjs,express,hono</Tags><Categories>Other</Categories>',
      '<Properties>',
      '<Property Id="Microsoft.VisualStudio.Code.Engine" Value="' + esc(p.engines.vscode) + '"/>',
      '<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui"/>',
      '<Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="https://github.com/EthanAlgoX/onepay"/>',
      '</Properties><License>extension/LICENSE.txt</License></Metadata>',
      '<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>',
      '<Dependencies/><Assets>',
      '<Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>',
      '<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>',
      '<Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true"/>',
      '</Assets></PackageManifest>',
    ].join('\n'),
  );
  for (const file of ['package.json', 'README.md', 'runner.cjs', 'extension.cjs'])
    add('extension/' + file, readFileSync(join(__dirname, file)));
  add('extension/LICENSE.txt', readFileSync(join(__dirname, '../../LICENSE')));
  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
}

if (require.main === module) {
  const output = resolve(process.argv[2] || join(__dirname, 'dist'));
  bundle()
    .then((bytes) => {
      mkdirSync(output, { recursive: true });
      writeFileSync(join(output, filename), bytes, { flag: 'wx' });
      console.log('已生成 ' + basename(filename));
    })
    .catch(() => {
      console.error('打包失败，请检查依赖、目录权限，或另选没有同名文件的输出目录。');
      process.exitCode = 1;
    });
}

exports.bundle = bundle;
