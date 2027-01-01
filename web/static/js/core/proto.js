// Wire messages of every channel the browser speaks, written by hand from proto/messages.json
// and checked against it by tests/contract/proto.test.mjs.
//
// Field specs are short strings: s string, i integer, n number, b boolean, o object, a any,
// [T] array of T, {T} map of T, a type name, s:x|y a string limited to those values; a
// trailing ? marks an optional field.

export const PROTOCOL_VERSION = 18;
export const MIN_VERSION = PROTOCOL_VERSION;

// Capabilities. One exists only while some peer of the current protocol may leave it out.
export const CAPS = Object.freeze({
  INPUT: 'input',
  DESK: 'desk',
  CLIPBOARD: 'clipboard',
  FILES: 'files',
  TOUCH: 'touch',
  AUDIO: 'audio',
  WORKSPACE: 'workspace',
  SHELLS: 'shells',
  REPLAY_GZIP: 'replay-gzip',
  FILE_BROWSER: 'file-browser',
  VITALS: 'vitals',
  INSPECT: 'inspect',
  REPROBE: 'reprobe',
});

// A desktop host with a workspace hands terminals between the browser and the computer, and
// takes one session for its desktop and workspace.
export const takeover = (caps) => !!caps?.includes(CAPS.DESK) && caps.includes(CAPS.WORKSPACE);

// Data channel labels.
export const CHANNEL = Object.freeze({
  TERMINAL: 'terminal',
  FILE_MANAGER: 'file-manager',
  FILE_CONTENT: 'file-content',
  FILE_TRANSFER: 'file-transfer',
  INSPECT: 'inspect',
});

const FORMAT = 's:text|html|image|files';
// The one list of reasons a session ends or is refused for, on bye and on the control channel's end.
export const REASONS = Object.freeze(['left', 'taken', 'ended', 'failed', 'gone', 'offline', 'auth', 'sync_pending', 'forbidden', 'permissions', 'no_desktop', 'no_terminal', 'locked', 'no_user_session', 'panel_unavailable', 'user_changed', 'view_only', 'denied', 'full', 'ai_off', 'idle', 'remote_off', 'browser_off']);
const REASON = `s:${REASONS.join('|')}`;
const HOST = 's:online|away';
const CBERR = 's:cancelled|gone|denied|big|unsupported|io';

export const TYPES = Object.freeze({
  FileDir: { path: '[s]', stamp: 's' },
  FileRef: { dir: 'FileDir', entry: 's', stamp: 's' },
  FileRow: { entry: 'FileEntry', stamp: 's', preview: 's:image|text|pdf|video|audio?', open_default: 'b?' },
  FileSort: { by: 's:name|size|modified', direction: 's:asc|desc' },
  FileVolume: { label: 's', free: 'i?', total: 'i?', name: 's?', system: 's?', kind: 's:local|removable|network|optical?' },
  FilePlace: { kind: 's:home|desktop|downloads|documents|drive', path: '[s]', volume: 'FileVolume?' },
  SearchHit: { dir: 'FileDir', row: 'FileRow' },
  FileHint: { entry: 'FileRef', trash: 'b', open_default: 'b' },
  TreeItem: { entry: 'FileRef', relative: '[s]', kind: 's:file|folder', size: 'i?' },
  FileConflict: { seq: 'i', name: 's', incoming: 's:file|folder', existing: 's:file|folder', size: 'i?', modified_ms: 'i?', changed: 'b', choices: '[s]' },
  FileIssue: { entry: 'FileRef?', name: 's?', why: 's:not_found|denied|exists|not_empty|invalid_name|invalid_path|busy|in_use|io|not_regular|changed|size|limit|protocol|cancelled|integrity|expired|unconfirmed|stale|unsupported|trash_unavailable|no_space|unsafe_archive|not_utf8' },
  FileCounts: { items: 'i', bytes: 'i', items_total: 'i?', bytes_total: 'i?', checked: 'i?', skipped: 'i', failed: 'i' },
  View: { w: 'i', h: 'i', maxW: 'i', maxH: 'i', fps: 'i' },
  ICEServer: { urls: '[s]', username: 's?', credential: 's?' },
  Display: { id: 's', x: 'i', y: 'i', w: 'i', h: 'i', primary: 'b' },
  Device: { key_status: 's:ready|sign_in_again?', id: 's', host: 's', name: 's', os: 's', form: 's:computer|phone|tablet|emulator|simulator', access: 's:native|adb|wda', enabled: 'b?', problem: 's:unauthorized|offline|needs_setup|failed|indistinct?', link: 'DeviceLink?', auto_enable: '[s]?', online: 'b', last_seen: 'i?', controller: 'Controller?', terminals: '[TerminalStatus]?', workspace_access: 's:locked|no_user_session|view_only?', remote_off: 'b?', displays: '[Display]?', version: 'i?', app: 's?', machine: 'Machine?', vitals: 'Vitals?', caps: '[s]?', ai: 'AiView?', here: 'b?', tools: '[s]?' },
  Machine: { cpu: 's', cores: 'i', threads: 'i', memory: 'i' },
  Usage: { used: 'i', total: 'i' },
  DiskUsage: { name: 's', used: 'i', total: 'i', system: 'b?' },
  Vitals: { cpu: 'n?', memory: 'Usage', disks: '[DiskUsage]' },
  ProxiedDevice: { id: 's', name: 's', os: 's:android|ios|ipados', form: 's:phone|tablet|emulator|simulator', access: 's:adb|wda', online: 'b', problem: 's:unauthorized|offline|needs_setup|failed|indistinct?', caps: '[s]', tools: '[s]', displays: '[Display]', holder: 'Holder?' },
  AiView: { state: 's:off|on|stopped', level: 's:view|basic|full?', browser: 'b', admin: 'b', ts: 'i', sessions: '[AiSession]' },
  AiSession: { id: 's?', paused: 'b?', name: 's', since: 'i' },
  DeviceLink: { device: 's', preferred: 'b', auto: 'b' },
  Controller: { device: 'b', name: 's', connecting: 'b' },
  AuditQuery: { since: 'i?', until: 'i?', tool: 's?', client: 's?', target: 's?', failed: 'b?', offset: 'i?', limit: 'i' },
  AuditCall: { at: 'i', client: 's', device: 's', session: 's', target: 's', access: 's:native|adb|wda', tool: 's', args: 's', result: 's', detail: 's', ms: 'i?' },
  AuditPage: { calls: '[AuditCall]', total: 'i', clients: '[s]', tools: '[s]' },
  FileEntry: { name: 's', kind: 's:folder|file|link|special', size: 'i', modified: 'i?', created: 'i?', mode: 'i?', owner: 's?', attributes: '[s]?', target: 's?', opens: 'b?' },
  // here identifies the last holder at the computer, attached says whether it still holds the terminal.
  TerminalStatus: { id: 'i', number: 'i', since: 'i', attached: 'b', name: 's', cred: 's?', left: 'i?', here: 'b?', attention: 's:waiting|done|failed?' },
  TerminalPresentation: { id: 'i', number: 'i', since: 'i', attached: 'b', name: 's', cred: 's?', left: 'i?', here: 'b?', title: 's?', program: 's?', cwd: 's?', custom_name: 's?', last_output: 'i?', bell: 'b?', shell: 's?', closable: 'b?', group: 's', workspace_group: 's', status: 'TerminalProgress?', notice: 'TerminalNotice?' },
  TerminalGroupOp: { discriminator: 'kind', variants: {
    create: [{ name: 's', color: 's:blue|teal|green|amber|rose|violet', directory: 's?', terminal: 'i?' }],
    update: [{ id: 's', name: 's?', color: 's:blue|teal|green|amber|rose|violet?', directory: 's?' }],
    delete: [{ id: 's' }],
    assign: [{ id: 's', terminal: 'i', before: 'i?' }, { id: 's', workspace: 's' }],
    unassign: [{ terminal: 'i' }],
  } },
  TerminalGroup: { id: 's', name: 's', kind: 's:custom|workspace', color: 's:blue|teal|green|amber|rose|violet?', directory: 's?' },
  TerminalProgress: { state: 's:working|waiting|done', plugin: 's', reason: 's:permission|question|auth|error?', unread: 'b?' },
  TerminalNotice: { text: 's', at: 'i' },
  ShellChoice: { id: 's', name: 's' },
  Holder: { session: 's', cred: 's?', name: 's', user: 's', established: 'b', since: 'i?', paused: 'b?' },
  Approval: { id: 's', label: 's', ip: 's', created: 'i', device: 'a?' },
  IceCandidate: { candidate: 's', sdpMid: 's?', sdpMLineIndex: 'i?', usernameFragment: 's?' },
  OfferAuth: { k: 's:host-mac|ai-v3', nonce: 's', key_epoch: 'i', page: 's?', mac: 's?', ai_id: 's?', grant: 's?', sig: 's?' },
  AnswerAuth: { sig: 's', hk: 's' },
  Area: { x: 'n', y: 'n', w: 'n', h: 'n' },
  TouchPoint: { i: 'i', x: 'n', y: 'n' },
  Mods: { shift: 'b', ctrl: 'b', alt: 'b', meta: 'b' },
  Locks: { caps: 'b', num: 'b', scroll: 'b' },
  Item: { n: 's', s: 'i' },
  Format: { kind: FORMAT, size: 'i?', w: 'i?', h: 'i?', items: '[Item]?' },
});

const B2S = 'browser->server', S2B = 'server->browser', H2B = 'host->browser', B2H = 'browser->host';
const msg = (dir, fields = {}) => Object.freeze({ dir: dir.split(','), fields: Object.freeze(fields) });

// Every message by channel and type: directions and field specs.
export const CHANNELS = Object.freeze({
  'signaling.browser': {
    discriminator: 'type',
    messages: Object.freeze({
      hello: msg(`${S2B},${B2S}`, { version: 'i', caps: '[s]', build: 's?' }),
      devices: msg(S2B, { devices: '[Device]' }),
      'password-changed': msg(S2B, {}),
      approvals: msg(S2B, { approvals: '[Approval]' }),
      ice: msg(`${B2S},${S2B}`, { ice: '[ICEServer]?', session: 's', epoch: 'i' }),
      watch: msg(B2S, { on: 'b' }),
      visible: msg(B2S, { on: 'b' }),
      notify: msg(S2B, { device: 's', terminal: 'i', number: 'i', state: 's:waiting|done|failed', count: 'i' }),
      locate: msg(B2S, { where: '[s]' }),
      auditreq: msg(B2S, { device: 's', query: 'AuditQuery', probe: 's?' }),
      'ai-control': msg(B2S, { device: 's', session: 's', action: 's:pause|resume|end' }),
      audit: msg(S2B, { device: 's', page: 'AuditPage', probe: 's?' }),
      thumb: msg(S2B, { device: 's', screen: 's?', data: 's' }),
      challenge: msg(B2S, { session: 's', device: 's' }),
      nonce: msg(S2B, { session: 's', nonce: 's', user: 's?', login_id: 's?', auth: 'a?' }),
      offer: msg(B2S, { session: 's', device: 's', epoch: 'i', sdp: 's', auth: 'OfferAuth?' }),
      answer: msg(S2B, { session: 's', epoch: 'i', sdp: 's', auth: 'AnswerAuth' }),
      restart: msg(B2S, { session: 's', epoch: 'i', sdp: 's' }),
      candidate: msg(`${B2S},${S2B}`, { session: 's', candidate: 'IceCandidate' }),
      attach: msg(B2S, { session: 's', device: 's' }),
      attached: msg(S2B, { session: 's', host: HOST }),
      presence: msg(S2B, { session: 's', host: HOST }),
      bye: msg(`${B2S},${S2B}`, { session: 's', reason: REASON, by: 's?', same: 'b?', host_ended: 'b?' }),
    }),
  },
  control: {
    discriminator: 't',
    messages: Object.freeze({
      hello: msg(`${H2B},${B2H}`, { version: 'i', caps: '[s]' }),
      end: msg(`${B2H},${H2B}`, { reason: REASON, by: 's?', same: 'b?' }),
      k: msg(B2H, { c: 's', d: 'b' }),
      kc: msg(B2H, { ch: 's', mods: 'Mods' }),
      x: msg(B2H, { v: 's' }),
      sync: msg(B2H, { locks: 'Locks', mods: 'Mods' }),
      b: msg(B2H, { b: 'i', d: 'b', x: 'n', y: 'n' }),
      w: msg(B2H, { dx: 'n', dy: 'n' }),
      touch: msg(B2H, { points: '[TouchPoint]' }),
      m: msg(B2H, { x: 'n', y: 'n', s: 'i' }),
      mr: msg(B2H, { dx: 'n', dy: 'n', s: 'i' }),
      lc: msg(B2H, { on: 'b' }),
      view: msg(B2H, { w: 'i', h: 'i', maxW: 'i', maxH: 'i', fps: 'i' }),
      display: msg(B2H, { v: 's' }),
      'capture-keyframe': msg(B2H),
      displays: msg(H2B, { list: '[Display]', cur: 's' }),
      capture: msg(H2B, { v: 's:no-display|ready' }),
      'workspace-access': msg(H2B, { reason: 's:locked|no_user_session|view_only?', account: 's?' }),
      'workspace-unlock': msg(B2H, { password: 's' }),
      'workspace-unlock-result': msg(H2B, { result: 's:ok|wrong|wait|unavailable', tries: 'i?', seconds: 'i?' }),
      'desk-open': msg(B2H, { display: 's?', view: 'View', force: 'b?' }),
      'files-view': msg(B2H, { visible: 'b' }),
      'desk-close': msg(B2H, {}),
      'desk-opened': msg(H2B, {}),
      'desk-closed': msg(H2B, { reason: 's:held|left|taken|ended', by: 's?' }),
      'desk-refused': msg(H2B, { why: 's:active|no_desktop|permissions|no_user_session', holder: 'Holder?' }),
      'ai-act': msg(H2B, { display: 's', points: '[TouchPoint]?', area: 'Area?', ms: 'i' }),
      'send-rate': msg(H2B, { state: 's:ok|congested', estimate: 'i' }),
      'rate-strategy': msg(B2H, { strategy: 's:standard|steady|loss' }),
      reprobe: msg(B2H),
      'open-terminal-url': msg(B2H, { seq: 'i', id: 'i', url: 's' }),
      'open-terminal-url-result': msg(H2B, { seq: 'i', ok: 'b' }),
      shells: msg(B2H),
      'shell-settings': msg(H2B, { shells: '[ShellChoice]', current: 'ShellChoice?', directory: 's?' }),
      'set-shell': msg(B2H, { seq: 'i', id: 's' }),
      'set-shell-result': msg(H2B, { seq: 'i', ok: 'b' }),
      'terminal-list': msg(H2B, { epoch: 's', rev: 'i', more: 'b', terminals: '[TerminalPresentation]', removed: '[i]?', order: '[i]?', groups: '[TerminalGroup]?' }),
      'terminal-group': msg(B2H, { seq: 'i', op: 'TerminalGroupOp' }),
      'terminal-group-result': msg(H2B, { seq: 'i', ok: 'b' }),
      'terminal-send-offer': msg(H2B, { id: 'i', paths: '[s]' }),
      'terminal-rename': msg(B2H, { id: 'i', name: 's' }),
      'terminal-seen': msg(B2H, { id: 'i' }),
      'end-terminal': msg(B2H, { id: 'i' }),
      'end-terminal-result': msg(H2B, { id: 'i', ok: 'b' }),
      desk: msg(H2B, { v: 's' }),
      cs: msg(H2B, { w: 'i', h: 'i', hx: 'i', hy: 'i', d: 's' }),
      layout: msg(H2B, { name: 's', labels: '{s}', shift: '{s}' }),
      audio: msg(B2H, { on: 'b' }),
      clipshare: msg(`${B2H},${H2B}`, { on: 'b' }),
      cb: msg(`${B2H},${H2B}`, { gen: 'i?', owner: 's:host|browser?', formats: '[Format]', text: 's?', id: 's?' }),
      cbreq: msg(`${H2B},${B2H}`, { gen: 'i', format: FORMAT, id: 's', i: 'i?' }),
      cbdata: msg(`${B2H},${H2B}`, { gen: 'i', format: FORMAT, id: 's', text: 's?', html: 's?', size: 'i?' }),
      cberr: msg(`${B2H},${H2B}`, { gen: 'i', id: 's', why: CBERR }),
    }),
  },
  move: {
    discriminator: 't',
    messages: Object.freeze({
      m: msg(B2H, { x: 'n', y: 'n', s: 'i' }),
      mr: msg(B2H, { dx: 'n', dy: 'n', s: 'i' }),
      cp: msg(H2B, { x: 'n', y: 'n', v: 'b', s: 'i' }),
    }),
  },
  file: {
    discriminator: 't',
    messages: Object.freeze({
      put: msg(B2H, { id: 's', kind: 's:files|image|text|html', items: '[Item]', gen: 'i?' }),
      ready: msg(H2B, { id: 's' }),
      done: msg(H2B, { id: 's', names: '[s]' }),
      meta: msg(H2B, { id: 's', name: 's', size: 'i', mime: 's?', gen: 'i' }),
      fin: msg(H2B, { id: 's' }),
      cancel: msg(`${B2H},${H2B}`, { id: 's' }),
      err: msg(H2B, { id: 's', why: 's:big|locked|io|gone|unsupported|timeout|size|image' }),
    }),
  },
  [CHANNEL.INSPECT]: {
    discriminator: 't',
    messages: Object.freeze({
      ask: msg(B2H, { r: 'i', op: 'o' }),
      answer: msg(H2B, { r: 'i', part: 's', more: 'b' }),
    }),
  },
  [CHANNEL.FILE_MANAGER]: {
    discriminator: 't',
    messages: Object.freeze({
      inspect: msg(B2H, { r: 'i', entries: '[FileRef]' }),
      inspected: msg(H2B, { r: 'i', items: '[FileHint]' }),
      archive_info: msg(`${B2H},${H2B}`, { r: 'i', entry: 'FileRef?', revision: 's?', items: 'i?', bytes: 'i?' }),
      job_answer: msg(B2H, { r: 'i', job: 'i', seq: 'i', choice: 's:replace|merge|keep_both|skip', rest: 'b?' }),
      list: msg(B2H, { r: 'i', path: '[s]?', sort: 'FileSort', hidden: 'b', folders_only: 'b', cursor: 's?' }),
      listing: msg(H2B, { r: 'i', dir: 'FileDir?', rows: '[FileRow]', roots: 'b', count: 'i', volume: 'FileVolume?', cursor: 's?' }),
      places: msg(`${B2H},${H2B}`, { r: 'i', items: '[FilePlace]?' }),
      resolve_dir: msg(B2H, { r: 'i', text: 's?', dir: 'FileDir?' }),
      'resolve-terminal-path': msg(B2H, { r: 'i', id: 'i', text: 's' }),
      'resolved-terminal-path': msg(H2B, { r: 'i', path: 's', kind: 's:file|folder', size: 'i', dir: 'FileDir', row: 'FileRow?' }),
      directory: msg(H2B, { r: 'i', dir: 'FileDir', absolute: 's?' }),
      image_cache: msg(B2H, { r: 'i' }),
      image_cache_dir: msg(H2B, { r: 'i', dir: 'FileDir', absolute: 's' }),
      mkdir: msg(B2H, { r: 'i', dir: 'FileDir', name: 's' }),
      ensure_dir: msg(B2H, { r: 'i', dir: 'FileDir', parts: '[s]' }),
      rename: msg(B2H, { r: 'i', entry: 'FileRef', name: 's' }),
      open_folder: msg(B2H, { r: 'i', dir: 'FileDir' }),
      reveal_entry: msg(B2H, { r: 'i', entry: 'FileRef' }),
      open_default: msg(B2H, { r: 'i', entry: 'FileRef' }),
      ok: msg(H2B, { r: 'i' }),
      neighbor: msg(B2H, { r: 'i', entry: 'FileRef', sort: 'FileSort', hidden: 'b', direction: 's:previous|next' }),
      neighbor_result: msg(H2B, { r: 'i', row: 'FileRow?', index: 'i?', total: 'i?' }),
      content_open: msg(B2H, { r: 'i', entry: 'FileRef', purpose: 's:preview|thumbnail|edit|relay' }),
      content: msg(H2B, { r: 'i', handle: 's', revision: 's', size: 'i', mime: 's', preview: 's:image|text|pdf|video|audio?' }),
      content_close: msg(B2H, { r: 'i', handle: 's' }),
      job_start: msg(B2H, { r: 'i', op: 'o' }),
      job_started: msg(H2B, { r: 'i', job: 'i' }),
      job_next: msg(B2H, { r: 'i', job: 'i' }),
      job_cancel: msg(B2H, { r: 'i', job: 'i' }),
      job_update: msg(H2B, { r: 'i', job: 'i', state: 's:queued|running|conflict|cancelling|done|partial|cancelled|failed', counts: 'FileCounts', hits: '[SearchHit]?', tree: '[TreeItem]?', conflict: 'FileConflict?', issues: '[FileIssue]?', stop: 's:time|entries|results|unreadable?', why: 's:not_found|denied|exists|not_empty|invalid_name|invalid_path|busy|in_use|io|not_regular|changed|size|limit|protocol|cancelled|integrity|expired|unconfirmed|stale|unsupported|trash_unavailable|no_space|unsafe_archive|not_utf8?' }),
      error: msg(H2B, { r: 'i', why: 's:not_found|no_directory|denied|exists|not_empty|invalid_name|invalid_path|busy|in_use|io|not_regular|changed|size|limit|protocol|cancelled|integrity|expired|unconfirmed|stale|unsupported|trash_unavailable|no_space|unsafe_archive|not_utf8' }),
    }),
  },
  [CHANNEL.FILE_CONTENT]: {
    discriminator: 't',
    messages: Object.freeze({
      zip_download: msg(B2H, { id: 'i', entries: '[FileRef]' }),
      zip_progress: msg(H2B, { id: 'i', counts: 'FileCounts' }),
      text_save: msg(B2H, { id: 'i', handle: 's', size: 'i', base: 's', overwrite: 's?' }),
      ready: msg(H2B, { id: 'i', size: 'i', offset: 'i' }),
      text_changed: msg(H2B, { id: 'i', revision: 's' }),
      text_saved: msg(H2B, { id: 'i', offset: 'i', revision: 's' }),
      range: msg(B2H, { id: 'i', handle: 's', offset: 'i', length: 'i' }),
      stream_ready: msg(H2B, { id: 'i', size: 'i?' }),
      start: msg(B2H, { id: 'i', offset: 'i' }),
      ack: msg(`${B2H},${H2B}`, { id: 'i', offset: 'i' }),
      finish: msg(`${B2H},${H2B}`, { id: 'i', offset: 'i', sha256: 's' }),
      done: msg(`${B2H},${H2B}`, { id: 'i', offset: 'i' }),
      cancel: msg(B2H, { id: 'i' }),
      timeout: msg(H2B, { id: 'i' }),
      error: msg(`${B2H},${H2B}`, { id: 'i', why: 's:not_found|denied|exists|invalid_name|invalid_path|busy|io|not_regular|changed|size|limit|protocol|cancelled|integrity|expired|unconfirmed' }),
    }),
  },
  [CHANNEL.FILE_TRANSFER]: {
    discriminator: 't',
    messages: Object.freeze({
      upload: msg(B2H, { id: 'i', path: '[s]', name: 's', size: 'i', folder_stamp: 's' }),
      download: msg(B2H, { id: 'i', path: '[s]', entry: 's', limit: 'i?', entry_stamp: 's' }),
      resume: msg(B2H, { id: 'i' }),
      conflict: msg(H2B, { id: 'i', size: 'i', modified: 'i', changed: 'b?' }),
      replace: msg(B2H, { id: 'i' }),
      ready: msg(H2B, { id: 'i', size: 'i', offset: 'i' }),
      start: msg(B2H, { id: 'i', offset: 'i' }),
      ack: msg(`${B2H},${H2B}`, { id: 'i', offset: 'i' }),
      finish: msg(`${B2H},${H2B}`, { id: 'i', offset: 'i', sha256: 's' }),
      done: msg(`${B2H},${H2B}`, { id: 'i', offset: 'i' }),
      cancel: msg(B2H, { id: 'i' }),
      error: msg(`${B2H},${H2B}`, { id: 'i', why: 's:not_found|denied|exists|invalid_name|invalid_path|busy|io|not_regular|changed|size|limit|protocol|cancelled|integrity|expired|unconfirmed' }),
    }),
  },
  terminal: {
    discriminator: 't',
    messages: Object.freeze({
      open: msg(B2H + ',panel->host', { rows: 'i', cols: 'i', id: 'i?', new: 'b?', take: 'b?', force: 'b?', holder_rev: 'i?', group: 's?', dir: 's?', replay_limit: 'i?' }),
      opened: msg(H2B, { id: 'i?', number: 'i', replay: 'i?', encoding: 's:gzip?', truncated: 'b?', holder_rev: 'i?' }),
      resize: msg(B2H, { rows: 'i', cols: 'i' }),
      ack: msg(`${B2H},${H2B}`, { bytes: 'i' }),
      close: msg(B2H),
      released: msg(H2B),
      terminate: msg(B2H),
      closed: msg(H2B),
      detached: msg(H2B, { reason: 's:taken' }),
      exit: msg(H2B, { code: 'i' }),
      error: msg(H2B, { why: 's:open|typing|start|close|io|protocol', holder: 's?' }),
    }),
  },
});

// Type constants, so code names messages instead of spelling strings.
export const Signal = Object.freeze({
  HELLO: 'hello', DEVICES: 'devices', APPROVALS: 'approvals', PASSWORD_CHANGED: 'password-changed', ICE: 'ice', WATCH: 'watch', THUMB: 'thumb',
  CHALLENGE: 'challenge', NONCE: 'nonce', OFFER: 'offer', ANSWER: 'answer', RESTART: 'restart',
  CANDIDATE: 'candidate', ATTACH: 'attach', ATTACHED: 'attached', PRESENCE: 'presence', BYE: 'bye',
  LOCATE: 'locate', AUDIT_REQ: 'auditreq', AUDIT: 'audit', AI_CONTROL: 'ai-control', VISIBLE: 'visible', NOTIFY: 'notify',
});
export const Control = Object.freeze({
  HELLO: 'hello', END: 'end', KEY: 'k', CHAR: 'kc', TEXT: 'x', SYNC: 'sync',
  BUTTON: 'b', WHEEL: 'w', TOUCH: 'touch', MOVE: 'm', MOVE_BY: 'mr', LOCAL_CURSOR: 'lc', VIEW: 'view', DISPLAY: 'display',
  CAPTURE_KEYFRAME: 'capture-keyframe', DISPLAYS: 'displays', CAPTURE: 'capture', DESK: 'desk',
  OPEN_TERMINAL_URL: 'open-terminal-url', OPEN_TERMINAL_URL_RESULT: 'open-terminal-url-result',
  SHELLS: 'shells', SHELL_SETTINGS: 'shell-settings', SET_SHELL: 'set-shell', SET_SHELL_RESULT: 'set-shell-result',
  WORKSPACE_ACCESS: 'workspace-access', WORKSPACE_UNLOCK: 'workspace-unlock', WORKSPACE_UNLOCK_RESULT: 'workspace-unlock-result',
  TERMINAL_LIST: 'terminal-list', DESK_OPEN: 'desk-open', FILES_VIEW: 'files-view', DESK_CLOSE: 'desk-close', DESK_OPENED: 'desk-opened', DESK_CLOSED: 'desk-closed', DESK_REFUSED: 'desk-refused', AI_ACT: 'ai-act', SEND_RATE: 'send-rate', RATE_STRATEGY: 'rate-strategy', REPROBE: 'reprobe',
  TERMINAL_GROUP: 'terminal-group', TERMINAL_GROUP_RESULT: 'terminal-group-result', TERMINAL_SEND_OFFER: 'terminal-send-offer',
  TERMINAL_RENAME: 'terminal-rename', TERMINAL_SEEN: 'terminal-seen',
  END_TERMINAL: 'end-terminal', END_TERMINAL_RESULT: 'end-terminal-result',
  CURSOR_SHAPE: 'cs', LAYOUT: 'layout', CLIP_SHARE: 'clipshare', AUDIO: 'audio', CLIPBOARD: 'cb',
  CLIPBOARD_REQUEST: 'cbreq', CLIPBOARD_DATA: 'cbdata', CLIPBOARD_ERROR: 'cberr',
});
export const Move = Object.freeze({ TO: 'm', BY: 'mr', CURSOR_POS: 'cp' });
// Not named File: that is the DOM's.
export const FileMsg = Object.freeze({ PUT: 'put', READY: 'ready', DONE: 'done', META: 'meta', FIN: 'fin', CANCEL: 'cancel', ERR: 'err' });
export const FILE_MANAGER_MAX_BYTES = 64 * 1024;
export const PaneMsg = Object.freeze({
  BIND: 'bind', BOUND: 'bound', ATTACH_READY: 'attach-ready', SEND_UNAVAILABLE: 'send-unavailable', RENAME: 'rename',
  FOCUS: 'focus', BLUR: 'blur',
});
export const TerminalMsg = Object.freeze({
  OPEN: 'open', OPENED: 'opened', RESIZE: 'resize', ACK: 'ack', CLOSE: 'close', RELEASED: 'released', TERMINATE: 'terminate', CLOSED: 'closed', DETACHED: 'detached', EXIT: 'exit', ERROR: 'error',
});
export const DATA_CHUNK = 16 * 1024;
// Clipboard text and HTML up to this size travel inline; larger data goes on the file channel.
export const CLIPBOARD_INLINE = 48 * 1024;
// Signaling round trips below each bound show 4, 3 and 2 of 4 bars; slower ones show 1.
export const LATENCY_BARS_MS = Object.freeze([100, 180, 260]);
export const TERMINAL_FRAME = DATA_CHUNK;
export const TERMINAL_REPLAY_HISTORY = 1024 * 1024;
export const TERMINAL_REPLAY_MAX = TERMINAL_REPLAY_HISTORY + 4096;
export const FileTransferMsg = Object.freeze({
  UPLOAD: 'upload', DOWNLOAD: 'download', READY: 'ready', START: 'start', ACK: 'ack', FINISH: 'finish',
  DONE: 'done', CANCEL: 'cancel', ERROR: 'error', RESUME: 'resume', CONFLICT: 'conflict', REPLACE: 'replace',
});
export const FILE_TRANSFER_HEADER = 12;
export const FILE_TRANSFER_FRAME = DATA_CHUNK;
export const FILE_TRANSFER_WINDOW = 4 * (FILE_TRANSFER_FRAME - FILE_TRANSFER_HEADER);
export const TERMINAL_OUTPUT_WINDOW = 128 * 1024;
export const TERMINAL_INPUT_WINDOW = 64 * 1024;

// Parses a field spec into { kind, of, values, optional }.
function parseSpec(spec) {
  let s = spec;
  const optional = s.endsWith('?');
  if (optional) s = s.slice(0, -1);
  if (s.startsWith('[')) return { kind: 'array', of: s.slice(1, -1), optional };
  if (s.startsWith('{')) return { kind: 'map', of: s.slice(1, -1), optional };
  if (s.startsWith('s:')) return { kind: 'string', values: s.slice(2).split('|'), optional };
  const base = { s: 'string', i: 'integer', n: 'number', b: 'boolean', o: 'object', a: 'any' }[s];
  return base ? { kind: base, optional } : { kind: 'type', of: s, optional };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkValue(spec, v, path) {
  const p = typeof spec === 'string' ? parseSpec(spec) : spec;
  switch (p.kind) {
    case 'any': return null;
    case 'string':
      if (typeof v !== 'string') return `${path}: not a string`;
      return p.values && !p.values.includes(v) ? `${path}: ${JSON.stringify(v)} is not one of ${p.values.join(', ')}` : null;
    case 'integer': return Number.isInteger(v) ? null : `${path}: not an integer`;
    case 'number': return Number.isFinite(v) ? null : `${path}: not a number`;
    case 'boolean': return typeof v === 'boolean' ? null : `${path}: not a boolean`;
    case 'object': return isObject(v) ? null : `${path}: not an object`;
    case 'array':
      if (!Array.isArray(v)) return `${path}: not an array`;
      for (let i = 0; i < v.length; i++) {
        const e = checkValue(p.of, v[i], `${path}[${i}]`);
        if (e) return e;
      }
      return null;
    case 'map':
      if (!isObject(v)) return `${path}: not an object`;
      for (const [k, x] of Object.entries(v)) {
        const e = checkValue(p.of, x, `${path}.${k}`);
        if (e) return e;
      }
      return null;
    default:
      const type = TYPES[p.of];
      if (!type) return `${path}: unknown type ${p.of}`;
      if (!type.variants) return checkFields(type, v, path, false);
      if (!isObject(v)) return `${path}: not an object`;
      const { [type.discriminator]: kind, ...fields } = v;
      return Object.hasOwn(type.variants, kind) && type.variants[kind].some((shape) => !checkFields(shape, fields, path, true))
        ? null : `${path}: invalid ${p.of} variant`;
  }
}

function checkFields(fields, v, path, strict) {
  if (!isObject(v)) return `${path}: not an object`;
  for (const [name, spec] of Object.entries(fields)) {
    const p = parseSpec(spec);
    if (v[name] === undefined) {
      if (!p.optional) return `${path}.${name}: missing`;
      continue;
    }
    const e = checkValue(p, v[name], `${path}.${name}`);
    if (e) return e;
  }
  if (strict) {
    for (const k of Object.keys(v)) if (!Object.hasOwn(fields, k)) return `${path}.${k}: not in the definition`;
  }
  return null;
}

// Checks a message for a channel: null when valid, else what is wrong. Unknown fields are
// allowed (a newer peer may add optional ones) unless `strict`.
export function validate(channel, m, { strict = false, direction } = {}) {
  const ch = CHANNELS[channel];
  if (!ch) return `unknown channel ${channel}`;
  if (!isObject(m)) return 'not an object';
  const type = m[ch.discriminator];
  if (typeof type !== 'string' || !Object.hasOwn(ch.messages, type)) return `${channel}: unknown message ${JSON.stringify(type)}`;
  if (direction && !ch.messages[type].dir.includes(direction)) return `${channel} ${type}: invalid direction`;
  const rest = { ...m };
  delete rest[ch.discriminator];
  return checkFields(ch.messages[type].fields, rest, `${channel} ${type}`, strict);
}
