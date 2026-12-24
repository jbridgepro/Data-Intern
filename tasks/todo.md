# Micro-interaction improvements: task list

Details, acceptance criteria and evidence: [plan.md](plan.md). All four phases are built; waiting for review.

## Phase 1: stop losing data and misreporting
- [x] T1 Safe shortcuts: Ctrl/Cmd+C copies, B only toggles the sidebar, search text persists (S)
- [x] T2 Truthful copy/move result, and a non-destructive default conflict mode (S)
- [x] T4 Working toasts (S)
- [ ] **Checkpoint 1:** no path reports success on failure; human review (built and checked in Chromium with a simulated file system; still to check: packaged macOS and Windows builds)

## Phase 2: dialogs and forms
- [x] T5 Dialog primitive, used by the tool info sheet (M)
- [x] T3 Conflict prompt for copy/move (M, after T2 and T5). "Ask" is back, and the Settings > File Copy default applies until a choice is made on the page
- [x] T6 SQL connection form (M, after T5)
- [x] T8 Consistent delete confirmation and undo (M, after T4 and T5)
- [x] T9 Migrate remaining dialogs, one feature at a time (L, after T5)
- [x] T10 Folder and file creation validation (M, after T6)
- [ ] **Checkpoint 2:** three core flows completed by keyboard only; human review (flows pass in Chromium with a simulated file system and database; still to check: packaged macOS and Windows builds, a real SQL server, a screen reader)

## Phase 3: pointer, touch and motion
- [x] T7 Focus, motion and colour tokens (S)
- [x] T12 Panels, sidebar and 900x600 layout (M)
- [x] T11 Buttons, targets and hover-only controls (L, after T7)
- [ ] **Checkpoint 3:** repeat audit measurements; human review (measured in Chromium, results in plan.md; still to check: packaged macOS and Windows builds, a real touch screen, a screen reader)

## Phase 4: deeper work
- [x] T13 Keyboard file trees (L, after T11)
- [x] T14 Cancel long creation jobs (M)
- [ ] **Final:** check in packaged macOS and Windows builds; human review (built and checked in Chromium, results in plan.md; still to check: real files, a real touch screen, a screen reader)
