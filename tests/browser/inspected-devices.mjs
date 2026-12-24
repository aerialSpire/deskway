// The devices of the controller fixture's `devices` example and what their hosts answer on the inspect channel: a Mac
// with a terminal, a Linux computer, an Android phone and an iPhone, each with the tools its kind has.
import { CAPS, PROTOCOL_VERSION } from '/js/core/proto.js';

const device = (id, name, os, form, access, caps, tools, display) => ({ id, host: access === 'native' ? id : 'mac', name, os, form, access,
  online: true, version: PROTOCOL_VERSION, caps: [...caps, CAPS.INSPECT], tools, displays: [{ id: '0', x: 0, y: 0, primary: true, ...display }],
  ...(access !== 'native' && { enabled: true }) });
const computerTools = ['app_list', 'app_open', 'app_quit', 'windows', 'ui_tree', 'ui_act'];

export const inspectedDevices = [
  device('mac', 'Studio Mac', 'macos', 'computer', 'native', [CAPS.WORKSPACE, CAPS.DESK], computerTools, { w: 2560, h: 1440 }),
  device('linux', 'build-box', 'linux', 'computer', 'native', [CAPS.WORKSPACE, CAPS.DESK], computerTools, { w: 1920, h: 1080 }),
  device('pixel', 'Pixel 8', 'android', 'phone', 'adb', [CAPS.DESK, CAPS.CLIPBOARD], ['app_list', 'app_open', 'app_quit', 'app_uninstall', 'windows', 'ui_tree', 'ui_act', 'logs', 'notifications'], { w: 1080, h: 2400 }),
  device('iphone', 'iPhone 15 Pro', 'ios', 'phone', 'wda', [CAPS.DESK], ['app_list', 'app_open', 'app_quit', 'windows', 'ui_tree', 'ui_act'], { w: 1179, h: 2556 }),
];

const LONG = 'Regional accessibility configuration and maintenance assistant';
const phoneApps = [['Camera', 'com.example.camera'], [LONG, 'com.example.regional.accessibility.configuration.maintenance'], ['Maps', 'com.example.maps'], ['Settings', 'com.example.settings']];
const computerApps = [['Editor', '/apps/Editor'], [LONG, '/apps/Regional'], ['Terminal', '/apps/Terminal']];
const node = (id, role, name, [x, y, w, h], more) => ({ id, role, name, x, y, w, h, ...more });
const phoneTree = { id: 'root', role: 'screen', x: 0, y: 0, w: 0, h: 0, children: [
  node('e1', 'toolbar', 'Settings', [0, 120, 1080, 180], { children: [node('e2', 'button', 'Back', [24, 150, 120, 120]), node('e3', 'text_field', 'Search settings', [180, 150, 860, 120], { value: 'wifi' })] }),
  node('e4', 'list', undefined, [0, 320, 1080, 1700], { children: [
    node('e5', 'list_item', 'Network and internet', [0, 320, 1080, 200]),
    node('e6', 'switch', LONG, [0, 540, 1080, 200], { value: 'on' }),
    node('e7', 'button', 'Unavailable', [0, 760, 1080, 200], { disabled: true })] })] };
const computerTree = node('w', 'window', 'Notes', [200, 100, 1200, 800], { children: [
  node('w1', 'button', 'New note', [220, 140, 120, 40]), node('w2', 'tree_item', 'Folders', [220, 200, 240, 30])] });

export class InspectedDevice {
  constructor({ id, form }) {
    Object.assign(this, { id, computer: form === 'computer', gone: new Set(), said: 0 });
  }

  answer(op) {
    const apps = this.computer ? computerApps : phoneApps;
    switch (op.op) {
      case 'app_list': return { result: apps.filter(([, path]) => !this.gone.has(path)).map(([name, path]) => ({ name, path })) };
      case 'app_open': return { result: null };
      case 'app_quit': return { result: { pids: [7], still_running: op.name === 'com.example.maps' ? [7] : [] } };
      case 'app_uninstall': this.gone.add(op.app); return { result: null };
      case 'windows': return { result: this.computer ? [
        { id: 11, title: 'Notes — Ideas', app: 'Notes', pid: 70, x: 200, y: 100, w: 1200, h: 800, focused: true },
        { id: 12, title: 'build', app: 'Terminal', pid: 71, x: 0, y: 0, w: 800, h: 600, focused: false },
      ] : [{ id: 1, title: 'Settings', app: 'Settings', pid: 5, x: 0, y: 0, w: 1080, h: 2400, focused: true }] };
      case 'ui_tree': return { result: { window: op.window, root: this.computer ? computerTree : phoneTree, truncated: false } };
      case 'ui_act': return op.action === 'select' ? { error: { code: 'unsupported', message: '', next: '' } } : { result: null };
      case 'logs': {
        this.said++;
        const lines = Array.from({ length: 60 }, (_, i) => `12-23 10:00:${String(i).padStart(2, '0')}.120  1201  1201 I ActivityManager: entry ${i} of poll ${this.said}`);
        return { result: { lines: op.filter ? lines.filter((line) => line.includes(op.filter)) : lines } };
      }
      case 'notifications':
        if (op.action === 'reply') this.gone.add(op.key);
        return { result: op.action === 'list' ? { notifications: this.gone.has('n1') ? [] : [
        { key: 'n1', package: 'com.example.maps', title: 'Lin', text: 'Are you on the way?', time: Date.now() - 120_000, replyable: true },
        { key: 'n2', package: 'com.example.unknown', title: LONG, text: LONG + ' ' + LONG, time: Date.now() - 3_600_000, replyable: false },
      ] } : null };
      default: return { error: { code: 'unsupported', message: '', next: '' } };
    }
  }
}
