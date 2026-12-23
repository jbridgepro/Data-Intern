# Micro-interaction improvements: task list

Details, acceptance criteria and evidence: [plan.md](plan.md). Phase 1 is built; waiting for review.

## Phase 1: stop losing data and misreporting
- [x] T1 Safe shortcuts: Ctrl/Cmd+C copies, B only toggles the sidebar, search text persists (S)
- [x] T2 Truthful copy/move result, and a non-destructive default conflict mode (S)
- [x] T4 Working toasts (S)
- [ ] **Checkpoint 1:** no path reports success on failure; human review (built and checked in Chromium with a simulated file system; still to check: packaged macOS and Windows builds)

## Phase 2: dialogs and forms
- [ ] T5 Dialog primitive, used by the tool info sheet (M)
- [ ] T3 Conflict prompt for copy/move (M, after T2 and T5). Restore the "Ask" option, and make the Settings > File Copy default apply (nothing reads it today)
- [ ] T6 SQL connection form (M, after T5)
- [ ] T8 Consistent delete confirmation and undo (M, after T4 and T5)
- [ ] T9 Migrate remaining dialogs, one feature at a time (L, after T5)
- [ ] T10 Folder and file creation validation (M, after T6)
- [ ] **Checkpoint 2:** three core flows completed by keyboard only; human review

## Phase 3: pointer, touch and motion
- [ ] T7 Focus, motion and colour tokens (S)
- [ ] T12 Panels, sidebar and 900x600 layout (M)
- [ ] T11 Buttons, targets and hover-only controls (L, after T7)
- [ ] **Checkpoint 3:** repeat audit measurements; human review

## Phase 4: deeper work
- [ ] T13 Keyboard file trees (L, after T11)
- [ ] T14 Cancel long creation jobs (M)
- [ ] **Final:** check in packaged macOS and Windows builds
