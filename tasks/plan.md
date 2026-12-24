# Micro-interaction audit and improvement plan

Scope: interactive states, transitions, loading feedback, form validation, touch and keyboard use.
Status: **all four phases are built and waiting for review.** Sections 1 to 3 describe the app before the work.
Task checklist: [todo.md](todo.md)

## 1. Summary

The visual layer is in reasonable shape. The feedback layer is not: several interactions report something
untrue, discard input, or do nothing. Those come first. Animation polish comes last.

Fix these five before anything else:

1. Copy/Move's default conflict mode, "Ask me what to do", never asks. It proceeds on the existing file.
2. Copy/Move shows "Operation completed successfully!" even when every file failed.
3. Ctrl/Cmd+C opens AI Curator and does not copy.
4. "Save & Connect" closes the SQL connection dialog on invalid input and discards everything typed.
5. All 23 `toast()` calls in Skills and Voice settings render nothing, including error messages.

## 2. Method and limits

- Read the shared primitives, app shell and main form, dialog, tree and chat components.
- Ran the Vite app in Chromium with a stubbed Tauri bridge, on all 14 pages at 1440x900, 900x600
  (the configured minimum window) and 390x844 touch.
- Evidence tags: **[M]** measured or reproduced in the browser, **[C]** read in code, not reproduced.
- Not covered: the packaged app (WKWebView/WebView2), real file operations, a screen reader, a physical
  touch device. Not every dialog and page state was opened. On macOS a native menu could intercept Cmd+C
  before the page does, so confirm finding A3 there.
- Counts come from default page states, with the terminal's hidden controls excluded.

**Platform note.** This is a Tauri desktop app with `minWidth: 900` and no phone build. "Mobile" here means touch
laptops and tablets. At 390px the sidebar leaves 134px for content [M], so phone support is a redesign,
not a polish item. See question 1.

## 3. Findings, ranked

Impact: Critical = data loss or false result, High = blocks or misleads often, Medium = regular friction, Low = polish.
Effort: S = 1 or 2 files, M = 3 to 6 files, L = more, or a repeated sweep.

### A. Trust and data loss

| ID | Finding | Evidence | Impact | Effort | Fix |
|---|---|---|---|---|---|
| A1 | Default conflict mode `"ask"` has no branch. Only `skip` and `rename` are handled, so `ask` behaves like overwrite. | [C] `file-copy/FileCopy.tsx:83`, conflict check in `executeOperation` | Critical | M | Collect conflicts before starting. One dialog: Skip, Keep both, Replace, with "apply to all". |
| A2 | Final status is always `"Complete"`, which renders a green success banner whatever `failed` is. A move also clears the selection, so failed files cannot be retried. | [C] `FileCopy.tsx:616-624`, `OperationControls.tsx` status banner | Critical | S | Replace string matching with a typed result: success, partial, failed, cancelled. Keep failed files selected. Offer "Retry failed". |
| A3 | Ctrl/Cmd+C is bound to AI Curator. Copying from an input or page text navigated away and left the clipboard unchanged. | [M] `layout/Sidebar.tsx:343,499` | Critical | S | Remove letter shortcuts from navigation. Keep modifier+digits. |
| A4 | "Save & Connect" ignores the `false` from `handleSave()` and closes. Reopening shows an empty form. | [M] `ConnectionDialog.tsx:638-643` | High | S | Close only if save succeeded. |
| A5 | A backdrop click closes the connection dialog with unsaved input. | [M] `ConnectionDialog.tsx:191` | High | S | Ignore backdrop when dirty, or ask to discard. |
| A6 | `toast()` has no `<Toaster>` to render it. The store also appends then keeps only the first item, so a later toast could never show and dismiss does not remove. | [M] `ui/use-toast.ts` | High | S | Replace the store and mount one toaster in `App.tsx`. Move the Settings toasts onto it. |
| A7 | The "Confirm before delete" setting is saved but no delete action reads it. Preset delete and "Clear All" act immediately. | [C] `settings/hooks/useSettingsState.ts:89` is the only reader | High | M | Honour it through one shared confirm. Prefer Undo toasts for presets and lists. |

### B. Keyboard and focus

| ID | Finding | Evidence | Impact | Effort | Fix |
|---|---|---|---|---|---|
| B1 | Dialogs are hand-built 17 times. The connection dialog does not take focus and ignores Escape. In the tool info sheet, 15 of 15 Tab presses landed outside it. | [M] both; [C] others | High | M | One `Dialog` primitive on Radix (trap, Escape, focus return, scroll lock), then migrate. |
| B2 | Ctrl/Cmd+B toggles the sidebar **and** opens Bot Command Center. | [M] `App.tsx:159`, `Sidebar.tsx:359` | High | S | Fixed with A3. |
| B3 | Focus ring is too faint: default ring is 2.58:1 on white, amber accent 1.67:1 (3:1 needed). Shared buttons use a 1px ring. | [M] `index.css`, `ui/button.tsx` | High | S | One token-driven 2px ring with 2px offset, darker light-mode ring values, applied globally including raw `<button>`. |
| B4 | 8 favourite stars per page are focusable while fully transparent, and are nested inside another button. There are 25 Tab stops before page content. | [M] `Sidebar.tsx:635` | Medium | S | Make the star a sibling, reveal on `focus-within`, add a "Skip to content" link. |
| B5 | File Mapper rows and expand toggles are click-only `div`/`span`. Copy/Move has focusable toggles but no arrow keys. | [C] `TreeView.tsx`, `FileTree.tsx` | High | L | Tree pattern: `role=tree`, one tab stop, arrows, Space selects, Enter opens. |
| B6 | In Compare Images, Enter on a focused arrow or Close button also picks the current image as best. | [C] `ComparisonModal.tsx` keydown handler | Medium | S | Ignore Enter when a control has focus. |
| B7 | Controls with no accessible name, mostly icon buttons and switches: 11 on Folder Creation, 17 on Settings. | [M] | Medium | M | Name them. Require a label on icon buttons through an `IconButton` type. |

### C. Pointer, hover and touch

| ID | Finding | Evidence | Impact | Effort | Fix |
|---|---|---|---|---|---|
| C1 | The sidebar cannot be resized with a mouse: its 260px content covers the handle on the 256px panel. | [M] `Sidebar.tsx:705`, `ui/resizable-panel.tsx` | High | S | Make the sidebar fill its panel and put the handle on top. |
| C2 | Panels resize by mouse only. The same drag took the chat panel from 320 to 390px by mouse and did nothing by touch. Handle is 4px wide with no keyboard support. | [M] | High | S | Pointer events with capture, 12px hit area (24px coarse), `role=separator`, arrow keys, double-click resets. |
| C3 | Hover-only controls stay invisible on touch but still respond to taps. 15 on Quick Tools; also preset delete, message copy, filter remove. | [M] Quick Tools; [C] rest | High | M | Always show when `hover: none`. Reveal on `focus-within` too. |
| C4 | Moving the pointer off the sidebar clears the search box. | [M] `Sidebar.tsx:711-713` | High | S | Clear only on Escape, the clear button, or selection. |
| C5 | Small targets: 8 to 25 controls per page under 24px, most under 44px. | [M] | Medium | M | Floor of 24px for mouse (WCAG 2.2 AA). 44px under `pointer: coarse` through shared size tokens, keeping desktop density. |
| C6 | Context menus and double-click are the only route to some actions, such as terminal tab rename. | [C] `TerminalTabs.tsx:346` | Medium | M | Add a visible "more" button, and F2 to rename. |
| C7 | At the minimum window, the Folder count field shrinks to 26px and its number is not visible. The 400px form column shares 644px with the preview. | [M] | High | S | Container query: stack fields below 420px, stack or tab the two panes below 760px. |

### D. Forms

| ID | Finding | Evidence | Impact | Effort | Fix |
|---|---|---|---|---|---|
| D1 | All connection errors are joined under "Connection Name", whichever field is wrong. No field has `aria-invalid`. | [M] rendering and attributes; [C] joining | High | S | Return errors by field, show inline, focus the first invalid one. |
| D2 | Choosing PostgreSQL leaves port 1433 and database `master`. The port cannot be cleared to retype. | [M] | High | S | Apply `getDefaultPort()` on type change if untouched. Keep numbers as text until blur. |
| D3 | Controls that do nothing: "Remember password", "Sign in with Microsoft". "Current User" is the literal text `DOMAIN\user`. | [C] `ConnectionDialog.tsx:338,398,429` | High | S | Wire up, or remove until supported. |
| D4 | Validation by `alert()` in File Creation and pre-creation. It names one problem at a time and leaves nothing on screen. | [C] `EmptyFiles.tsx:507-535`, `FilePreCreationConfig.tsx:179,609` | High | M | Validate on blur, mark the row, list all problems with links to them. |
| D5 | Disabled primary buttons never say why, for example "Create Folders" with no location. | [M] | Medium | M | Keep enabled, validate on press, focus the missing field. Or show the reason beside the button. |
| D6 | Many visual labels are not tied to inputs: 8 unlabelled on Folder Creation, 14 on Settings. | [M] | Medium | M | A shared `Field` wrapper generating ids, hint and error links. |

### E. Loading and motion

| ID | Finding | Evidence | Impact | Effort | Fix |
|---|---|---|---|---|---|
| E1 | Results are mostly silent to assistive tech: no `aria-busy`, few live regions, and `Progress` has no role or value. | [C] | Medium | S | Add semantics in `Progress` and the toaster, announce start and finish only. |
| E2 | Folder and file creation, up to 1000 items, cannot be cancelled. Copy/Move and Mapper can. | [C] `FolderCreation.tsx`, `EmptyFiles.tsx` | Medium | M | Reuse the Mapper cancellation token. Report how many were created. |
| E3 | `prefers-reduced-motion` is ignored: 87 elements still transition. | [M] | Medium | S | `<MotionConfig reducedMotion="user">` plus one CSS rule. |
| E4 | `Button` has no pressed or loading state, so each feature builds its own spinner (73 uses). | [C] | Medium | M | Add `active:` feedback and a `loading` prop that holds width and blocks double submit. |
| E5 | `transition-all` in 41 files, with 200 and 300ms on simple hovers. | [C] | Low | M | Tokens: 100ms press, 150ms hover, 200ms panels. Transition named properties only. |
| E6 | Low contrast: destructive buttons have no defined text colour. White-ish text on amber is 2.06:1 and emerald 2.43:1. | [M] | Medium | S | Define `--destructive-foreground` and a tested foreground per accent. |

**On GSAP:** not recommended. `framer-motion` is already used in 18 files and covers everything here.
A second animation library adds weight without fixing a finding.

## 4. Priority view

| | Small effort | Medium or large effort |
|---|---|---|
| **Critical / High impact** | **Do first:** A2 A3 A4 A5 A6 B2 B3 C1 C2 C4 C7 D1 D2 D3 | **Schedule:** A1 (do first despite effort), A7 B1 B5 C3 D4 |
| **Medium / Low impact** | **Batch in:** B4 B6 E1 E3 E6 | **Later:** B7 C5 C6 D5 D6 E2 E4 E5 |

## 5. Dependencies

```
T1 shortcuts      T2 copy/move result ──> T3 conflict dialog
T4 toaster ─────> T8 confirm and undo          ^
T5 Dialog ──────> T3, T6, T8, T9 ──────────────┘
T6 connection form ──> T10 other forms (reuses Field)
T7 focus, motion and colour tokens ──> T11 buttons and targets ──> T13 tree
T12 panels, sidebar and small window: independent
```

T2 ships without T5. T3 needs T5. If A1 must ship sooner, change the default to "rename" as a stopgap in T2.

## 6. Tasks

Each task is one complete user path. Shared checks for all: `npm run build`, `npm run test:workflow-engine`
and `npm run check:automations` pass (type-check and both suites pass today).
There is no UI test runner in the repo, so UI checks below are manual unless question 3 is approved.

### Phase 1: stop losing data and misreporting

**T1. Safe shortcuts** (A3, B2, C4) · S
- Accept: Ctrl/Cmd+C copies in inputs, page text and results. Ctrl/Cmd+B only toggles the sidebar. Search text survives the pointer leaving.
- Verify: copy from three pages and paste elsewhere, repeat in the packaged macOS build.
- Files: `Sidebar.tsx`

**T2. Truthful copy/move result** (A2, stopgap for A1) · S
- Accept: 0 failures shows success; some shows "N of M copied, K failed"; all failed shows an error. Failed files stay selected. No outcome is derived from status text. Default conflict mode is non-destructive.
- Verify: copy into a read-only folder, then a mixed set.
- Files: `FileCopy.tsx`, `OperationControls.tsx`

**T4. Working toasts** (A6, part of E1) · S
- Accept: Skills, Voice and Settings toasts appear, stack to 3, announce, and dismiss. Errors stay until dismissed.
- Verify: trigger a success and an error in each area.
- Files: `use-toast.ts`, new `toaster.tsx`, `App.tsx`, Settings

**Checkpoint 1:** no known path reports success on failure. Review before continuing.

### Phase 2: dialogs and forms

**T5. Dialog primitive, first used by the tool info sheet** (B1) · M
- Accept: focus enters, Tab stays inside, Escape closes, focus returns.
- Verify: 15 Tab presses stay inside, on one page per tool type.
- Files: new `ui/dialog.tsx`, `ToolInfoSheet.tsx`, adds `@radix-ui/react-dialog`

**T3. Conflict prompt** (A1) · M · after T2, T5
- Accept: "Ask" lists conflicts before any write. Cancel writes nothing. Apply-to-all works. Folder merges are covered.
- Verify: 0, 1 and many conflicts, for copy and move, checking file contents.

**T6. Connection form** (A4, A5, D1, D2, D3) · M · after T5
- Accept: errors sit on their own field and the first gets focus. Invalid input never closes the dialog. Port follows server type. No dead controls.
- Verify: each server type and each authentication mode, empty and valid.

**T8. Consistent delete** (A7) · M · after T4, T5
- Accept: the setting governs deletes. Presets and lists offer Undo. No native `confirm()` remains.

**T9. Migrate remaining dialogs** (B1, B6) · L · after T5
- Accept: no hand-built modal overlay remains. Enter on a focused button in Compare Images only presses that button.
- Split by feature: SQL, Agents, AI Curator, Quick Tools and the rest.

**T10. Creation forms** (D4, D5, D6) · M · after T6
- Accept: no `alert()`. All problems visible at once. Every input has a programmatic label.

**Checkpoint 2:** complete SQL connection, folder creation and copy/move by keyboard only.

### Phase 3: pointer, touch and motion

**T7. Focus, motion and colour tokens** (B3, E3, E6) · S
- Accept: ring is at least 3:1 and button text at least 4.5:1 on every built-in accent, surface and mode. Reduced motion removes movement. Custom colours get a computed foreground.

**T12. Panels, sidebar and small window** (C1, C2, C7, B4) · M
- Accept: every panel resizes by mouse, touch and arrow keys. Folder and File Creation show every value at 900x600. No hidden control takes focus.

**T11. Buttons and targets** (E4, E5, C3, C5, B7) · L · after T7
- Accept: 24px minimum everywhere, 44px on coarse pointers. Nothing is hover-only. Loading buttons do not change width.
- Split: primitives first, then one feature per change.

**Checkpoint 3:** repeat the measurements in section 3 and compare.

Result, first view of all 14 pages in Chromium, added up. Dialogs and later states were only spot-checked.

| Measure | Before Phase 3 | After |
|---|---|---|
| Targets under 24px, mouse, 1440x900 | 169 | 15 (skip link on each page and the terminal's helper field, all visually hidden) |
| Targets under 44px, touch, 1024x768 | 625 | 15 (the same) |
| Controls that touch cannot see | 196 | 1 (the terminal's helper field) |
| Controls with no name | 58 | 0 |
| Buttons nested in buttons | 112 | 0 |
| Fields that cut off their value at 900x600 | 4 | 0 |
| Elements still animating with reduced motion | 987 | 0 |
| Lowest contrast: focus ring / button text | not measured | 4.8:1 / 4.7:1 over 56 theme combinations |

Left as is: the SQL Wizard explorer gets very little height at 900x600. It did before too, and it needs a layout decision.

### Phase 4: deeper work

**T13. Keyboard file trees** (B5, C6) · L · after T11
- Accept: expand, select, range-select and open without a pointer, with 10,000 rows still virtualised.

**T14. Cancel long creation jobs** (E2) · M
- Accept: cancel stops within one item and reports what was created.

**Checkpoint 4**, in Chromium with a simulated file system:

| Check | Result |
|---|---|
| 10,000 rows: rows in the page | 23 to 37 in Copy / Move and in the File Mapper tree and list |
| 10,000 rows: one key press, median | 17 to 28 ms to move; 78 ms for Shift+Page Down in Copy / Move while selecting |
| Active row after each move | always in view, and kept in the page when scrolled away |
| Writes started after Cancel or Escape | 0 for folders, files and Map mode |
| Report | for example "Cancelled. 21 of 500 folders created.", matching what was on disk |

Left as is: the SQL Wizard explorer says it is a tree but works as a set of buttons, without arrow keys.
Leaving a creation page while it runs does not cancel it, as before.

## 7. Risks

| Risk | Response |
|---|---|
| People rely on the letter shortcuts | Note the change in release notes. Offer a command palette later. |
| Larger targets reduce desktop density | Apply 44px only under `pointer: coarse`. |
| Dialog migration breaks nested dialogs (Saved Connections opens another) | Migrate that pair together in T9 and test Escape order. |
| Safari/WebView differences | Check each checkpoint in the packaged app. |

## 8. Questions for review

1. Is phone support a goal? The plan assumes no, and targets touch laptops and tablets from 900px up.
2. Until T3 lands, should the default conflict mode be "rename"? Recommended: yes.
3. Add Playwright checks for T1, T5, T6 and T12? Recommended: yes. It is a new dev dependency.
