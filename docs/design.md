# Design standard

Every Deskway surface uses the same visual language: the browser client (`web/static`) and the
host's panel, setup window, terminal window and in-session bar (`host/src/ui`). The host keeps its own
copy of the web parts it uses (`host/src/ui/web`, frozen); this standard describes the browser client's.

The client's styles are `web/static/styles/`, one file per part, loaded lowest first by `styles/app.css`:

- `tokens.css`: every value (fonts, colours, sizes, spacing, radii, shadows, motion) in both appearances. Only
  this file holds values.
- `base.css`: the elements, pointers and focus.
- `components/`: one file per component (`button.css`, `menu.css`, `dialog.css`, …). A component draws itself
  in its own file only.
- `frames/`: the app bar, the view frame, the workspace's sidebar and layer.
- `tools/`: the desktop, files, AI, and the terminal's parts (`tools/terminal/`).
- `pages/`: the pages' own pieces.
- `frames/layout.css` and `frames/portrait.css` last: what changes by orientation and size, over all of them.

`tests/unit/design.test.mjs` holds every file but `tokens.css` to the tokens and each component to its file.

## Tokens (`styles/tokens.css`, `:root`)

Component and page styles use only the semantic names below. No colour, size, radius, spacing
or shadow is written as a literal anywhere else.

| Group | Tokens |
|---|---|
| Colour, page | `--ground` page, `--surface` cards and dialogs, `--frame` behind pictures, `--screen` an empty picture, `--terminal-screen` terminal panes and emulator |
| Colour, text | `--ink` text, `--quiet` secondary text, `--faint` disabled and offline |
| Colour, lines | `--line` dividers, `--line-strong` control borders, `--hover` hover fill, `--press` pressed fill, `--scrim` behind dialogs |
| Colour, meaning | `--accent` (+ `--accent-soft` fill, `--accent-line` border), `--ok` (+ `--ok-soft`), `--warn` (+ `--warn-soft`), `--danger` (+ `--danger-soft`, `--danger-line`), `--on-accent` text on filled colours, `--switch-off` |
| Colour, over the remote picture | `--dark` panels, `--dark-solid` the keyboard, `--dark-ink`, `--dark-quiet`, `--dark-key`, `--dark-key-quiet`, `--dark-key-down`, `--dark-hover`, `--dark-press` |
| Type | `--fs-caption` 12, `--fs-small` 13, `--fs-body` 14, `--fs-subtitle` 16, `--fs-title` 20, `--fs-display` 28. `--lh-body` 1.6, `--lh-tight` 1.42, `--lh-title` 1.25. Weights 300 (light titles and display type), `--w-text` 350 (body and secondary text), and 400 (headings, emphasis and buttons). Items of the dense lists (a terminal in the sidebar, a pane heading, a file) share one definition: `--fs-item` 12 for the name, `--fs-item-detail` 11 for what is known about it, 14 and 12 where the main pointer is a finger, and `--fs-tag` 10 for numbers and tags. `--fs-mini` 11 only where readings must fit and cannot wrap: the gauges on a computer card in a portrait window, and the session toolbar's buttons when its row is tight. Text the person sizes (terminal text, 8 to 32) is content, not interface. |
| Spacing | `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 20, `--s6` 24, `--s8` 32, `--s12` 48 |
| Radius | `--r-inline-icon` 3 (inline icon buttons), `--r-small` 4 (tags, menu items, thumbnails), `--r-control` 6 (buttons, inputs, steppers), `--r-box` 8 (menus, notices, panels), `--r-card` 10 (cards, lists, dialogs, terminals); `--r-capsule` for floating terminal controls, circles use `50%` |
| Height | `--h-inline-icon` 18 (inline icon buttons), `--h-mini` 24 (buttons in note cards and the control strip), `--h-compact` 32 (in-row actions, the toolbar with a mouse), `--h-row` 40 (menu items), `--h-control` 44 (actions, inputs and dense rows, touch-sized), `--h-list` 64 (rows on pages), `--h-session-note` 28 (the session's note cards) |
| Width | `--w-session-note` 300 (the session's note cards, in every language and state) |
| Shadow | `--shadow-card` (every card that rests on a page or dialog), `--shadow-lit` with `--edge-lit` (a card that opens when pressed, under the pointer or reached by keyboard), `--shadow-pop` (menus, dialogs, the toolbar), `--shadow-float` (anything over the remote picture), `--shadow-terminal-pop` (dialogs and menus over a terminal pane), `--shadow-focus` (a field's ring), `--shadow-focus-key`, `--shadow-focus-primary` and `--shadow-focus-dark` (a control reached by the keys), `--shadow-knob` (a switch's thumb) |

Depth is the terminal card's everywhere: a flat face, a 1 px edge and one tight shadow. There are no
gradients, top lights or inset shadows on controls, and a control inside a card casts no shadow of its
own. Dialogs and the Host windows stand on `--dialog-ground`, one step behind `--surface`, so that the
cards on them show; inputs use `--field`.

There is one font stack per language (`--font-zh-hans`, `--font-zh-hant`, `--font-en`), selected
by the document's `lang` attribute, and `--font-mono` for codes.

The web client and Host bundle the upright variable font from [Inter v4.1](https://github.com/rsms/inter/releases/tag/v4.1).
`web/static/fonts/InterVariable-latin.woff2` was subset with fontTools to the Google Fonts
Latin range listed below. It retains the variable weight axis (100–900) and OpenType layout
features. The Simplified and Traditional Chinese stacks keep their existing fallback fonts.
On Windows the Chinese faces are chosen by weight (`Deskway Windows CJK SC` and `TC`): light titles (300) use the Light face and all other text the Regular face, which stays legible at small sizes. Inter is distributed under
the [SIL Open Font License 1.1](../web/static/fonts/Inter-OFL.txt).

```text
U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308,
U+0329, U+2000-206F, U+20AC, U+2122, U+2190-2193, U+2212, U+2215, U+FEFF, U+FFFD
```

The browser terminal, Deskway Shell and its settings sample share the font stack built by
`terminal-font.js`. The stack starts with `Deskway Maple Mono` or the installed family selected in
Settings, then lists `ui-monospace`, `SFMono-Regular`, `SF Mono`, `Menlo`, `Monaco`,
`Cascadia Mono`, `Consolas`, `Courier New`, `DejaVu Sans Mono`, `Liberation Mono`,
`Noto Sans Mono`, `Roboto Mono` and `Droid Sans Mono`. The page language's local CJK family and
generic `monospace` come last. Each CJK family uses regular faces from the Chinese body stacks.
Simplified and Traditional Chinese use their corresponding lists, and the default tries the
Simplified list followed by the Traditional list. The local families are restricted to CJK
Unicode ranges. The system monospace faces supply Latin glyphs when the first family cannot.

The four shipped faces come from Maple Mono NL v7.9 under the SIL Open Font License 1.1.
Both terminals wait up to 2 seconds for the regular and bold faces before xterm measures its
cells. With Maple Mono selected, the terminal uses the system stack for its lifetime if either
face fails or the wait expires. A later terminal can use Maple Mono once both faces have loaded.
Both emulators disable ligatures. Local CJK fonts keep the 140 MB CJK variant out of the bundle.
[Vendored font details](../web/static/vendor/README.md#maple-mono)

## Deskway mark

`host/src/icon.rs` draws a phone 170 units wide and 300 tall with 32-unit corners. A round
lens with a 150-unit radius sits on the phone's right edge. Beside the name in the app
bar, `appMark()` shows the same tile as a vector drawn for small sizes; host windows draw the host's from their
own copy.

Aurora is the controller tile and README logo. Night is the dark host tile for Windows and
macOS. Both use flat fills at the smallest sizes, heavier rims at intermediate sizes and
frosted glass at larger sizes. The Android maskable icon fills its background and keeps the
mark inside the safe zone. The Android host app has Night in the system's layers (ground, mark and
a one-colour mark for themed icons), with the mark clear of every shape a launcher crops to; its
status notification shows the one-colour mark. The iOS Home Screen icon fills its background up to the system's
rounded corners. The macOS app tile sits inside the system icon grid.

A prompt badge identifies the host's terminal window and the controller's Terminal favicon
and installed shortcut. The Windows tray menu shows a small Night tile for Deskway and a
prompt tile for Terminal. In the notification area, a cut-out separates the state badge from
the Night tile. The badge is blue while a person or AI client controls the computer and amber
after five seconds of an unreachable server or failed local service. The macOS menu bar uses a
monochrome template with solid shapes separated by gaps, a dot for control and a ring for
attention. The tooltip names the current state, and macOS also shows it in the menu.

## Components

Generic controls live in `web/static/js/ui/`. Terminal controls live in `web/static/js/ui/terminal/`. Host-only controls live in `host/src/ui/`
and load through the host's asset table. Panel, setup, terminal, the control strip and the macOS
transfer notice use the same embedded page builder and page bridge. The transfer notice uses the
strip's document with a transfer flag.

| Library component | Module under `web/static/js/ui/` |
|---|---|
| Icons, buttons, list and setting rows, notice, state card, copyable code | `controls.js`, `tool-button.js` |
| The five ways of waiting | `waiting.js` |
| Toast | `toast(text, ms)` in `ui/toast.js` shows one transient message near the bottom of the visible work area, above the safe area, keyboard and active input line. Duplicate messages do not restart the timer. Short feedback cannot replace an error. | Browser | `components/toast.css` |
| Page bar and title area | `page-bar.js` |
| Search field: the sidebar's, and the filters of a device's apps and log | `search-field.js` |
| AI clients using a device: their names, and Pause, Resume and End session | `ai-sessions.js` |
| Menu item, dropdown and point menu, press-and-hold trigger | `menu.js`, `hold-menu.js` |
| Clipped text tip | `tip.js` |
| Overlay dialog, form and name prompt | `dialogs.js` |
| Dialog keyboard handling, native questions and host answers | `confirmation.js`, `native-confirmation.js` |
| Choice dialog (`chooseOne()`) | `choice-dialog.js` |
| Stepper, password field, Compose field | `stepper.js`, `password-field.js`, `compose-box.js` |
| Focus, pointer appearance and DOM updates | `focus.js`, `app-feel.js`, `dom-update.js` |
| Draggable panel, seam, floating bar and horizontal scrolling | `floating.js`, `split-divider.js`, `floating-bar.js`, `scroll-sideways.js` |
| Note and progress card | `progress.js` |
| Shell window, tabs, panes, zoom dock and divider layout | `terminal/shell/view.js`, `terminal/shell/workspace.js`, `terminal/shell/tabs.js`, `terminal/shell/pane.js`, `terminal/shell/zoom.js`, `terminal/shell/pane-layout.js` |
| Terminal cards, group headings, sidebar, tab previews and settings | `terminal/shell/card.js`, `terminal/terminal-groups.js`, `terminal/shell/sidebar.js`, `terminal/shell/tab-preview.js`, `terminal/shell/settings-view.js` |
| Terminal emulator, touch input, search, selection, links, notices and access card | `terminal/terminal-emulator.js`, `terminal/touch-terminal.js`, `terminal/terminal-search.js`, `terminal/terminal-selection.js`, `terminal/terminal-interaction.js`, `terminal/terminal-notices.js`, `terminal/workspace-access.js` |
| Portrait terminal buttons and buffer overview | `terminal/portrait/controls.js`, `terminal/portrait/overview.js` |

| Component | Classes and rules | Surfaces | Stylesheet |
|---|---|---|---|
| Button | `.btn` is every button. It is secondary (outlined) by default; `.primary` is filled with the accent colour, `.text` has no border or fill, and `.danger` uses the danger colour for its text, or as its fill with `.primary`. Heights: `--h-control` by default, `.compact` (`--h-compact`), `.mini` (`--h-mini`) and `.inline` (`--h-inline-icon`). The default height is for a page's main actions only: sign in, first setup, the AI approval page, the host panel's sign-in, run-here, end and start actions, the password that unlocks a locked computer's workspace, taking over a terminal pane another device holds, the installer's steps, a computer's Terminal and Files, and the action row at the top of a list page. Everything that asks or answers in a dialog or confirmation (`.dialog-actions`), a setting's own button, and the actions of a panel, a note or an overlay are `.compact`; in a dialog a finger still gets 44 high. `.icon` is a square button holding only an icon. `.on-dark` sits on the remote picture, a terminal, the on-screen keyboard or a note card. `.picker` opens a menu and turns its chevron while the menu is open. `.more` is the borderless ⋯ menu button: its dots align with the content's right edge, use `--quiet` at rest, `--ink` on hover and `--accent` while open, and a transparent 40 × 44 px hit area takes no layout space. A container sizes its buttons through `--btn-h`, `--btn-fs` and `--btn-pad`, and colours its text and icon buttons through `--btn-text`. A view or dialog has at most one primary button, placed rightmost among its actions. | All | `components/button.css` |
| Selected | One rule for every pressed, selected or open control: `aria-pressed`, `aria-selected` or `.selected` (and an open text or icon button) fill it with `--accent-soft` and colour it `--accent`; a bordered control also takes the accent border, and a dark button the accent fill. Components set the state only. | All | `components/button.css` |
| Option | `.option` is a bordered choice among a few: the displays, the ways to add an AI client (a `.card` there). | Browser | `components/option.css` |
| Input | `.input` uses `--h-control` and `--r-control`; `.input.on-dark` is a field on a dark layer. `passwordField()` adds the show-password button to a password input. Native `<select>` is not used: a choice among a few options is a menu (`.dropdown`) whose entries are `menuitemradio`, with the current choice checked. | Browser, panel, terminal | `components/input.css` |
| Form fields | `.fields` is a column of labelled inputs. `.check` is a checkbox with its label, and `.error` (`role="alert"`) is the line below the fields that says what went wrong. | Browser, panel, setup | `components/input.css` |
| Switch | `.switch[aria-checked]`; pressed anywhere in a 44 square around it; a round track and thumb. | Browser, panel | `components/switch.css` |
| Dialog | `.dialog` and `.dialog-actions` supply the shared surface, padding, scrim and action row. All answers use the same compact height, including Cancel and destructive actions. Enter activates the focused button. With focus on the dialog itself, Enter leaves the question open. `dialogClose()` in `confirmation.js` puts × at the top corner of every dialog, on the title's line; it does what Cancel does. A dialog that needs an answer (letting a device or an AI client in) has none. A card in the middle of the remote picture (Terminal and Files on a locked computer) uses the dialog's surface. Browser pages create their overlay through `ui/dialogs.js`. Shell and the Host panel bind native `<dialog>` surfaces through `ui/native-confirmation.js`. | Browser, panel, terminal | `components/dialog.css` |
| List | `.list` is a card of rows with a line between them; settings are grouped into lists with headings aligned to the row labels. Restore defaults beside Shortcuts resets only key bindings. A `.list.plain` has no frame (a file list, the servers found). A row is `.list-row`: its `.list-icon`, its `.list-name` over a `.list-sub`, and its `.list-end`; 64 high (`--h-list`) on pages and `.dense` (`--h-control`) in panels, windows and file lists. `listRow()` in `ui/controls.js` builds every page row; a row that opens something is a button ending in the forward icon. A row that is one of several choices has its plain radio or checkbox first (`choice`, `.list-choice`), never in the icon box, and answers a press anywhere on it. | All | `components/list.css` |
| Setting row | `.setting-row` is a label (with its `.sub` line) and its control at the end, built by `settingRow()` in `ui/controls.js` on pages. 64 high, `.dense` 44 in host windows and panels. Inside a `.list` the list draws the lines. | All | `components/setting-row.css` |
| Callout | `.callout` is a tinted box that explains: accent by default, `.warn` (a step still to take, such as a macOS permission), `.danger`; `.outlined` adds the tone's border. An inline confirmation is `.callout.danger.confirm` with its actions. | All | `components/callout.css` |
| Notice | `.notice` is one line of state on a page: a `.dot`, the text and an optional `.btn.compact`. | Browser | `components/notice.css` |
| Transfers | The app bar shows progress across computers. The same panel opens as a sheet in a narrow viewport. A download opens its local copy only when that copy is accessible. Source actions are labelled separately. | Browser | `components/transfers.css` |
| Note card | `noteCard()` creates standing notes and `Progress` draws temporary notes. Clipboard offers sit at the top center of the sending terminal pane or below the remote toolbar. The header holds the source or destination, action and close button. The preview uses up to two full-width lines. Other notices and transfer progress stack at the top right. Buttons use `noteButton()` and `closeButton()` (`ui/progress.js`). | Browser | `components/note-card.css` |
| State card | `emptyState(text, { title, actions, over })` in `ui/controls.js` is what a place shows when it has nothing to show or could not get it: a title, a line and at most two ways on. Where a list would start it is a card; `over` lays it over a tool's place (a computer it cannot show: offline once with when it was last seen, an update it needs, a link that failed with Reconnect). A page that is only its state (the server out of reach) centres it under the app bar. | Browser | `components/empty.css` |
| Menu | One item layout for every menu, `menuItem()` in `menu.js`: its icon in a column the whole menu keeps (items without one get the empty column), its words, what it says on the right, its check last; two lines keep its margins. `dropdown()` shares the menu and its dismissal. There is no menu inside a menu: a few related choices are a group under a small label in place (`heading`), and many open a choice dialog from one item (`chooseOne()`). A right click opens what ⋯ opens. Keyboard-enabled menus mark both the opener and its choices for Tab, including Places, Upload, zoom and folder actions in both Files views. Escape closes the menu and restores focus. If a signal disappears, focus returns to the choice for that computer ID. Both terminal menus copy a link as written and open its parsed address. Clipboard refusal in either terminal menu shows the same message as copying a selection. A terminal link or path menu and a field's suggestions use the same item. | Browser | `components/menu.css` |
| App bar | `appBar()` in `frames/app/app-bar.js`, made once and never rebuilt, above every page and the workspace (`frames/app/frame.js`). At the start the logo and wordmark, one unit that goes home, then the three tools (the switch in landscape, a rounded rectangular menu button with the same artwork in portrait); in the middle the business slot, which shrinks or scrolls and never pushes the rest (workspace tabs and picker); at the end, in every layout alike, the Language and Appearance menus, Settings and the account menu. If a language download fails, the current language and saved choice stay in place and the toast uses that language. The account menu always holds all of them as well as Scan to open and the layout switch, with Appearance and Language as labelled groups. The container uses the available width between system controls. The wordmark gives way and the tools fold into the menu before Settings, Appearance and Language move to the account menu, in that order. File and folder marks fill the thumbnail square along their longer edge. Files keeps its path, search, upload, refresh, list zoom and menu on the same card in the workspace and floating layer. Unavailable actions stay in place and disabled. The percentage has a fixed width. Zoom affects the rows alone. Clearing Search restores the listing and leaves the field ready for another query. Tab reaches Close from the query. Close returns focus to Search. When the selected columns no longer fit, metadata wraps below each name and the row menu stays at the end. Column edges follow the pointer at every zoom. If the connection drops during file selection, Upload explains how to retry. The portrait desktop title menu offers View terminals and View files. | Browser | `frames/app-bar.css` |
| Layer | `workspaceLayer()` in `frames/workspace/layer.js` shows a tool's own view over the tool in use: its bar has the view's icon, name and place, Go to and close. One at a time; moved by its bar, resized at its edges and corners (`layer-geometry.js`), at least 480 × 320, its size kept by kind; the whole screen in portrait. A press outside, Back and, for Files, Esc close it. | Browser | `frames/layer.css` |
| Status | `.status` reads the computer's workspace link. Its state mark is one size in every state: the dot, or while it connects the turning ring of a working terminal's badge (`progressMark()` in `ui/progress.js`). It stands on the words' baseline and rises to the middle of their letters, and is as far from the next mark as every mark of the line is from the following one. The workspace bar's connection status shows Connecting or Reconnecting with a spinner. Computer headings, menu choices and sidebar rows pair the spinner with the connection state. A connected computer shows Connected until a reading arrives. A new reading updates the signal in place and preserves its hit area. In an open computer filter, the choice and its signal are separate tab stops. The state column reserves space for the longest short label so sibling targets stay still. When a focused signal goes away, focus returns to its choice. Tabs and pane titles describe stale readings and kept connections in the same words as the signal. A long name yields space to the state and Retry. Tap a short refusal to read its explanation. In the portrait terminal tree the computer heading names the lock. Expand it to see the password form. Desktop capability belongs in the preview. When an update is required, the state says so once and the preview says No picture. Cards and detail pages use the same words. A failed connection says why it cannot connect where known, with Retry as a separate action. The installed host version sits at the right edge of the computer's status line. The latency indicator fills four green bars below 100 ms and one fewer for every 80 ms more: three below 180 ms and two below 260 ms in the warning colour, one in the danger colour from 260 ms. Stale latency uses quiet bars without a number. | Browser | `components/status.css` |
| Usage gauge | `.gauge` puts the label and percentage above a thin bar. It uses accent below 80%, warning from 80%, and danger from 95%. | Browser | `components/gauge.css` |
| Tag | `.tag` (`.accent`, `.ok`, or plain). | Browser, panel, control strip | `components/tag.css` |
| Spinner | `.spinner` is the spinner; it replaces a busy control’s visible label while the label keeps its space and accessible name. The ways of waiting are in Waiting. | Browser, panel, setup | `components/spinner.css` |
| Window title and buttons | `.window-title`, `.window-buttons` and `window-buttons.js` use the panel’s title text and 32 px icon buttons with 12 px, single-stroke glyphs. Each bar supplies the window margin. The terminal settings header uses the same close button. | Panel, setup, terminal | the host's copy |
| Language picker | `hostLanguage()` supplies the globe and current language label. Each language is written in its own name. | Panel, setup | the host's copy |
| Section headings | `.sec` styles the panel section headings. | Panel | the host's copy |
| Note and warning text | `.note` is small secondary text. Host modifiers apply the status colours and emphasis. | Panel, setup, terminal | `components/empty.css` |
| Stepper | `.stepper` and `stepper.js` pair decrement and increment buttons with a numeric output and explicit limits. | Browser terminal, terminal | `components/stepper.css` |
| Terminal search | `.terminal-search` styles the input and compact actions above a terminal pane. The search state lives in `js/ui/terminal/terminal-search.js`. | Browser terminal, terminal | `tools/terminal/search.css` |
| Tab and pane | A tab has `aria-selected` and shares its display with the overflow menu. Pane headers use `.btn.on-dark.icon.inline` actions and an accent outline marks the focused pane. | Terminal | `tools/terminal/tabs.css`, `tools/terminal/panes.css` |
| Scrollbar | Touch retains native overlays. Pointer-driven browser scroll areas use narrow rounded thumbs, transparent tracks and no arrow buttons. Menus and dialogs inset their tracks at the corners. Native host windows keep their own thin scrollbars. | Browser, panel, setup, terminal | `base.css`, `components/menu.css` |
| Code and text tips | `.tip-text` keeps a label on one line with an ellipsis. `.text-tip` is the shared tip with a clipped line's full text. `.tip-surface` styles supplemental text. `.code` supplies a mono typeface. | All | `components/tip.css` |
| Icons | `ICONS` in `ui/controls.js` holds every glyph, each drawn once (Settings is a gear; Rename, Details and Remove have their own; a terminal's state glyphs too); nothing else draws one. Terminal app artwork lives in `ui/terminal/shell/terminal-icons/`. | All | — |
| Keyboard focus | `app-feel.js` marks the page (`html[data-keys]`) when Tab, an arrow, Home or End is pressed, and clears the mark on any pointer press. A field always shows where typing goes (accent border, soft ring). Under the mark, rows and menu items take the hover fill, and buttons, switches, options and cards a 3 px accent ring. In the browser, Tab moves between fields only (`focus.js`), as on a Mac. | All | `base.css`, `components/button.css` |
| Hover and press | Hover (`--hover`, `--dark-hover`) is drawn while a mouse, trackpad or pen is in use: `app-feel.js` marks the page (`html[data-touch]`) while a finger is, and every `:hover` rule sits under `:where(:root:not([data-touch]))`, never under a hover media query (a laptop with a touch screen reports no hover to those). Pressed controls take `--press` / `--dark-press`, by finger too. | All | `base.css` |
| Setup steps | The mark, enrollment information (a callout) and progress steps use the common status tokens. | Setup | the host's copy |
| Control strip | The control strip uses mini buttons: the warning, the folder, and the primary Disconnect, alongside the shared tag. | Control strip | the host's copy |
| Toast | `toast(text, { id })` in `ui/toast.js` is the one way to say something in passing: a line 108/844 of the viewport height from the top, below the safe area, app bar and desktop toolbar. A passing line goes after a while or when the next replaces it; a lasting one, named by `id` (the server being reached again), stays until it is taken away. | Browser | `components/toast.css` |
| Window edges | `windowEdges()` in `ui/window-edges.js` gives floating windows invisible resize zones along four sides and at four corners. Only the cursor changes on hover and drag. | Browser | `components/window-edges.css` |
| Seam | A divider between adjacent parts (`dragDivider()` in `ui/split-divider.js`) separates terminal panes, sidebar and content, or table columns. A thin line of the spectrum along its middle under the pointer and while held. | Browser | `components/seam.css` |
| Title area | `titleArea()` in `ui/page-bar.js` under the app bar on every page and the tools' lists: the way back and the title at the start, the page's actions (search, filter) at the end; two steps smaller in portrait. No subtitles. | Browser | `components/title-area.css` |
| Floating bar | `FloatingBar` in `ui/floating-bar.js` slides the full-screen desktop's toolbar away after a while and brings it back by a tab under the screen's edge; only there. | Browser | `tools/desktop.css` |
On the computer list, the name, tags and menu share the first row of the card body. The
status line and the three-column CPU, memory and system disk gauges use the full card width.
On a computer's page, the status line splits the title gap evenly above and below it.
A heading-free vitals card
between the computer actions and AI control uses the AI activity frame, with wider gauges and
hardware or capacity details. All gauges share a row when they fit. On a narrower card, each
gauge gets its own row. Up to 480 px of content width, the hardware or capacity shares
a line with its label and percentage above a thin track. Latency and gauges appear as measurements arrive and disappear when the
computer goes offline. The AI activity record belongs to the computer. Changing language or
replacing the preview keeps the disclosure open and its loaded calls available when the computer
returns. A new page of calls leaves the call being pressed or read in place.

## Page structure

On Home the name and picture open the computer page. The alert on the picture opens its waiting terminal. Only the computer menu follows the name.

The sidebar, terminal list, desktop wall, drives and AI permissions share a computer row. The state sits at the trailing edge. Hover over the signal for the route and round trip. Press a live signal for connection details or a stale signal for its last reading.

The portrait terminal tree leaves 12px between computers and 4px after an expanded list before the next group. Collapsed groups sit together. On touch screens, computer and group headings are 44px high and terminal rows start at 56px. Each row pairs its title and number with its state, folder or shell, and time since output. The menu shows the full path.

The tab frame follows the sidebar during a fold or unfold. Its cards keep their size and their place on screen until the motion finishes, then resize once.

Point menus and anchored menus use the same visual viewport bounds on open, resize and scroll. Live choices keep their keyed buttons during a press. Every dropdown opens in the top layer so a sticky title or scroll container cannot clip it. Open menus follow changes in their own width as well as the size of the button. A late font load keeps the menu beside its button.
Floating menus and right-click menus use viewport coordinates even inside a zoomed table. Tips appear above the menu.
The Folder actions menu scrolls within the space beside its button, in both the Files card and the floating layer.
Places reserves the width of its longest label so changing language leaves the path in place.
Escape closes the front panel first and restores focus to its signal. A second Escape closes the filter.
A terminal that finishes opening leaves keyboard focus in an open menu, including the app bar's menus.
Keyboard focus returns to the menu button, or to Back if a portrait leaf takes the bar's place.

Every page and the workspace hang from one frame (`frames/app/frame.js`): the app bar above (Components), made once,
then the page. A page draws its title area (`pageHead()` in `pages/common.js`, built on `titleArea()`) and its content in
order on the page ground; the three tools draw their lists under the same title area in portrait. The home page keeps its computer count in the sticky title area. The title shrinks inside a fixed line as content scrolls. Its text and end controls share a centre line. The frame tracks window scroll on the web and page scroll under an installed caption. Inventory redraws preserve the offset and focused row ID. Navigation resets the active scroller. Content sits directly on the page, with cards for individual items or related
controls. List and settings pages (**My devices**, **Account**, **Members**, **Relays**, **Settings**) use the page's full
content width, and their rows are `.list` cards. A list with nothing in it shows its state card where it would start.

The browser fixture at `/components.html?gallery=page` shows the shared controls, menus, dialogs, cards, signals and feedback. Use `gallery=caption` for the installed window. Its layout follows the viewport on load.

List spacing follows the nesting. A heading sits 8 px from its contents (`--list-heading`), groups stand
12 px apart (`--list-group`) and sections 24 px apart (`--list-section`). Compact sidebars use the first two steps.
A row with built-in vertical padding counts that space toward the gap.

The frame sets portrait or landscape (`html[data-layout]`, `frames/app/layout.js`) before drawing the bar. The account
menu holds the layout switch, the saved layouts of landscape and Scan to open. Both layouts show Language, Appearance and Settings at the end of the
bar when space permits. Portrait uses the tools menu from the first page. Within a layout,
components adapt to their own width (container queries). The on-screen keyboard keeps its own sizes (Exceptions). Host
windows have fixed sizes.

Language in the bar and Language in Settings update the same mounted workspace. The current folder, open terminals,
selections and text in progress stay in place. A running search changes language along with its controls.
Settings keeps the same scrolling page when its language changes. Closing a search clears its query and restores
the folder listing and count. Each Files view keeps its own Back stack. A successful visit commits the listing
and history together. Back replays a folder or query with its ordering, hidden setting, loaded extent and scroll.
Only entries with matching directory path and stamp, name and entry stamp regain selection. A failed visit
keeps the previous view available for retry. Transfers stays above the Files card or layer and uses an opaque button in both themes.
Workspace progress sits above the bottom edge or keyboard so the title and toolbar remain reachable.

AI activity tracks one request per computer while expanded. The server returns the browser’s request identifier
with each page. A changed filter discards the previous result. After a full poll interval without an answer the
next poll retries the pending page and shows Retry. Folding clears pending requests. Late replies cannot replace
newer results, and calls already loaded remain available.

**Scan to open** shows a QR code and copyable address for the site's root. When the local hub provides a guide address,
the dialog uses it and mentions the one-time certificate install. Forms are at most 360 wide and pages at most 1280.

The title area holds the way back and the title at the start and the page's actions at the end (search, filter); in
portrait its type and icons are two steps smaller. There are no subtitles. The way back uses browser history when the
previous entry is a Deskway page, and replaces the current entry with its fallback page otherwise. A line below the title,
such as a status, starts where the title starts and wraps without shifting anything on the row. A refresh never moves
anything on the screen: rows and cards keep their place (Rows and cards).

Settings is a page like the others: its groups follow one another. Opened from the workspace it leaves the workspace and
its way back returns there. Source and licences open as a plain address in a window of their own.

A failed action explains the problem under the field in a form, or in a toast when the action has no other feedback. Desktop controls explain failures and briefly identify touch and picture modes. Visible state changes need no toast.
If another window stops answering **Go to it** and the browser blocks a replacement, the desktop returns here with a single explanation.
The same refusal from a computer preview leaves the page in place and shows a toast.
Repeated reports leave an unchanged state card and its buttons in place.

Feedback has three channels: a toast in the page in sight (Toast), an in-place status while loading or a card for
empty and failed states, and dialogs for what needs an answer. Each thing is said once on a screen.

### Waiting

The controller waits in five ways, each with one look made in `ui/waiting.js`. Pages and tools never draw a wait of
their own; `tests/unit/frontend-structure.test.mjs` guards this.

| Kind | What waits | Look |
| --- | --- | --- |
| 1. Starting and updating | The app itself downloading: the first visit, a new version, a protocol update | The start screen: the mark, a line and a progress bar by bytes. Failure shows the reason and **Retry** on the same screen. Only this kind fills the screen. |
| 2. A place's content not there yet | A page's data, entering the workspace, the drives' and a folder's listing, a desktop's picture, the AI record, the terminal list | The app bar and the title area show at once. Three dots pulse in the available content area directly on its background after 300 ms. Reduced motion keeps them still. Show content as soon as it is ready. Empty and failed keep their cards, failed with **Retry**. The loader checks the current server build on Retry and when a versioned request returns 404. It completes and activates the replacement before reloading. Startup errors have their own message. |
| 3. An item's value not there yet | A computer card's preview and readings, a screen's thumbnail, a computer's drives while it connects | The item takes its final size at once. A picture's place says it is coming; a value shows "—". The value replaces it in place, moving nothing else. |
| 4. An action pressed and running | Signing in, saving, renaming, approving, unlocking, checking the relays | The pressed control turns busy (spinner, not pressable again) until it ends. The AI prompt reports a failed sign-in request beside Copy. Only the server’s deadline starts the countdown. A failure outside a form is a toast; a form says it under its fields, where the answer is changed. |
| 5. Something in use, lost and coming back | The server's connection, a computer's link | The content stays, dimmed where it would mislead. The state mark pulses. The app mark indicates a server interruption. Each computer shows its own recovery in its existing connection indicator. Not coming back falls to kind 2's failed card. |

The terminal's opening card, shared with the Host, is the terminal's own kind 2 card: its replay progress and its
**Retry** stay in the terminal.

### Places

In landscape the three buttons switch the resource tree and select the last open terminal,
the screen wall or the drive list. Choosing a tab leaves the tree in place.
The tree and its switch share one width. As the tree narrows, the wordmark gives way first.
Folding the tree stacks the same three controls beneath the mark.

Each tab owns one split tree. A leaf identifies a terminal by host, epoch and wire id or a view
by its stable instance id. Only the descriptors reachable from saved trees are stored, scoped to
the account. Opening a listed resource selects its existing pane. Dragging to an edge adds a split.
The host has a single active desktop, so selecting another display switches that session.
Folder panes keep their own listings and share the host's manager, content and transfer channels.

A disconnected computer retains its terminals until the next authoritative list. An expired
standalone terminal disappears. In a split the person can fill its slot with a running terminal
or start a new one. Restoration never starts a shell. Portrait uses its own single-view
navigation and floating layer, leaving the saved landscape layout intact.

My devices holds client setup and, on each device's row, its AI control: one choice among Off, View, Basic and Full,
on a phone's width beside its state, under the name.
The rest of the row opens the device's page, which has the same choice, browser access and the activity record.
A computer the server refuses as too old says that it needs an update, never that it is offline.

### Devices besides computers

`models/device-kind.js` decides once what a device is, and every place that shows a device asks it.
Phones, tablets, emulators and simulators use the computers' rows, cards, menus and pages. What differs:

- **My devices** lists them under **Phones and tablets**, each row naming its state and the computer it is
  reached through. A device its computer only found has **Turn on** in place of its page. It stands in no
  other list until it is turned on.
- The picture keeps the shape of the device's screen, an upright phone included. The icon is its form's.
- The device's page has, under AI, one row for its own setting: **Same device as** for a phone or tablet, **Turn on new
  devices** for a computer that found some. Both open a menu of choices.
- The desktop's toolbar has the phone's Back, Home and Recents keys; an iPhone's or iPad's has Home. Touch goes straight to the device by
  default, and the mouse panel is not offered.

A device's own tools (**Apps**, **Elements**, **Log**, **Notifications**) are declared once in
`models/device-tools.js` and drawn by one view, `tools/device/view.js`, which waits, fails and says why there is
nothing to show the same way for all of them. The view stands in three places: a pane in landscape, a page over
the tool in use in portrait, and the panel beside a phone's screen (`tools/device/panel.js`). The panel is 340px
wide at the end side where the desktop is at least 640px wide and wider than high, and takes the lower 45% otherwise.
Whether it is open and its tab are remembered for each kind of device. These tools are no place of the
workspace: the three buttons and Back do not know them.

`tools/desktop/marks.js` draws over the picture what is pointed out there: an AI client's presses and drags, the
element it acts on, and the element chosen in **Elements**. The marks take no input and fade a second after the action. With reduced
motion the finger does not travel.

### Back

Back returns where the person came from. A tool keeps the place it was entered at, from a page or from another tool;
Back from there returns to what opened it, and from deeper it steps back to there first. Opening something of another
tool is a visit whatever opened it (a terminal's or a desktop's menu, a list row, a card, a folder, a layer's Go to, a
notification): Back shows the terminal, folder, list or pane again as it was, visit by visit. A tool chosen by hand or
the layout switched is no step and ends the visits. A page opened from the workspace returns to what the workspace
showed there, even after it opened the workspace elsewhere. When no step is left, every way back leaves the workspace.

### Transitions

Every switch of view comes in the same way, from `frames/transition.js`: a page for another, the workspace entered,
another tool, a portrait list for its leaf (a terminal, a desktop, the overview) and back, and a layer opened. The view
coming in fades and rises by `--s1` over `--motion-switch` (200 ms); with reduced motion it is simply there. Only the
frames call it. Landscape switches move the recessed areas around the active icon, with a stationary fade on
the sidebar in either orientation of the switch. Data arriving in an existing view keeps the frame still.

The client suppresses tap highlights. Text selection, dragging and the browser's callout menu
are available only in editable fields and `.copyable-code`.

The host panel puts the computer's name, language menu and window buttons on the top row.
The status line beneath them shows connection status and measured browser-to-computer latency, with the installed
version aligned to the content's right edge. On macOS the native traffic lights take the
window buttons' place. The footer shows the account and server host,
with the full text on hover, alongside **Sign out**. At the
bottom of the home view, **Advanced** offers to run the local service when available and off.
An active or failed service shows its status and actions at the top of the content.

The host panel puts **Terminal** last among its activity rows. Deskway Shell uses the panel’s inset window buttons on Windows and native traffic lights on
macOS. The Windows title bar supports dragging and double-clicking to maximize or restore. Its
maximize button uses a native hit region so Windows 11 can open Snap Layouts. Tab width follows its content
and stays steady when selected. Idle tabs have a short divider, including next to the add button. Hovering the
adjacent tab hides the divider. The selected tab joins the viewport through curved lower corners. A hovered tab
at the aligned left edge also meets the viewport. Each tab has a close action and contains one shell or a
split layout. The tab strip and its overflow menu share the title and stacked program icons, with a
status badge on the front icon. Terminal tabs describe the focused computer and its state to assistive technology. Pane tags show the same description on hover. Pane actions share the label’s centre line and the close button has equal top and end insets. Each terminal card uses one dark surface for its title and canvas,
with a recessed edge. A glow at the top and bottom identifies the focused card. Terminal numbers in use
elsewhere use the warning color.

Pressing a tab selects it. A mouse or pen drag moves the selected tab horizontally along the strip,
retaining its joined corners. Neighbours make room as the tab crosses their midpoints, and the tab
settles into place before the order is saved. Both slides take about 200 ms with ease-out timing.
Holding near a scroll edge speeds up the scroll as the pointer approaches it. Dragging suppresses
tab hover faces, previews and tips. With reduced motion, the tabs change places immediately.

A group organizes shells independently of the tabs that display them. The sidebar can show custom groups
followed by folder groups in name order, or gather terminals by activity. The collapsed sidebar
uses application icons with status badges and a
short, centered divider between groups in either mode. Group and activity headings share the same typography
and keep their text position when folded. The expanded sidebar leaves 8 px between groups and 12 px between computers.
Groups start open, and each view remembers which groups you fold, even while a group is empty.
An expanded group shows its count and new-terminal action on hover or keyboard focus. A folded header keeps
them visible. Sidebar items draw their card on hover or selection. Every item in a tab preview draws the same
card and uses the sidebar hover color. When the sidebar is expanded in group view, a New group text button
follows the last group. Compact mode shows the pane heading on a single line, with the row menu at the end.
A desktop opened from a computer page returns there on Back, even after the computer list refreshes.


The footer and Shell settings share the saved grouping, row density, and collapsed sidebar preferences.
Double-clicking a pane heading switches the saved title display between the program title and working directory.
Edge shading indicates
more content in the scroll direction on the tab strip and in either sidebar state.
The Host panel and Shell share one appearance setting, which defaults to **Follow system**. The panel
control next to the language button cycles through system, light, and dark. Open Shell windows and
their settings update immediately. Both palettes use the same dark terminal canvas. The text and cursor sit
inside a horizontal gutter. ANSI cell backgrounds at the edge of the grid extend through that gutter.
The dragged terminal's summary card follows the pointer and uses the same floating shadow as the collapsed
sidebar's terminal tooltip. A subtle texture marks the original pane, where releasing the terminal keeps it in place. Pane drops use left and right columns and
the thirds of the centre column, and the overlay labels the split or swap. A pane taken by another
device offers **Take over** in that pane. Settings lets the user choose a monospace font, adjust text
size, and record keyboard shortcuts for windows, panes, terminal navigation, appearance and editing.
It saves only shortcuts that differ from the platform defaults. Terminal text defaults
to 12 px in Deskway Shell and the browser client. Each uses its saved size when available.
Closing a Shell window leaves its terminals running. Reopening it restores its layout and uses the
saved window placement when the original display can still fit it.
The Shell window shows a centred loading spinner before its first terminal list or availability
status. It restores history in the visible panes first, then restores hidden panes one at a
time. A newly selected tab starts loading at once. The host and controller use the same
centred card for opening phases and history progress. It fades in after a short delay, so quick
openings finish before the card appears. Reduced motion keeps the delay and skips the fade.
In a host pane the emulator stays transparent and focusable while replay is being written.
On failure the host pane offers Retry and Close.

The **Terminal** button on the computers page shows its icon and label in landscape and its icon
in portrait. In landscape the Terminal title is static. The Desktop and Files titles open their overviews.
Hover or keyboard focus lights the four tiles and reveals the overview name beside the title. Drag either title to split it
beside another pane. The funnel at the far right opens the same checkbox menu as the portrait title.
Choosing one computer starts a subset. Further presses add or remove computers without closing the menu.
Choosing All or clearing the final choice restores the full list. The title shows the chosen computer or the
selected count and total. Terminal, Desktop and Files share this choice in landscape. An overview can pin
its own set of computers. Filtering leaves individual terminals, screens and folders in place.
Tabs derive names from their panes in tree order. Double-click or use the tab menu to rename a tab.
A custom name survives layout changes until automatic naming is restored from the menu.
Pressing the computer row selects it. In Terminal and Files the same press folds or unfolds its children
when present. Desktop opens the selected computer and keeps its display choices visible. In portrait the
whole computer heading folds its section. The signal, action buttons and menu take their own presses.
The new terminal button starts a terminal there. For a locked computer the new tab asks for the password first; for one
that cannot be reached the button is disabled. In a pane heading,
the computer appears before the shell. The group disappears below 480 px and the shell below 380 px.
When more than one computer can take an unscoped action, the native dialog lists ready computers as
dense rows. It marks and focuses the suggested computer, scrolls long lists within the dialog,
and keeps Cancel visible below the rows. Arrow keys move between rows and Enter chooses the focused row.

Find terminal focuses the sidebar's search in landscape, opening a folded sidebar, and the home search in portrait. Next waiting
follows the sidebar order across computers and wraps at the end.

With the window controls overlay on (an installed app window), the app bar is drawn in the title bar
(`html[data-window="caption"]`) on `--frame`, above one rounded content view; page titles never go there. The browser
supplies the insets for system controls on either side. Buttons and menus remain interactive and the rest of the bar
drags the window. Outside macOS the bar draws the same 2 px line with a short glow below the system buttons; it pauses
while the window is unfocused and becomes static with reduced motion.

One toolbar stands above the desktop picture, centred, in both layouts, in the layer and in a computer’s own
window. While it stays, the picture starts below it and nothing of the remote screen lies under it. Touch, Mouse,
Keyboard, Clipboard, the live signal, picture mode, Sound, Full screen and Disconnect share the row with the display
tabs and, last, the AI button: always there, dim while no AI client is at work, lit while one is, its tip naming them
and its menu pausing or ending each. The row scrolls sideways when space runs out. Only in full screen does the picture take the whole height, with
the toolbar over it: there it slides away and comes back at the same spot by a tab (Floating bar). A refused
full-screen request restores the toolbar and its control. Browsers without that API use the whole page. Pointer lock
is in the Mouse panel and confirms once with the Escape instruction. The desktop starts on all computers, and the
sidebar starts open in every tool.

Every signal uses the same press action (`pressSignal()` in `ui/computer-status.js`) on cards, status lines,
sidebars, lists, compact bars and pickers. Pressed while the computer has a WebRTC connection it opens the one live connection panel beside it
(`frames/app/connection-panel.js`), under the bar it stands in; otherwise it says the round trip last known in a tip.
Landscape lists the computers beside the view, each with its signal, so the app bar shows none; under the pointer a
computer's row reserves space for actions beside the signal and kept mark. Where no list shows the signal
(portrait's layer bar, the terminal's or its overview's, or the tool's) one connection button in that bar does the
same, or retries a failed link. Stale signals stay pressable and explain the age of the reading.
Tab stays in Connection details while it is open. Arrow keys select a connection method and Escape returns to the signal.
Closing a menu dismisses its tips. If the link ends, goes stale or loses its signal, the panel closes
and keyboard focus returns to the computer choice or the filter button.
Retry on a list heading uses the page's button colours. Pages about all computers have no connection button. Every signal of the
controller is 7 px high, with its round trip one size below the words beside it.

Ordinary tabs and app windows without the overlay use capsule tabs. A tab shows the focused
terminal's title and folder. Its close button shows on the current tab and on hover. All four
sides of the pane area use the same padding and make room for the focus glow. A disconnected
pane dims its last screen and shows **Retry now**.

A web link in a terminal on this device opens in this browser. Its menu offers opening here and copying the link.
The computer mark can arrive while a menu is open. A pending choice then opens locally, and an outstanding
reply cannot bring up the desktop.
For other computers, a link meant for the terminal's computer opens there and shows its desktop after confirmation
from the computer. A modified press, right click or held touch offers both destinations when available.

The files beside the terminals are one more card among the panes, with the same surface, corners, gap and
heading in both themes: `data-surface="dark"` gives a part of a page the dark palette whatever the theme.
Its left gap resizes it as the gap between two panes does, and its width is remembered.

The file view is one component: a page in the remote session, a card beside terminals, a full page in portrait. It
arranges itself by its own width (`data-narrow` below 560 px puts the path above the actions and a file's details
under its name) and takes larger rows and targets where the main pointer is a finger. Its colours come from the surface it stands on.

Everything in the app bar (logo, tools, tabs, **+**) shares the tabs' middle line in every window. In an installed window
the end's buttons share the system buttons' middle line instead, whatever height the system gives its strip. The sidebar's buttons end on the line where the terminal cards end.
Every ⋯ menu has one drawing, centred on its row, whose size follows the text beside it: 12 px in a pane heading, 14 px in
the dense lists of terminals and files, 18 px beside page text and wherever touch is used.
The tags for a pane's computer and shell are the smallest text of the interface (`--fs-tag`), the same in the
heading and the sidebar. The selected tab stands out by a lit top edge and its own shadow
(`--shadow-tab`, `--shadow-tab-capsule`).

In landscape, tap the terminal text to type with the system keyboard. The shared keyboard keeps the terminal
shortcuts and offers the full keypad. A swipe scrolls, a hold selects text, and a link takes its own tap.
Tabs and dividers have larger touch targets.

A leaf in portrait (a single terminal, a computer's desktop) takes the whole screen with its own bar
(`ui/page-bar.js`, `.page-bar`): the way back or × at the start, 8 px before its title, and its controls at the end.
Icons in it and in lists are `.btn.icon.plain`: they answer with their colour, the whole size is the target and no block
is drawn behind them.

Sizes follow the pointer in use, never the kind of device or its screen. Where the main pointer is a finger, portrait uses
44 px controls and a 56 px bar. With a mouse or trackpad it uses the compact ones: 32 px controls, a 40 px bar, smaller titles
and a lower keyboard bar.

In portrait, each tool's list stands under the title area: the terminals (computer headings and their foldable groups
above two-line terminal rows), the desktops and the drives. A list is the landscape sidebar: its filter narrows it in
place (the checked computers, and for the terminals their state too) and opens nothing; pressing an item is pressing it in the
sidebar. Coming to a tool from another shows its list, narrowed to the computer that tool showed. The terminal fills the
page below its title bar, which stays. The title opens a two-column overview on the terminal's computer, with a page for
all its groups when it has more than one and a page per group, turned by a swipe; the dots below only say which page is
shown. Each tile previews an open terminal's buffer. The title bar's switcher sits beside the terminal actions. Its
outlined capsule stacks up to four round program icons, the front one lit. The current terminal sits first and carries
the status badge. The menu lists terminals on this computer by recent selection, with the rest in home list order. It
shows each display number and keeps New terminal at the bottom while the list scrolls.
Files covers the page and Settings scrolls in one column. All controls respect the safe areas and
the space left by the system keyboard.

Appearance and Language are groups in the account menu (signed out, behind the globe). Each language is written in its
own name. **Follow system** is the default appearance. **Light** and **Dark** override it for this browser and update its
open windows. Sign-in, setup and the session use the same choice. Both clients set `data-theme` on the root and use the
palette in `styles/tokens.css`. Dark controller pages use `--shell-black` for their page ground so cards stand out. The
browser chrome's theme color follows that ground. Controls on the terminal and remote picture use fixed colors such as
`--accent-on-dark` and `--ink-on-light` for the on-screen keyboard's active and locked keys.

The collapsed keyboard bar stays within the stage horizontally so the sidebar footer remains reachable.
The shared on-screen keyboard provides **Compose** and **Images** in its bar, the same for the terminals and the desktop,
and stays at the bottom: its bar is no handle. The shell picker
uses upward placement in portrait. The shared dropdown clamps it to the visible area.

The status line owns **Update required** and **Offline**, including time since last seen where available.
For an update the picture says **No picture**. For an offline computer the detail preview explains when the screen will appear.

Page and compact icon buttons use `iconButton()` in `dom.js`. The workspace's sidebar rows and
the host sidebar use the compact form for add, menu and close actions.

## Words

Every element that holds text must accept text of any length, and every view is checked in Simplified
Chinese, Traditional Chinese and English. Rows and cards keep one size (Rows and cards, below); dialogs,
notes and explanations wrap.

### Rows and cards

- A card or a row of a list has one size and every line in it one place, whatever the state and
  however long or missing its text. Long text ends in …; a line never comes and goes with the state.
  Only the content area of a page may grow. `tests/browser/controller-pages.test.mjs` measures the computer
  cards and the device, member and relay rows.
- Pages and toolbars follow the same rule: a state changes what stands in a place, never the place. What a state
  takes away is dimmed or keeps its room, and a picker is as wide as its widest choice (`choiceLabel()`).
  `tests/browser/layout-stability.test.mjs` switches the states of every device page in every language, on phones
  and in landscape, and compares each part's size and position.
- Icons come before words: a control that can be an icon is one, with its name in the shared tip. A state
  is said in words once on a screen; elsewhere it is a dot, a badge or an icon. A program waiting to be
  handled has the existing name (**To handle**) and badge; no words like "waiting for you".
- Pointing at a computer reveals its actions between the name and the state. The name yields space while the signal stays in place. On a touch screen ⋯ stays.

### Pointers

The hand on everything a press acts on: buttons, tabs, menu items, rows, cards, links, switches,
checkboxes and the whole label row around them. The arrow on the rest and on anything disabled. The text
cursor in fields, terminal output and text to select. Resize arrows on dividers, column edges and window
edges; move on what can be carried; not-allowed over a forbidden drop; the remote shape only on a live
desktop. The client's rules stand in one place in `styles/base.css`; the Host's windows keep their own. `controller-pages.test.mjs` scans the pages and tools for faults.

A title in a bar or a section heading stays on one line. A name too long
to fit ends in …, while a count after it (· 12) is always shown in full. Titles should be written
short enough not to need truncation.

Labels stay on one line: a setting's label, a field's label, a shortcut's name, a title, a tab and a
pane name. A label too long to fit ends in an ellipsis (`.tip-text` or another one-line rule).
Explanations under a label, notes, warnings and dialog text wrap instead. `installClipTips` in
[`ui/tip.js`](../web/static/js/ui/tip.js) shows a clipped line's full text in one shared tip while the mouse rests on it or the
keyboard focuses it. A click or tap pins the tip on static text. Inside a control the click keeps
its own action. Escape closes the tip. Host windows apply this to every clipped line. The browser
applies it only to `.tip-text` lines, such as the gauge sub-lines on a computer's detail page. Text
with a native title, or inside a surface marked `data-own-tip` that shows its own card (tabs,
sidebar terminals), is left alone.

Each thing has one name across both apps, as listed in the glossary in `docs/i18n.md`.

## One implementation per component

Each component above has one home stylesheet, and only there does it draw itself: its fill,
border, corners, shadow and colour. Elsewhere a rule may place it, size it through its variables
and set its text, never draw it again. Any other box a stylesheet draws (a fill with rounded
corners) belongs to a page or session piece that exists once, and is listed by name.
`tests/unit/design.test.mjs` holds the homes, the listed boxes and the exceptions, so a new
look-alike fails the test until it is either the component it resembles or a listed piece.

## Exceptions

Exceptions are allowed only where `tests/unit/design.test.mjs` lists them, each with its reason:
the on-screen keyboard's key sizes (which follow a real keyboard's proportions), the remote
pointer, the drawn icon of the clipboard ball, dialogs and menus over a terminal pane (an outlined
shadow on the dark pane), and the mirrored hover of the Windows maximize button (Snap Layouts take
the pointer from the page).

### Files navigation

Files uses the same scrolling list and computer headings as the desktop wall. Selecting a
computer filters this list. Drives and places fill tracks from the leading edge, wrapping
with the available room and text size. Each computer shows its own recent folders below,
excluding places already shown. A card opens the same location as its sidebar row and
shares its context actions. Compare drives in the first heading switches the whole list
to aligned rows without a header. Only folder listings offer sortable, resizable columns.
On narrow surfaces the comparison rows pan horizontally while
the computer controls stay in reach. An unavailable drive row has a
quiet icon, an empty gauge and no actions.

A computer link owns one Files view. The workspace, the floating layer and portrait reuse that view.
Moving it keeps the current listing, query, selection, editor and transfers. Back restores the folder,
loaded entries, scroll offset and selection. An explicit Refresh fetches the current folder again.

The available space inside the view controls the layout. At 1240 logical pixels and 460 pixels of
height a docked view can show Details alongside the list. It remembers that choice. A card or smaller
view opens Details over the list on request. Closing that overlay leaves the card open. Details uses
the listing until the user asks for a preview. At smaller widths the table first hides secondary columns,
then puts metadata under the name. Short windows keep a single line. Temporary changes never overwrite
the column choices or widths. List zoom participates in fitting the columns.

A mouse click selects a row. Double click, Enter on the name or a tap opens it. Control or Command toggles
a row, Shift extends a range, Control or Command with A selects the loaded list and Escape clears it.
F2 renames, Delete asks for confirmation, Alt+Up goes to the parent and F5 refreshes. Control or Command
with C, X and V copies or moves stamped references within one connection. Copy path writes the absolute
path to the system clipboard. Send to another computer handles transfers between computers.

### Context menus

Right click, touch hold and Shift+F10 use the same actions as the corresponding menu button where present.
A selected row represents its selection. Right clicking another row selects it alone. The empty area
offers folder actions and the header offers columns. Arrow keys, Home and End navigate a menu.
Escape dismisses the topmost menu first.

Controller tab commands close only visible attachments. They leave the programs running on the computer.
Terminal links, paths and mouse-reporting programs keep their own handling. Shift permits the terminal
menu when a program reports mouse events. Desktop actions belong to the screen chooser and sidebar.
The live desktop forwards the right button to the computer.
