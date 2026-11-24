# Aristotle UI & UX Overhaul — Quiet Engineering Workbench

**Date:** 2026-11-24  
**Scope:** Full visual system, shell/navigation architecture, daily-driver workflows (Dashboard & Study Desk), and all secondary pages in `apps/web-ui`.

## 1. Aesthetic & Token System

Aristotle adopts a **Quiet Engineering Workbench** aesthetic inspired by Linear, Zed, and Raycast: low-chrome neutral carbon (dark) and crisp alabaster paper (light) surfaces, 1px hairline separation instead of nested card boxes, engineered radii (`8px` panels, `6px` controls/rows, `4px` tags), and strict color discipline where color signals semantic state (mastery, pass-risk, exam provenance, active focus) rather than decoration.

### Core Palette
- **Dark Theme (`[data-theme="dark"]`):**
  - Canvas `#0D0E11` · Rail `#111216` · Pane `#15171C` · Elevated `#1B1E24` · Subtle `#22262E`
  - Hairlines `#23262E` (subtle) / `#323744` (strong)
  - Ink `#F2F4F7` (primary) / `#B4BCC8` (secondary) / `#7A8394` (muted)
  - Primary Accent (Cobalt): `#4C8BF5`
- **Light Theme (`[data-theme="light"]`):**
  - Canvas `#F7F7F5` · Rail `#F1F1EE` · Pane `#FFFFFF` · Elevated `#F4F4F2` · Subtle `#EBECEF`
  - Hairlines `#E4E5E9` (subtle) / `#CBCED6` (strong)
  - Ink `#121418` (primary) / `#424854` (secondary) / `#6B7280` (muted)
  - Primary Accent (Studio Blue): `#2563EB`
- **Semantic Status:** Mineral Jade `#2FB380` (Solid / Past Exam), Warm Ochre `#E09F3E` (Shaky / Pass-Risk / Triage), Cerulean `#5BA8DF` (Exposed), Periwinkle `#6E85F7` (Exam-Ready), Muted Iris `#9D86E8` (Synthetic Practice), Calm Coral `#E05A5A` (destructive actions).

### Typography (100% Local, Zero CDN)
- **UI & Prose:** `@fontsource-variable/geist` (`Geist Variable`) with tabular numbers (`tabular-nums`) for metrics.
- **Monospace:** `@fontsource-variable/jetbrains-mono` (`JetBrains Mono Variable`) strictly for course codes, timers, percentages, file paths, and code.
- **Hierarchy:** `20px–22px` page title (no tracked all-caps eyebrow labels), `13.5px–14px` body/rows, `12px–13px` controls, `14.5px / 1.65` editorial reading cadence for tutor messages (`max-w-[68ch]`).

## 2. Shell, Collapsible Rail & Command Palette

- **Collapsible Left Rail (`AppShell.tsx`):** `228px` expanded / `56px` collapsed (persisted in `localStorage`), with slide-over drawer on mobile/tablet (`< 768px`).
- **Auto-Compact on Study Desk:** Automatically collapses to the `56px` icon rail on `/sessions/:sessionId` and removes `max-w` container constraints so Study Desk occupies `100%` edge-to-edge viewport width and height.
- **Active Session Resume & Quick Course Jump:** Expanded rail surfaces live `Active`/`Paused` sessions (`GET /api/v1/sessions`) and active quartile courses for 1-click navigation.
- **Command Palette (`Ctrl+K` / `Cmd+K`):** Keyboard-first jump across routes, courses, exams, active sessions, theme toggle, and quick actions.
- **Shared Modal Shell (`ModalShell.tsx`):** Unified backdrop blur, `Escape`-to-close, click-outside dismissal, and crisp focus rings across `QuartileFormModal`, `CourseFormModal`, `Add Exam`, and `CatchUpTriageModal`.

## 3. Daily-Driver Workflows

### Dashboard (`DashboardPage.tsx`)
- Compact header with active quartile context + `New Quartile` / `Add Course` actions.
- Unified 4-metric tabular KPI bar (`This Week`, `Quartile Total`, `Focus Rhythm`, `Concept Mastery`).
- Conditional single-row Active Session resume strip and Calm Triage callout.
- **2-Column Workbench Grid:**
  - **Primary Column (~65%):** Unified **Today's Focus Queue** with segmented filter tabs (`All` default so every item is immediately scannable, plus `Lectures`, `Assignments`, `Exams`, `Due Recalls`), single-item Top Catch-Up ochre accent bar, and streamlined Exam Readiness & Quartile Forecast rows.
  - **Right Rail (~35%):** `StreakFreezeWidget` with `15-Min Minimum Viable Win`, compact Active Courses index, and streamlined `WeeklyQuestsCard`.

### Study Desk (`StudyDeskPage.tsx`)
- Full-bleed `h-screen` split workspace (resizable `35%–70%`) with minimal chrome:
  - Single `44px` full-width `SessionTopBar` (Back, Course, Mode/Hint Tier, Stage select, Live dot, tabular focus timer, Pause/Resume, Agenda toggle, `End & Wrap Up`).
  - Slim left pane tabs (`PDF Slides`, `Exam Paper`, `Whiteboard`, `Code`) + compact single-row toolbars maximizing canvas height.
  - Card-free editorial tutor stream on clean pane surface with generous KaTeX/code spacing, subtle student bubbles, collapsible reasoning/tool traces, and an auto-growing composer with attachment tray and `Enter` / `Shift+Enter` hint.

## 4. Secondary Pages & Safety Polish

- **Courses & Course Detail:** Inline delete confirmation on `CoursesPage`; compact drag-and-drop materials strip (collapsible file tray + always-mounted file input) on `CourseDetailPage` so tabs stay above the fold; explicit labels on all inline form fields; sharper 8px Skill Tree concept cards & inspector drawer.
- **Exams & Exam Detail:** Scannable exam list with slim 4px readiness tracks; organized Exam Detail blueprint with unmistakable `Past Exam` vs `Synthetic Practice` provenance styling, tidy Cheat Sheet preview, and labeled Post-Mortem grading rows.
- **Catch-Up, Aha!, Archive, Profile:** Explicitly labeled Catch-Up form and flat hairline triage rows; editorial Aha! breakthrough cards; crisp read-only Archive rows (zero mutation controls); sticky in-page section jump rail on `LearnerProfilePage` keeping `TU/e Calendar Sync (.ics)` and all profile sections immediately visible and accessible.
