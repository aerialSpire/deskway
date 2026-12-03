# Design standard

Every Deskway surface uses the same visual language: the browser client (`web/static`) and the
host's panel, setup window, terminal window and in-session bar (`host/src/ui`). The shared components and their
style tokens live in `web/static/design.css`. The host embeds that file at build time.
`tests/unit/design.test.mjs` checks that page and component styles use those tokens.

## Tokens (`design.css`, `:root`)

Component and page styles use only the semantic names below. No colour, size, radius, spacing
or shadow is written as a literal anywhere else.

| Group | Tokens |
|---|---|
| Colour, page | `--ground` page, `--surface` cards and dialogs, `--frame` behind pictures, `--screen` an empty picture |
| Colour, text | `--ink` text, `--quiet` secondary text, `--faint` disabled and offline |
| Colour, lines | `--line` dividers, `--line-strong` control borders, `--hover` hover and pressed fill, `--scrim` behind dialogs |
| Colour, meaning | `--accent` (+ `--accent-soft` fill, `--accent-line` border), `--ok` (+ `--ok-soft`), `--warn` (+ `--warn-soft`), `--danger` (+ `--danger-soft`, `--danger-line`), `--on-accent` text on filled colours, `--switch-off` |
| Colour, over the remote picture | `--dark` panels, `--dark-solid` the keyboard, `--dark-ink`, `--dark-quiet`, `--dark-key`, `--dark-key-quiet`, `--dark-key-down`, `--dark-hover` |
| Type | `--fs-caption` 12, `--fs-small` 13, `--fs-body` 14, `--fs-subtitle` 16, `--fs-title` 20, `--fs-display` 28. `--lh-body` 1.6, `--lh-tight` 1.4, `--lh-title` 1.25. Weights 300 (light titles and display type), `--w-text` 350 (body and secondary text), and 400 (emphasis and standard buttons). |
| Spacing | `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 20, `--s6` 24, `--s8` 32, `--s12` 48 |
| Radius | `--r-inline-icon` 3 (inline icon buttons), `--r-control` 4 (buttons, inputs, switches, tags), `--r-box` 6 (cards, dialogs, menus, notices, panels); circles use `50%` |
| Height | `--h-inline-icon` 18 (inline icon buttons), `--h-control` 44 (actions and inputs, touch-sized), `--h-compact` 32 (in-row actions, selects, the toolbar with a mouse), `--h-session-note` 28 (the session's note cards) |
| Width | `--w-session-note` 300 (the session's note cards, in every language and state) |
| Shadow | `--shadow-card`, `--shadow-card-hover`, `--shadow-pop` (menus, dialogs, the toolbar), `--shadow-float` (anything over the remote picture), `--shadow-terminal-pop` (dialogs and menus over a terminal pane) |

There is one font stack per language (`--font-zh-hans`, `--font-zh-hant`, `--font-en`), selected
by the document's `lang` attribute, and `--font-mono` for codes.

The web client and Host bundle the upright variable font from [Inter v4.1](https://github.com/rsms/inter/releases/tag/v4.1).
`web/static/fonts/InterVariable-latin.woff2` was subset with fontTools to the Google Fonts
Latin range listed below. It retains the variable weight axis (100–900) and OpenType layout
features. The Simplified and Traditional Chinese stacks keep their existing fallback fonts.
On Windows, both stacks still use a Light face for Chinese body text. Inter is distributed under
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

`host/src/icon.rs` draws the shared D formed by a screen and a circle. The README uses the
three-colour mark on a transparent background. The macOS menu bar uses a monochrome template
with one opacity per region.

The controller favicon and standard PWA icons use the white mark on a rounded blue gradient
tile, with full-bleed variants for Android's centre crop and iOS's own corner rounding.
The Windows app and tray icons and the macOS app icon use the three-colour mark on a rounded
white tile with a thin neutral outline.

The tray and menu bar use the plain mark in normal use, including while the local service runs.
A transparent cut-out separates the badge from the mark. Windows uses the notification area's
small icon size at its DPI, with blue while a person or AI client controls the computer and
amber after five seconds of an unreachable server or failed local service. The macOS template
uses a solid dot for control and a ring for attention. The tooltip names the current state,
and macOS also shows it in the menu.

## Components (`design.css`)

The design system shares its CSS in `web/static/design.css` and its host and browser control
modules in `web/static/js/views/`. Panel, setup, terminal, the control strip and the macOS
transfer notice all use the same embedded page builder, asset handler and page bridge. The
transfer notice uses the strip's document with a transfer flag. Panel, setup and terminal load
their controls as ES modules. The browser serves the modules directly with its static assets.

| Component | Classes and rules | Surfaces |
|---|---|---|
| Button | `.btn` is a secondary (outlined) button by default. `.primary` is filled with the accent colour, `.text` has no border or fill, and `.danger` uses the danger colour for its text, or as its fill when combined with `.primary`. The height is `--h-control`, or `--h-compact` with `.compact`. `.icon` is a square button holding only an icon, framed only while hovered or open (for example a window's close button). `.more` is the borderless, unfilled ⋯ menu button. Its dots align with the content's right edge and use `--quiet` at rest, `--ink` on hover and `--accent` while pressed or open. A transparent 40 × 44 px hit area takes no layout space, and the keyboard focus outline remains. A view or dialog has at most one primary button, placed rightmost among its actions. | Browser, panel, setup, terminal |
| Input | `.input` uses `--h-control` and `--r-control`. Native `<select>` is not used: a choice among a few options is a menu (`.dropdown`) whose entries are `menuitemradio`, with the current choice checked. | Browser, panel, terminal |
| Form fields | `.fields` is a column of labelled inputs. `.check` is a checkbox with its label, and `.error` (`role="alert"`) is the line below the fields that says what went wrong. | Browser, panel, setup |
| Switch | `.switch[aria-checked]`. | Browser, panel |
| Dialog | `.dialog` and `.dialog-actions` supply the shared surface, padding, scrim and action row. `.dialog-head` pairs a title and close button. Use `.dialog.dialog-wide` with direct children `.dialog-head`, `.dialog-content` and `.dialog-actions`. The wide dialog is 560 px wide and takes its height from its content. It has `--s3` top padding, `--s4` side and bottom padding, and a `--s6` head that centres the compact close button. The content has full inner-width hairlines with `--s3` above and below each. Put optional status text in `.dialog-status` before the action buttons. Browser dialogs use the overlay in `js/dialogs.js`. Native host confirmations use `confirmation.js` to dispatch both answers and treat Escape as the negative answer. | Browser, panel, terminal |
| QR code | `.qr` centers a square frame around the inline SVG. The browser and Host panel share the frame. | Browser, panel |
| Inline confirm | `.confirm` is used only to confirm, in place, the removal of one row of a list. | Browser, panel |
| Notice | `.notice` is one line of state on a page: a `.dot`, the text and an optional `.btn.compact`. Over the remote picture the same component is `.notice.dark`. | Browser |
| Menu | `dropdown()` in `menu.js` makes `.dropdown` and `.menu` with `.menu-head`, `.menu-item`, radio choices and `.menu-sep`. A row can center a trailing hint beside its label. Menus fit their contents, with an optional trigger-width minimum for pickers. Menus follow the anchor across redraws and resize, and update when the labels change. Arrow keys, Home and End move focus. Escape restores focus to the trigger, and an outside press dismisses the menu. | Browser, panel, setup, terminal |
| Status | `.status` with a `.dot` (`.ok`, `.warn`, or neither for off). On computers, the installed host version uses the right edge of the same line. The latency indicator fills four bars below 30 ms, three below 80 ms, two below 150 ms, and one in warning colour from 150 ms. | Browser, panel |
| Usage gauge | `.gauge` puts the label and percentage above a thin bar. It uses accent below 80%, warning from 80%, and danger from 95%. | Browser |
| Tag | `.tag` (`.accent`, `.ok`, or plain). | Browser, panel, control strip |
| Spinner, loading | `.spinner` is the spinner. `.loading` is a spinner together with a description of what is being waited for. | Browser, panel, setup |
| Window title and buttons | `.window-title`, `.window-buttons` and `window-buttons.js` use the panel’s title text and 32 px icon buttons with 12 px, single-stroke glyphs. Each bar supplies the window margin. The terminal settings header uses the same close button. | Panel, setup, terminal |
| Language picker | `languageMenu()` supplies the Host globe and current language label using the shared menu. Each language is written in its own name. | Panel, setup |
| Settings rows and section headings | `.setting-row` and `.settings-row` share the label and control alignment and divider. Deskway Shell uses `.settings-row.compact` for `--s2` between the label and control and `--s2` above and below the control. A hairline divides adjacent rows. `.sec` styles section headings. | Browser, panel, terminal |
| Note and warning text | `.note` is small secondary text. `.warn`, `.faint` and `.problem` apply the corresponding status colours and emphasis. | Panel, setup, terminal |
| Stepper | `.stepper` and `stepper.js` pair decrement and increment buttons with a numeric output and explicit limits. | Browser terminal, terminal |
| Terminal search | `.terminal-search` styles the input and compact actions above a terminal pane. The search state lives in `js/terminal-search.js`. | Browser terminal, terminal |
| Tab and pane | `.btn.tab` highlights the active tab. Pane headers use compact icon actions and an accent outline marks the focused pane. | Terminal |
| Scrollbar | `.thin-scrollbar`, `.dialog` and `.menu` share the thin neutral scrollbar. | Browser, panel, terminal |
| Code and text tips | `.code` presents a code in the mono typeface. `.text-tip`, `.tip-text` and `.tip-surface` present supplemental text. | Browser, terminal |
| Panel cards and rows | The panel’s activity, hub, discovery and permissions styles use the common status, button and spinner components. | Panel |
| Setup steps | The mark, enrollment information and progress steps use the common status tokens. | Setup |
| Control strip | The control strip uses a compact warning, disconnect and folder actions alongside the shared tag. | Control strip |

On the computer list, the name, tags and menu share the first row of the card body. The
status line and the three-column CPU, memory and system disk gauges use the full card width.
On a computer's page, the same status line sits under the title. A heading-free vitals card
between the computer actions and AI control uses the AI activity frame, with wider gauges and
hardware or capacity details. All gauges share a row when they fit. On a narrower card, each
gauge gets its own row. Latency and gauges appear as measurements arrive and disappear when the
computer goes offline.

## Page structure

Pages place the top bar, title and content in order on the page ground. The home page has a quiet
computer count below the top bar in place of a title. Content sits directly on the page, with cards
for individual items or related controls.

The browser's top bar (`.topbar`) shows `Deskway` on the left. On the right, the **Scan to open**
and language icons come first, followed by the account menu on signed-in pages that have one.
**Scan to open** shows a QR code and copyable address for the site's root. When the local hub
provides a guide address, the dialog uses it and mentions the one-time certificate install. The
title (`.heading h1`, `--fs-display`) has a `--s5` top margin. Forms are at most 360 wide and
pages at most 1280.

Signed-in pages share a sticky head (`.page-head`) that holds the top bar and title row. The
document scrolls. Once the head sticks, it gains a bottom border and shadow and the title uses
`--fs-title`. On a computer's page the status scrolls with the body. On wide screens the AI
activity head sticks below the page head, whose measured height sets the offset.

On the browser's sub-pages (a computer, **My devices**), the title begins with a back control: a
`‹` drawn in the title's own typeface (`.title-back`, sized in `em`, on the baseline). Its
full-size touch target extends into the margin and never covers the title. Only the mark
navigates back. It uses browser history when the previous entry is a Deskway page, and replaces
the current entry with its fallback page otherwise. The title remains plain text. Its tag or ⋯
sits on the same row. A line below the title, such as a status,
starts where the title row starts and wraps without shifting anything on the row.

The client suppresses tap highlights. Text selection, dragging and the browser's callout menu
are available only in editable fields and `.copyable-code`.

The host panel puts the computer's name, language menu and window buttons on the top row.
The status line beneath them shows presence and measured signaling latency, with the installed
version aligned to the content's right edge. The footer shows the account and server host,
with the full text on hover, alongside **Sign out**. Below Settings, a **Device access** row
shows the device count and opens the page for searching, adding and removing devices. At the
bottom of the home view, **Advanced** offers to run the local service when available and off.
An active or failed service shows its status and actions at the top of the content.

The host panel puts **Terminal** last among its activity rows. Deskway Shell uses the panel’s inset window buttons on Windows and native traffic lights on
macOS. The Windows title bar supports dragging and double-clicking to maximize or restore. Its
maximize button uses the native Windows hit region for Snap Layouts. A tab contains one shell or a split
layout. The focused pane is outlined, and terminal numbers in use elsewhere use the warning
color. The overflow menu shows each tab and its focused pane's directory. A pane taken by
another device offers **Take over** in that pane. Settings lets the user choose a monospace
font, adjust text size, and record the six supported shortcuts. Terminal text defaults to 12 px in
Deskway Shell and the browser client. Each uses its saved size when available.

The globe on every browser top bar opens the language menu. Its accessible name includes the
current language, and the menu lists each language in its own name. Panel and setup pass the host language catalog through `host/src/ui/lang.js` to the shared menu.
They show the current language beside the globe when space allows.

## Words

Every element that holds text must accept text of any length: nothing that holds words has a
fixed height, wrapping is allowed, and every view is checked in Simplified Chinese, Traditional
Chinese and English.

A title in a bar or a section heading stays on one line. A name too long
to fit ends in …, while a count after it (· 12) is always shown in full. Titles should be written
short enough not to need truncation.

Gauge sub-lines on a computer's detail page also stay on one line and end in an ellipsis when
truncated. Hover, click, tap, or use keyboard focus to show the full text in a tip. Escape closes it.

Each thing has one name across both apps, as listed in the glossary in `docs/i18n.md`.

## Exceptions

Exceptions are allowed only where `tests/unit/design.test.mjs` lists them, each with its reason:
the on-screen keyboard's key sizes (which follow a real keyboard's proportions), the remote
pointer, and the drawn icon of the clipboard ball.
