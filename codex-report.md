# Deskway controller review

Local branch codex-round from f896973 through 10c9d2c. No host UI changes, deployment or push. The report and evidence stay inside the authorized worktree. Screenshots and logs under spikes are local artifacts and are not tracked by Git.

## Verification

- Unit and contract suites passed 883 tests with two skips.
- Serial browser suite passed 244 tests with four skips and zero failures. See spikes/browser-pass.log.
- Documentation passed three tests. Both Go packages passed with the two requested exclusions. Rust was out of scope because the host was unchanged.
- The browser run used local fixtures and emulated phone and installed windows. The extended computer matrix and live and stale signal guard also passed separately. No real remote computer, native installation or external service was used.
- For tasks 0 through 13 I ran the relevant guard against the parent of the implementation commit using git show for the fixture assets. Task 8 uses the parent of 3347e06 for the late-width guard. The test sources came from their corresponding commits with imports adjusted for the local replay directory. The spacing replay ran portrait first. These expected failures are separate from the passing suites.

## Tasks

### 0. First paint

The layout was first read when the account menu opened. The bar depended on its value earlier. The frame now reads the layout before constructing the bar. I re-recorded the frame baseline with `SNAPSHOT=1` after checking the bar.

The portrait capsule check found no capsule on the original first render. The baseline and end-button checks now pass. The initial full browser run passed 239 tests with four skips.

Local commits 47142d3. Screenshot groups frame.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-0.log`

Changed files

- `docs/design.md`
- `tests/browser/baselines/frame.json`
- `tests/browser/frame.test.mjs`
- `web/static/js/frames/app/account-menu.js`
- `web/static/js/frames/app/frame.js`

### 1. Computer states

Each surface picked its own labels and fallback. The shared status module now owns the words, warning state, spinner and signal choice. Rows use a single line. Tags use a description so the label keeps its size. Retry stays separate from the failure label where the workspace offers it.

The state table checks cards, detail, choices, tags and tool headings. Against the previous version, idle cards read Online and the tags omitted state. The existing live signal press test still exercises a real press. The follow-up audit added the focused computer description to tabs. The expanded table also covers permission refusals. In a full run, a simulated live link went stale during the signal test and closed the connection panel. The real-press test now waits for one measured link and one stale link before checking every tool.

Local commits 44ef180, 10c9d2c. Screenshot groups state.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-1.log`

Changed files

- `docs/design.md`
- `tests/browser/computer-status.test.mjs`
- `tests/browser/controller-pages.test.mjs`
- `tests/browser/terminal-tool.test.mjs`
- `web/static/i18n/en.json`
- `web/static/i18n/zh-Hans.json`
- `web/static/i18n/zh-Hant.json`
- `web/static/js/frames/workspace/sidebar.js`
- `web/static/js/pages/ai-control.js`
- `web/static/js/pages/common.js`
- `web/static/js/pages/list.js`
- `web/static/js/tools/ai/tool.js`
- `web/static/js/tools/desktop/tool.js`
- `web/static/js/tools/files/tool.js`
- `web/static/js/tools/terminal/portrait/home.js`
- `web/static/js/ui/computer-status.js`
- `web/static/js/ui/terminal/picker.js`
- `web/static/styles/frames/layout.css`
- `web/static/styles/frames/view-frame.css`
- `web/static/styles/tools/terminal/portrait.css`

### 2. Phone scrolling

The root had a fixed height. The home count bypassed the sticky heading and the frame missed the drive scroller. The body can grow, the heading keeps its line height, and the frame follows the active scroll container.

Mobile touch drags cover 12 page and tool surfaces in both window modes. A pre-fix home drag put the title 309 px above the bar edge with no stuck flag. The bar itself remained at zero in that reproduction. The guard checks both edges, a scroll beyond one screen, terminal search geometry and stability near the detail threshold. Replaying the final guard against the old home page also failed because no visible `.heading` existed.

Local commits 9db34c4. Screenshot groups drag.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-2.log`

Changed files

- `docs/design.md`
- `tests/browser/frame.test.mjs`
- `web/static/js/frames/app/frame.js`
- `web/static/js/pages/list.js`
- `web/static/styles/base.css`
- `web/static/styles/components/title-area.css`
- `web/static/styles/pages/page.css`

### 3. List spacing

Independent margins put more room inside a computer than between computers. Shared heading, group and section gaps are 8, 12 and 24 px. Compact lists use the smaller steps.

The portrait terminal geometry guard measured 0, 10.8125, 22.796875 and 0 px before the change for the leading, heading, group and computer gaps. It checks their hierarchy. Other lists were reviewed visually.

Local commits 0813b89. Screenshot groups state.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-3.log`

Changed files

- `docs/design.md`
- `tests/browser/computer-status.test.mjs`
- `web/static/styles/components/table.css`
- `web/static/styles/frames/sidebar.css`
- `web/static/styles/frames/view-frame.css`
- `web/static/styles/pages/settings.css`
- `web/static/styles/tokens.css`
- `web/static/styles/tools/files.css`
- `web/static/styles/tools/terminal/portrait.css`
- `web/static/styles/tools/terminal/sidebar.css`

### 4. Files toolbar

The workspace borrowed the folder toolbar and hid controls. FilesView now owns path, search, upload, refresh, zoom and menu in both the tool and layer. Zoom applies to the list from 75% to 150%.

The old app bar still contained a Files control, so its absence check returned true instead of false. The guard checks the card controls and presses Search at its rendered position. A follow-up run also checked Upload and pressed 125% in the zoom menu, then verified the list scale in every mode.

Local commits 472f684, b598e34. Screenshot groups folder.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-4.log`

Changed files

- `docs/design.md`
- `tests/browser/computer-status.test.mjs`
- `tests/browser/frame.test.mjs`
- `tests/browser/terminal-tool.test.mjs`
- `web/static/i18n/en.json`
- `web/static/i18n/zh-Hans.json`
- `web/static/i18n/zh-Hant.json`
- `web/static/js/frames/app/app-bar.js`
- `web/static/js/frames/workspace/page.js`
- `web/static/js/tools/ai/tool.js`
- `web/static/js/tools/files/files-view.js`
- `web/static/js/tools/files/tool.js`
- `web/static/styles/frames/app-bar.css`
- `web/static/styles/tools/files.css`
- `web/static/styles/tools/terminal/sidebar.css`

### 5. Terminal header

A half-pixel translation and unrelated end padding displaced the actions. The flex line centres them and the end inset uses the spare height around the icon.

The old end inset differed from the top by 2.90625 px and the action centres were off by 0.5 px. The landscape pane test requires absolute differences under 0.5 px.

Local commits 3dd4665. Screenshot groups state.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-5.log`

Changed files

- `docs/design.md`
- `tests/browser/computer-status.test.mjs`
- `web/static/styles/tools/terminal/panes.css`

### 6. Dialog actions

Button variants set their own heights. Dialog actions now use one compact height.

The mixed button test measured 44 px instead of 32 px before the rule. The terminal interaction also checks the actual confirmation.

Local commits d7b6a2d. Screenshot groups answers.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-6.log`

Changed files

- `docs/design.md`
- `tests/browser/computer-status.test.mjs`
- `tests/browser/terminal-tool.test.mjs`
- `web/static/styles/components/dialog.css`

### 7. Shortcuts

Restore defaults followed all the groups and reset unrelated preferences. I scoped it to bindings and placed it beside Shortcuts. List headings use the row text inset.

The old button was below the first card and its end missed by 1068.078125 px in landscape. The label edge differed by 17 px. The guard requires the button above the cards and both differences zero.

Local commits f86a342. Screenshot groups settings.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-7.log`

Changed files

- `docs/design.md`
- `tests/browser/computer-status.test.mjs`
- `web/static/js/frames/workspace/page.js`
- `web/static/js/tools/terminal/settings.js`
- `web/static/js/ui/terminal/shell/settings-view.js`
- `web/static/js/ui/terminal/shell/view.js`
- `web/static/js/ui/terminal/shell/workspace.js`
- `web/static/styles/pages/settings.css`

### 8. Top-layer menus

The popover reset was already present. The placement code only observed the anchor. A change in menu width after opening could leave its end misaligned. Floating menus now observe their own dimensions.

The guard opens Language, Appearance and Account with real input, changes the menu width and checks bounds and alignment. A 4 px vertical gap passed while the horizontal check failed before the observer. Installed portrait uses 560 px to leave room for the three buttons plus native controls.

Local commits c4016e9, 3347e06. Screenshot groups app.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-8.log`

Changed files

- `docs/design.md`
- `tests/browser/action-feedback.test.mjs`
- `tests/browser/computer-status.test.mjs`
- `tests/browser/frame.test.mjs`
- `tests/e2e/relay.test.mjs`
- `tests/unit/vitals.test.mjs`
- `web/static/js/frames/workspace/page.js`
- `web/static/js/tools/desktop/screenshot.js`
- `web/static/js/ui/menu.js`
- `web/static/js/ui/terminal/picker.js`
- `web/static/js/ui/terminal/shell/tabs.js`
- `web/static/js/ui/terminal/shell/workspace.js`
- `web/static/styles/components/title-area.css`
- `web/static/styles/frames/view-frame.css`
- `web/static/styles/tokens.css`
- `web/static/styles/tools/desktop.css`

### 9. File marks

The SVG paths used only part of their view box. Scaling the mark by 1.22 brings the long ink edge to the thumbnail size.

The guard projects the path and stroke into screen pixels and requires 95% to 101% of the box. Both marks measured 81.5% on the previous revision.

Local commits 0c1a390. Screenshot groups folder.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-9.log`

Changed files

- `docs/design.md`
- `tests/browser/computer-status.test.mjs`
- `tests/browser/frame.test.mjs`
- `web/static/styles/tools/files.css`

### 10. Action feedback

Several browser requests swallowed refusals or announced success too early. Pointer lock, full screen, opening a window, installation, language loading, workspace loading and loading Places now give feedback. Existing form errors and transfer messages remain in place.

Browser tests force pointer lock and full screen refusals and check the localized toast after a frame. The audit used local fixtures and could not exercise every browser, operating system or service failure. The earlier code timed out waiting for `tb.pointerFailed`.

Local commits a9f4ea9. Screenshot groups failure.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-10.log`

Changed files

- `docs/design.md`
- `tests/browser/action-feedback.test.mjs`
- `web/static/i18n/en.json`
- `web/static/i18n/zh-Hans.json`
- `web/static/i18n/zh-Hant.json`
- `web/static/js/core/pwa.js`
- `web/static/js/frames/app/account-menu.js`
- `web/static/js/frames/workspace/page.js`
- `web/static/js/pages/common.js`
- `web/static/js/pages/settings.js`
- `web/static/js/tools/desktop/bar.js`
- `web/static/js/tools/desktop/place.js`
- `web/static/js/tools/desktop/pointer.js`
- `web/static/js/tools/files/files-view.js`
- `web/static/js/ui/folder-picker.js`
- `web/static/js/ui/terminal/shell/settings-view.js`

### 11. Screenshot to terminal

The old action captured the full frame immediately. Capture now needs consent, intersects the rendered picture with the stage and viewport, freezes it, and sends only the drawn region after confirmation. The target is checked again before handoff.

The terminal test exercises the send path. The crop test checks that nothing was sent before confirmation and decodes the resulting 120 by 80 PNG. A prior run measured 120 by 83 during movement. The drag now uses one measured rectangle. A touch trace also showed no synthesized click immediately after a swipe. The test waits before the next tap. The old send path failed while waiting for capture permission.

Local commits 0cc1ebc, 3790e3f. Screenshot groups crop, screenshot.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-11.log`

Changed files

- `docs/design.md`
- `tests/browser/action-feedback.test.mjs`
- `tests/browser/harness.mjs`
- `tests/browser/terminal-tool.test.mjs`
- `web/static/i18n/en.json`
- `web/static/i18n/zh-Hans.json`
- `web/static/i18n/zh-Hant.json`
- `web/static/js/frames/workspace/page.js`
- `web/static/js/tools/desktop/screenshot.js`
- `web/static/js/tools/desktop/video.js`
- `web/static/js/tools/terminal/input.js`
- `web/static/styles/tools/desktop.css`

### 12. Component gallery

The existing component fixture lacked a single view of the shared components. Open `/components.html?gallery=page` or `/components.html?gallery=caption` on the browser fixture server.

The gallery test checks the rendered controls, layout and screenshots in both layouts, window modes and themes. The earlier fixture returned zero instead of three for the signal count, and both presence checks were false.

Local commits 13bd0f6. Screenshot groups gallery.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-12.log`

Changed files

- `docs/design.md`
- `tests/browser/components-fixture.mjs`
- `tests/browser/components.html`
- `tests/browser/components.test.mjs`
- `tests/browser/harness.mjs`

### 13. Back from Desktop

A refresh of the computer inventory cleared the workspace entry point. Inventory and location updates now preserve it.

The original navigation timed out on the desktop wall. The guard forces a refresh and checks both the on-screen button and browser history Back.

Local commits 53af21f. Screenshot groups leaf.

Replay log `C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/red-13.log`

Changed files

- `docs/design.md`
- `tests/browser/frame.test.mjs`
- `web/static/js/frames/workspace/page.js`

### 14. Visual audit

The stopped AI badge stretched a heading by one pixel. A shared minimum height keeps all states level. The audit also corrected menu placement, capture geometry, tab descriptions and token usage.

The original AI height check returned 181, 181 and 182 px. I reviewed 408 viewport captures plus 96 setup and populated list captures as contact sheets. No mode, language or horizontal overflow check failed. The fixture uses sample computers, simulated title bars and local responses. Remote screens may show waiting states.

Local commits 3347e06, 3790e3f. Screenshot groups audit, extra.

Changed files

- `docs/design.md`
- `tests/browser/action-feedback.test.mjs`
- `tests/browser/computer-status.test.mjs`
- `tests/browser/frame.test.mjs`
- `tests/browser/harness.mjs`
- `tests/e2e/relay.test.mjs`
- `tests/unit/vitals.test.mjs`
- `web/static/js/frames/workspace/page.js`
- `web/static/js/tools/desktop/screenshot.js`
- `web/static/js/ui/menu.js`
- `web/static/js/ui/terminal/picker.js`
- `web/static/js/ui/terminal/shell/tabs.js`
- `web/static/js/ui/terminal/shell/workspace.js`
- `web/static/styles/components/title-area.css`
- `web/static/styles/frames/view-frame.css`
- `web/static/styles/tokens.css`
- `web/static/styles/tools/desktop.css`

### 15. Cleanup

Removed unused controller imports, five unused strings in each language, a redundant pointer branch and an unused caption property. Moved the shared status text rule from the sidebar to the status component. No whole source file was identified for deletion.

Static reference checks, the design and translation contracts, and the full suites cover cleanup. There is no separate visual regression expected from removing unused declarations.

Local commits fb10fb8. Screenshot groups state, folder.

Changed files

- `web/static/i18n/en.json`
- `web/static/i18n/zh-Hans.json`
- `web/static/i18n/zh-Hant.json`
- `web/static/js/frames/workspace/page.js`
- `web/static/js/frames/workspace/sidebar.js`
- `web/static/js/session/file-content.js`
- `web/static/js/session/file-transfers.js`
- `web/static/js/tools/desktop/bar.js`
- `web/static/js/tools/files/files.js`
- `web/static/js/ui/computer-status.js`
- `web/static/js/ui/terminal/picker.js`
- `web/static/js/ui/terminal/portrait/controls.js`
- `web/static/styles/components/status.css`
- `web/static/styles/frames/layout.css`
- `web/static/styles/frames/sidebar.css`

## Screenshot index

657 PNGs. Each group below uses the prefix referenced in the task notes. The audit includes account, sign in, computer list and detail, devices, members, relays, client and approval pages, settings, four tools and the three leaf views. The extra group covers setup and populated administration lists.

### answers (8)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/answers-landscape-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/answers-landscape-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/answers-landscape-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/answers-landscape-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/answers-portrait-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/answers-portrait-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/answers-portrait-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/answers-portrait-page-light.png
~~~

### app (24)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-account-landscape-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-account-landscape-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-account-landscape-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-account-landscape-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-account-portrait-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-account-portrait-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-account-portrait-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-account-portrait-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-language-landscape-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-language-landscape-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-language-landscape-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-language-landscape-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-language-portrait-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-language-portrait-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-language-portrait-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-language-portrait-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-theme-landscape-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-theme-landscape-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-theme-landscape-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-theme-landscape-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-theme-portrait-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-theme-portrait-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-theme-portrait-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/app-bar-theme-portrait-page-light.png
~~~

### audit (408)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_account_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_ai_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_aiclient_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop-leaf_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_desktop_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_detail_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_devices_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files-leaf_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_files_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_list_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_login_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_mcp-approval_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_members_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_relays_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_settings_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal-leaf_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/audit_terminal_zh-Hant_wide_page_light.png
~~~

### crop (8)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/crop-landscape-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/crop-landscape-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/crop-landscape-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/crop-landscape-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/crop-portrait-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/crop-portrait-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/crop-portrait-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/crop-portrait-page-light.png
~~~

### drag (24)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-account.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-ai-client.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-detail.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-devices.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-list.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-members.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-relays.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-settings.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-caption-terminal.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-account.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-ai-client.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-detail.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-devices.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-list.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-members.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-relays.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-settings.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/drag-page-terminal.png
~~~

### extra (96)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_devices_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_members_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_relays_zh-Hant_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_en_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_en_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_en_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_en_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_en_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_en_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_en_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_en_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hans_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hans_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hans_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hans_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hans_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hans_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hans_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hans_wide_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hant_phone_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hant_phone_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hant_phone_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hant_phone_page_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hant_wide_caption_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hant_wide_caption_light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hant_wide_page_dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/extra_setup_zh-Hant_wide_page_light.png
~~~

### failure (8)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/failure-landscape-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/failure-landscape-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/failure-landscape-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/failure-landscape-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/failure-portrait-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/failure-portrait-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/failure-portrait-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/failure-portrait-page-light.png
~~~

### folder (8)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/folder-landscape-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/folder-landscape-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/folder-landscape-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/folder-landscape-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/folder-portrait-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/folder-portrait-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/folder-portrait-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/folder-portrait-page-light.png
~~~

### frame (8)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/frame-landscape-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/frame-landscape-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/frame-landscape-window-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/frame-landscape-window-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/frame-portrait-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/frame-portrait-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/frame-portrait-window-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/frame-portrait-window-light.png
~~~

### gallery (16)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-1280-caption-dark-dialog.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-1280-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-1280-caption-light-dialog.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-1280-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-1280-page-dark-dialog.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-1280-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-1280-page-light-dialog.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-1280-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-390-caption-dark-dialog.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-390-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-390-caption-light-dialog.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-390-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-390-page-dark-dialog.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-390-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-390-page-light-dialog.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/gallery-390-page-light.png
~~~

### leaf (8)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/leaf-caption-dark-bar.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/leaf-caption-dark-history.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/leaf-caption-light-bar.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/leaf-caption-light-history.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/leaf-page-dark-bar.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/leaf-page-dark-history.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/leaf-page-light-bar.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/leaf-page-light-history.png
~~~

### screenshot (1)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/screenshot-region.png
~~~

### settings (8)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/settings-landscape-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/settings-landscape-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/settings-landscape-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/settings-landscape-page-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/settings-portrait-caption-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/settings-portrait-caption-light.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/settings-portrait-page-dark.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/settings-portrait-page-light.png
~~~

### state (32)

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-caption-dark-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-caption-dark-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-caption-dark-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-caption-dark-terminal.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-caption-light-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-caption-light-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-caption-light-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-caption-light-terminal.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-page-dark-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-page-dark-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-page-dark-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-page-dark-terminal.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-page-light-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-page-light-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-page-light-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-landscape-page-light-terminal.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-caption-dark-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-caption-dark-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-caption-dark-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-caption-dark-terminal.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-caption-light-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-caption-light-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-caption-light-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-caption-light-terminal.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-page-dark-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-page-dark-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-page-dark-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-page-dark-terminal.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-page-light-ai.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-page-light-desktop.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-page-light-files.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/shots/state-portrait-page-light-terminal.png
~~~

### Review sheets

~~~text
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/phone-en.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/wide-en.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/phone-hans.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/wide-hans.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/phone-hant.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/wide-hant.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/phone-extra.png
C:/Users/seanl/Desktop/src/empty/deskway-wt/codex-round/spikes/wide-extra.png
~~~
