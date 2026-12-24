// The app's icons (src/components/ui/icons) draw exactly what lucide-react 0.555.0 and react-icons 5.5.0 drew.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const dir = new URL('../src/components/ui/icons/', import.meta.url);
const react = import.meta.resolve('react');
const moduleOf = (file, imports = {}) => {
  let js = ts.transpileModule(fs.readFileSync(new URL(file, dir), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  for (const [name, url] of Object.entries({ react, ...imports })) js = js.replaceAll(`from '${name}'`, `from '${url}'`);
  return `data:text/javascript,${encodeURIComponent(js).replaceAll("'", "%27")}`;
};
const base = moduleOf('createIcon.ts');
const icons = {};
for (const [, names, file] of fs.readFileSync(new URL('index.ts', dir), 'utf8').matchAll(/^export \{ (.+) \} from '\.\/(.+)';$/gm)) {
  const module = await import(moduleOf(`${file}.ts`, { './createIcon': base }));
  const [own, as = own] = names.split(' as ');
  icons[as] = module[own];
}
const draw = (icon, props) => renderToStaticMarkup(createElement(icon, props));

// The first 16 hex digits of the SHA-256 of each icon drawn by the package: bare, then sized with a class
// (the Chromecast icon, which takes no size: bare, then with a class).
const EXPECTED = {
  Activity: 'c6a9639b35b26092', AlertTriangle: '617e2be8c58aa76b', ArrowDown: '6de4c5934e03119a', ArrowLeft: 'e875f9d9aaf6193f',
  ArrowUp: '9f11f44316b6e7a5', ArrowUpAZ: '440b6ca9a944f49a', Baby: 'e321b27ba54a5a55', Ban: 'af4c18e2c81f032b',
  Bookmark: '36253e845aff16ce', BookmarkCheck: 'd12c1dc1c1923563', Bug: '71f187fe921d11f2', Calendar: 'bd352ead8f2d43a4',
  CalendarDays: '0f13577fb1d13844', Captions: '0f1e492322833366', Check: 'c2df09e401c2a389', CheckCircle2: 'b652478c9ec32238',
  CheckIcon: 'c2df09e401c2a389', ChevronDown: 'b795350e7afbfbd4', ChevronLeft: 'd0ef9f672cff6cc4', ChevronLeftIcon: 'd0ef9f672cff6cc4',
  ChevronRight: '2786b3e4d9c91f3e', ChevronRightIcon: '2786b3e4d9c91f3e', CirclePlay: 'c56cdbe4b0795e3e', Clapperboard: 'cbe8cb410830a158',
  Clock: '387ca21206bc291e', Compass: 'c8bcfc9ceff9b95a', Crown: '33358c68314895e8', Edit2: 'f9d8458c6f036e59',
  Ellipsis: 'b45b990aca5c7c42', ExternalLink: 'c56ea6d72f370ce1', Eye: '9a0609167b803479', EyeOff: 'a185f4ae0fd0f408',
  Film: 'ef8657054699fab4', Folder: 'c4f85d8f82000906', FolderOpen: 'e7f57f61f1f8872a', Globe: 'd3d7be9678a1ab0e',
  Globe2: 'cadf8a545068311b', GripVertical: 'f9b0544883f10127', HardDrive: '7bdcb4626889fbe6', Heart: '8e9bbca7b9872007',
  History: 'f58dc10f594d931d', House: '434a8732a32b93c9', Image: '578195897adc07d5', Info: '1e7856b3466794af',
  KeyRound: 'cd1f5e9dd842dd01', Layers: '6ab39f6db12d31fe', Layout: 'e695074150e8b423', LayoutDashboard: '1b2cdb3eb39ff1a6',
  LayoutGrid: '470bea3dc1cfbf5c', Link2: 'bec09eac06891274', ListVideo: '2b45523fafa7635e', Loader2: 'e36fc7d442ec0c28',
  Lock: 'e465434a865ab1d6', LogOut: 'f3b8a89f3820605d', Mail: '07cd553538d8ab88', Maximize2: 'aa23cc703137845e',
  MaximizeIcon: 'bbbb49a9427c4b8d', Merge: 'fa77531703976325', MinimizeIcon: '1ff1ffb93bc9c328', Monitor: '2e085c57c1326f51',
  MonitorPlay: '8c6cefc05b91f337', MoreVertical: '6b9646f30109ba23', Music: '861f86166bbd0b00', Newspaper: '2b8c3c451c1abb65',
  Palette: '75c75be8f2a4ff27', PauseIcon: '203ccb3c26ac1223', Pencil: '3a2d1e1b73e9e5b7', Play: 'c4618b5ccae80f51',
  PlayCircle: 'c56cdbe4b0795e3e', PlayIcon: 'c4618b5ccae80f51', Plus: 'a1fc962a094ca90f', Radio: '6c6f4a28774afe17',
  RefreshCw: '536bd761e9faf66d', Rocket: '0c53444b79e707e7', RotateCcw: 'a7b0a3eb4791d948', RotateCw: '432f79bec71e1129',
  Satellite: '3439d75a3f8c8bee', Save: 'ee935875aa2469f8', Search: '8e07714bba4ea16d', Send: 'dd4783c5d45cd648',
  Server: 'efb4256b548aa9ad', Settings: '9bfbe8adb06ee142', SettingsIcon: '9bfbe8adb06ee142', Shield: '99b9cfa77f4a4046',
  ShieldAlert: 'b4c103f267dd67e7', ShieldCheck: '1a77b49d31b99f35', ShieldX: '99429544a823b6a2', Shrink: '79c4ccb905364cf7',
  SkipBack: '1d00ba25258ecc86', SkipForward: '411d809f0bcfb53b', SlidersHorizontal: '812f45c5b836a9b8', Smartphone: 'a0c48275d5fc6c83',
  Sparkles: '6bef047595aef544', SquareDashedBottomCode: '40cd2ea90262f584', Star: '559ddd57e5cc930a', Ticket: 'ecca75f6428baac4',
  Trash2: '6922b005752e8ad7', Trophy: 'ba9bac77d56af694', Tv: '3aa9f2a4d6973ed1', Tv2: 'c2f6434ce5f581bf',
  Undo2: 'be361edac3db1929', Upload: '3a00720b50817280', User: '18a3c1137ae82282', Users: '00ce6dceec14e5dc',
  WifiOff: 'f5f2e7e63349dd59', X: 'bf02c34271f1afd7', XCircle: '960d6d91b60051fa', FaChromecast: '9704cc964732e84c',
};

test('every icon draws the same as the package did', () => {
  assert.deepEqual(Object.keys(icons).sort(), Object.keys(EXPECTED).sort());
  for (const [name, icon] of Object.entries(icons)) {
    const sized = name === 'FaChromecast' ? { className: 'h-4 w-4' } : { size: 13, className: 'h-4 w-4', strokeWidth: 1.75 };
    const markup = draw(icon) + draw(icon, sized);
    assert.equal(crypto.createHash('sha256').update(markup).digest('hex').slice(0, 16), EXPECTED[name], name);
  }
});

test('an icon with a name of its own is not hidden from screen readers', () => {
  assert.match(draw(icons.Play), / class="lucide lucide-play" aria-hidden="true">/);
  assert.match(draw(icons.Play, { 'aria-label': 'Play' }), / class="lucide lucide-play" aria-label="Play">/);
  assert.match(draw(icons.Loader2, { className: 'animate-spin', role: 'status' }), / class="lucide lucide-loader-circle animate-spin" role="status">/);
});
