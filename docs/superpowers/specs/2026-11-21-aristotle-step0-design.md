# Aristotle — Step 0 Product, Pedagogical & Architecture Specification

**Status:** Approved Step 0 Specification (Ready for Step 1 Build Planning)  
**Date:** 2026-11-21  
**Target User:** TU/e (Eindhoven University of Technology) Computer Science & Engineering (CSE) Bachelor Student  
**Target Environment:** Local-first on Fedora Linux (KDE Plasma Wayland, laptop), browser-based UI (`localhost`, optionally LAN/Tailscale-accessible later for tablet stylus input)  
**AI Runtime Requirement:** Powered by **Google Antigravity** (isolated session per tutoring appointment)

---

## 1. Purpose & Step 0 → Step 1 Handoff Boundary

This document is the **authoritative Step 0 specification** for **Aristotle** — a local-first private tutoring, quartile orchestration, exam preparation, and motivation platform engineered for a TU/e CSE bachelor student.

### What Step 0 Defines (Locked Requirements)
- The learner profile, pedagogical model, anti-spoiler guardrails, and mastery verification rules.
- The TU/e academic domain model, quartile workflow, intake channels, and end-of-session capture loop.
- The isolated tutoring session lifecycle and multi-pane CSE Study Desk capabilities.
- The exam prep engine, logging/analytics model, and motivation / anti-spiral system.
- The 7-unit modular system architecture, Antigravity ACP runtime contract, `aristotle-mcp` tool contract, reliability/security safeguards, 4-phase vertical delivery roadmap, and verification gates.

### What Step 1 (Implementation Planning Agent) Must Produce
Step 1 owns all engineering build-plan decisions within these locked contracts:
- Concrete technology stack selection (frontend framework, backend language/runtime, PDF renderer, whiteboard canvas library, code editor, local sandbox runner).
- Exact SQLite DDL schema, migration strategy, API endpoints, WebSocket protocol, and `aristotle-mcp` JSON schemas.
- UI layout/wireframes and design system details.
- File-by-file module structure and step-by-step build tasks organized across Phases 1–4.
- Preflight setup plan for installing and authenticating the official Antigravity CLI/ACP runtime (`agy`) on the student's Fedora machine (note: `agy` is not currently installed on `$PATH`).

### Explicit Non-Goals (YAGNI Boundaries)
- **Single-user personal system only:** No multi-user accounts, cloud hosting, billing, social leaderboards, or multi-tenant permissions. (Only an optional local access PIN/token in Phase 4 if the student opts into LAN/Tailscale tablet access.)
- **No voice tutoring in v1:** Interaction is strictly visual + text + PDF/slides + whiteboard + code workspace (voice may be considered as a future extension outside Phases 1–4).
- **No TU/e portal credential scraping or Canvas PATs:** Never automate login or scrape authenticated Canvas/Osiris portals.

---

## 2. Learner Profile & Core Design Invariants

### Learner Profile
- **Bottom-up, piece-by-piece learner:** Struggles with top-down university lectures that dump abstract definitions, theorems, and notation before building intuition. Grasps even difficult CSE material deeply once broken into small, concrete, sequentially linked building blocks.
- **Driven by self-discovery ("Aha!" dopamine):** Experiences massive motivation, confidence, and retention when guided to deduce a concept, proof step, or bug fix *himself* rather than being lectured passively or handed answers.
- **Responds strongly to private tutoring structure:** Needs real, bounded tutoring sessions with an attentive tutor who checks understanding rigorously, tracks everything across the quartile, and refuses to cave when the student is tired and tempted to ask for homework solutions.
- **High-risk failure modes to engineer against:**
  1. Falling behind by a few days and entering a guilt/overwhelm spiral.
  2. Believing passive slide reading equals understanding, then blanking on exams.
  3. Letting deadlines, exam scope announcements, or skipped topics fall through the cracks.
  4. Asking an AI for answers on graded assignments under deadline pressure.
  5. Losing streak momentum from one rough/sick day and quitting the system entirely.

### Seven Non-Negotiable System Invariants
1. **Concrete before abstract:** Never introduce formal definitions, dense proofs, or abstract notation before concrete intuition and a tiny worked example.
2. **Discovery over dumping:** Always prefer a well-calibrated leading question over giving away the punchline.
3. **Never trust self-reported understanding:** `"Yeah, I get it"` never advances mastery; only demonstrated comprehension does.
4. **Hard anti-spoiler guardrails on graded work:** Homework coaching mode refuses to produce copy-pasteable graded solutions even under explicit student pressure.
5. **True session isolation with structured continuity:** Every tutoring appointment runs in a fresh Antigravity session backed by a compact structured **Session Dossier** and typed MCP tools — never unbounded multi-week chat history.
6. **Nothing evaporates:** Every lecture, slide deck, assignment, exam rule, skipped topic, breakthrough, and minute studied is persisted reliably in SQLite.
7. **Zero-guilt recovery:** Falling behind triggers calm triage and low-friction re-entry, never shaming or broken-streak despair.

---

## 3. Pedagogical Engine & Personal Learner Model

### 3.1 The 5-Step Bottom-Up Atomic Concept Ladder
Every lecture or topic is decomposed into small, ordered **atomic concepts** (each teachable in roughly 5–12 minutes). For each concept, Aristotle follows this sequence:

1. **Concrete Intuition / Analogy:** Ground the idea in an everyday or visual mental model with zero unexplained jargon.
2. **Tiny Worked Example:** Walk through the smallest non-trivial instance (e.g., an $n = 3$ truth table, a 3-node graph, a 4-line memory trace).
3. **Guided Discovery Nudge:** Pose a calibrated micro-question so the student deduces the underlying rule, invariant, next proof step, or edge case himself.
4. **Professor-Aligned Formalization:** Only *after* the intuition clicks, bridge the student's discovery to the exact notation, definition, and theorem on the TU/e lecture slides — citing exact slide pages (e.g., `[Lecture 4, p.12]`).
5. **Big-Picture Synthesis:** Explicitly connect this newly solidified brick to prior concepts and the overarching lecture/course goal.

**Pacing Rules:**
- **One atomic step per turn:** Keep tutor responses focused, scannable, and interactive; never output multi-page textbook walls unless the student explicitly requests a reference summary.
- **Professor-notation fidelity:** Always prefer the notation and definitions used in the student's uploaded TU/e slides; explicitly flag whenever Aristotle introduces an auxiliary analogy or notation not present in the slides.

### 3.2 Explicit Session Modes
Every tutoring session operates in an explicit, app-enforced mode (visible in the UI header and enforced in the Session Dossier + MCP tool allowlist):

| Mode | Primary Goal | Tutor Behavior | Hint / Solution Policy |
| :--- | :--- | :--- | :--- |
| `Lecture Learning` | Master new lecture concepts bottom-up | Full 5-step Concept Ladder + slide sync + mastery verification | Full Socratic scaffolding; can explain freely after guided attempt |
| `Assignment Coach` | Help the student unblock graded exercises/labs without violating TU/e academic integrity | Requires student attempt first; diagnoses misconceptions; enforces 5-tier Hint Ladder | **Strict Anti-Spoiler:** Never writes complete graded solutions, proofs, or code |
| `Exam Prep — Coached` | Build exam problem-solving skill on past/synthetic exam questions | Socratic breakdown of exam problems + strategy/pacing coaching | Graduated hints allowed; tracks mistake root causes |
| `Exam Prep — Timed Simulation` | Build real exam stamina, recall under pressure, and time management | Acts as exam proctor until submission; then runs full grading & Error Post-Mortem | **Hints Locked:** All hint/walkthrough tools disabled until timer ends or student submits |
| `Low-Energy 15-Min Win` | Break procrastination/overwhelm with a guaranteed small victory | Skips heavy warm-ups; picks 1 tiny high-yield concept or 2 quick recalls; celebrates completion | Gentle pacing, tiny steps, capped at ~15 minutes |
| `Catch-Up Triage` | Recover calmly after missed days/lectures | Reviews Catch-Up Ledger with student; ranks Critical vs Important vs Skippable; schedules micro-sessions | Planning & triage focus, immediately transitions into first mini-win if desired |

### 3.3 Strict Anti-Spoiler Homework Guardrails (`Assignment Coach`)
Anti-spoiler behavior is enforced at the **application + prompt + tool boundary** (not left to casual prompting):

1. **Mandatory Attempt Gate:** Before giving any hint on a homework exercise, Aristotle requires a concrete attempt from the student (written reasoning, partial proof, whiteboard sketch, or code + error/trace). If the student has not started, Aristotle asks only a Tier-0 orienting question (*"What are the inputs/givens and what are we trying to show?"*).
2. **5-Tier Hint Ladder (Explicitly Tracked per Problem):**
   - **Tier 0 — Problem Framing:** Restate constraints, definitions, and target output in plain language.
   - **Tier 1 — Concept Pointer:** Name the relevant concept(s) and exact slide/page reference to review.
   - **Tier 2 — Diagnostic Question:** Point at the specific step/line where the student's reasoning stalls or breaks and ask a targeted question.
   - **Tier 3 — Analogous Mini-Problem:** Solve or walk through a *structurally similar but distinct* tiny toy problem so the student transfers the insight back to the real homework problem.
   - **Tier 4 — Structural Skeleton:** Provide a high-level outline or proof/algorithm skeleton with the core reasoning/logic intentionally left blank for the student to fill in.
   - **Hard Ceiling:** Never cross Tier 4 for active graded assignments. Never emit copy-pasteable final answers, full graded proofs, or drop-in assignment code — even if the student begs, claims a deadline emergency, or asks Aristotle to "just show me so I can learn from it."
3. **Sycophancy Resistance Protocol:** If the student pushes for the full answer, Aristotle stays warm and empathetic (never preachy), briefly reminds them why discovering it preserves both their learning and TU/e academic integrity, and offers an easier micro-step or Tier-3 toy analogy instead.

### 3.4 Real Mastery Verification Gate & 5-State Mastery Model
Every atomic `ConceptNode` holds a verified mastery state:

1. **`Untouched`:** Scheduled or extracted from slides, not yet studied.
2. **`Exposed`:** Introduced in a session, intuition discussed, but not yet independently demonstrated.
3. **`Shaky`:** Student attempted verification or practice with partial success, heavy hints, or lingering errors.
4. **`Solid`:** Student passed an active **Mastery Verification Check** within a learning session without being fed the answer.
5. **`Exam-Ready`:** Student passed **cold cross-session retrieval** (at least 48 hours after initial learning) *or* solved an unassisted exam-level transfer problem involving this concept.

**Required Verification Techniques (for `Exposed`/`Shaky` → `Solid`):**
- **Feynman Teach-Back:** Student explains the concept and *why* it works in plain language without reading off the slide.
- **Mini-Twist Transfer:** Apply the concept to a slightly altered input, edge case, or reversed direction.
- **Spot the Flaw / Bug:** Aristotle presents a plausible-looking proof step, trace, or code snippet containing a subtle classic mistake; the student identifies and explains the flaw.

**Spaced-Retrieval Decay:**
- Concepts marked `Solid` or `Exam-Ready` carry a `last_verified_at` timestamp and review interval (Phase 1 simple interval rules; Phase 4 full FSRS/SM-2 scheduling).
- Concepts approaching decay surface automatically as 1–2 quick warm-up checks at the start of future sessions and show a subtle *"Needs Refresh"* indicator on the course Skill Tree.

### 3.5 Persistent Personal Learner Model
Aristotle maintains a structured, inspectable **Personal Learner Model** (editable by the student, updated by Aristotle via MCP tools at session wrap-up):
- **Effective Explanation Patterns:** Analogies, visual representations, and framings that reliably produce "aha!" moments (e.g., *"small concrete state tables before loop invariants"*, *"box-and-pointer memory drawings for recursion/references"*).
- **Ineffective Patterns to Avoid:** Approaches that repeatedly caused confusion (e.g., *"introducing set-builder notation without a 3-element example first"*).
- **Recurring Blind Spots:** Tracked per domain/course (e.g., *"forgets base case in structural induction"*, *"off-by-one boundary conditions"*, *"confuses necessary vs sufficient implication"*).
- **Pacing & Calibration Profile:** Typical comfortable step size, average focused session length before fatigue, optimal warm-up length.

---

## 4. TU/e Academic & Quartile Domain Model

### 4.1 Academic Hierarchy
Aristotle models TU/e's exact academic rhythm:
- **`AcademicYear`** (e.g., `2026-2027`)
  - **`Quartile`** (`Q1`, `Q2`, `Q3`, `Q4`) — standard 8 lecture weeks + 2 exam weeks + configurable resit window, with start/end dates and current-week indicator.
    - **`Course`** — course code (e.g., `2IT60`, `2IP90`, `2IL50`), title, ECTS (typically 5 ECTS), color/tag, and **Course Archetype**:
      - `Math / Theory` (proofs, logic, calculus, algorithms, automata — emphasizes LaTeX + whiteboard)
      - `Programming / Systems` (code, OS, architecture, databases — emphasizes code workspace + traces)
      - `Hybrid` (both theory and coding)
      - `DBL Group Project` (Design-Based Learning — lighter milestone/deliverable/meeting-prep workflow without forcing lecture decks)

### 4.2 TU/e Grading & Pass-Rule Engine
Each `Course` stores structured grading rules so Aristotle prioritizes what actually determines passing:
- **Assessment Components:** Name, category (`Weekly Quiz`, `Homework`, `Lab`, `Midterm`, `Final Exam`, `DBL Deliverable`), weight %, optional drop-lowest-$k$ rule (e.g., *"best 8 of 10"*), current recorded grades.
- **Hard Pass Thresholds:** Explicit rules such as *"Final exam grade must be ≥ 5.0 regardless of homework average"* or *"Minimum 5.5 overall weighted average."*
- **Resit Tracking:** Records resit date, scope, and triggers an automatic resit prep track if needed.
- **Pass-Risk Surfacing:** If a student's homework average is high while verified exam-level mastery is weak on a course with a hard final-exam floor, Aristotle proactively flags the gap and shifts study recommendations toward exam-style cold practice.

### 4.3 Core Domain Entities
Step 1 will normalize these into SQLite tables with foreign keys and timestamps:

| Entity | Core Responsibilities & Key Attributes |
| :--- | :--- |
| `Quartile` | Year, quartile number (`Q1`–`Q4`), start/end dates, exam-week dates, status (`Active`, `Upcoming`, `Archived`) |
| `Course` | Quartile link, TU/e code, name, ECTS, archetype, grading/pass rules JSON, target grade |
| `Lecture` | Course link, week number, scheduled datetime, title, attendance/completion status (`Planned`, `Attended`, `Missed`, `Studied`, `Partially Studied`), slide coverage range |
| `MaterialAsset` | Course/Lecture/Exam link, kind (`Slides`, `Notes`, `Tutorial`, `PastExam`, `AnswerModel`, `FormulaSheet`, `CodeStarter`, `Syllabus`), local file path, page count, SHA-256 hash, extracted outline/text index |
| `ConceptNode` | Course/Lecture link, title, short summary, source slide page range, mastery state (`Untouched`..`Exam-Ready`), `last_verified_at`, next review date, exam-yield weight, prerequisite links (`ConceptEdge` DAG) |
| `Assignment` | Course link, title, due datetime, weight %, platform (`Canvas`, `Ans`, `CodeGrade`, `Momotor`, `GitLab`, `Other`), linked concepts, status (`NotStarted`, `InProgress`, `Blocked`, `Submitted`, `Missed`), hint-tier history |
| `Exam` | Course link, kind (`Midterm`, `Final`, `Resit`, `Quiz`), exam datetime, duration (minutes), allowed aids (`ClosedBook`, `FormulaSheet`, `OpenBook`, `Laptop`), format tags, covered lectures/concepts, pass threshold, ramp-up lead days, readiness score |
| `ExamAttempt` | Exam link, provenance (`PastExam` vs `Synthetic`), mode (`TimedSimulation` vs `CoachedWalkthrough`), time spent, score/rubric breakdown, per-question error tags (`ConceptGap`, `CarelessSlip`, `MisreadQuestion`, `TimePressure`, `ProofNotationGap`) |
| `DblMilestone` | Course link (for DBL courses), milestone title, due datetime, personal owned deliverables, team dependencies/blockers, status, meeting prep notes |
| `StudySession` | Course link, mode, energy level, status (`Active`, `Paused`, `Completed`, `Abandoned`), start/end timestamps, active focus seconds, ACP session ID, linked lectures/assignments/exams, session agenda, generated Markdown note path |
| `SessionTurn` | Session link, sequence number, role (`student`, `tutor`, `system`), content, attachments (slide crop / whiteboard PNG / code snapshot), timestamp |
| `TimeLogSlice` | Session link, course link, activity type (`Lecture`, `Assignment`, `ExamPrep`, `CatchUp`, `DblPrep`), start/end timestamps, active seconds (excluding AFK pauses), manual-edit flag |
| `MasteryCheckEvent` | ConceptNode link, session link, method (`TeachBack`, `MiniTwist`, `SpotFlaw`, `ColdRecall`, `ExamQuestion`), outcome (`Pass`, `Partial`, `Fail`), previous/new state, evidence note |
| `AhaEntry` | Course/Concept/Session link, timestamp, student's breakthrough in their own words, what analogy/trigger made it click, Markdown export reference |
| `CatchUpItem` | Course link, kind (`MissedLecture`, `UnfinishedSlides`, `DeferredAssignment`, `FailedCheck`, `UnreviewedExamMistake`), reference ID, triage tier (`Critical`, `Important`, `Skippable`), estimated minutes, status (`Open`, `Scheduled`, `Resolved`, `Dismissed`) |
| `StreakLedger` | Date, active study minutes, daily goal met (`bool`), freeze token used (`bool`), freeze tokens balance, earned XP/quests |
| `LearnerProfile` | Singleton JSON/table storing effective explanation styles, patterns to avoid, recurring blind spots, pacing preferences, quiet hours, notification preferences |

### 4.4 The Rolling Daily Pipeline ("Today's Study Queue")
Aristotle turns quartile data into a single flowing daily plan instead of forcing the student to decide what to study from scratch:
1. **Today's Lectures:** Any lecture scheduled today (or attended today) with uploaded slides gets a recommended `Lecture Learning` session.
2. **Urgent Assignments & DBL Deliverables:** Upcoming deadlines within their prep window appear with an `Assignment Coach` entry (only invoked when the student actually needs help or wants a conceptual check).
3. **Scheduled Exam-Prep Blocks:** Automatically injected once an exam enters its ramp-up window (coexisting on the same day as lectures or scheduled on lighter days, dynamically balanced by workload).
4. **Spaced Cold-Recall Nudges:** 2–4 concepts due for refresh, bundled into session warm-ups or a 5-minute quick recall block.
5. **Top Catch-Up Item:** The single highest-leverage `Critical` item from the Catch-Up Ledger (never dumping the entire backlog onto the home screen at once).

### 4.5 Mandatory End-of-Session Intake Ritual ("Nothing Evaporates")
Before closing any completed session, Aristotle runs a concise structured check-in:
- *"Before we wrap up: did the lecturer or Canvas mention anything new for this course — shifted deadlines, exam scope hints, newly posted exercises, or anything we didn't finish today?"*
- Anything the student mentions is presented as a quick structured confirmation card (e.g., *"Add Midterm 1: Week 5 Thu 13:30, Covers Lectures 1–4, Closed Book?"*) and persisted immediately to SQLite via `aristotle-mcp`.
- Any planned slides or concepts not reached during the session are automatically logged into the `CatchUpItem` ledger with zero guilt.

### 4.6 Material & Schedule Intake Channels
- **Phase 1 (Core — 100% Independent of TU/e Portals):**
  - Drag-and-drop upload for PDFs (slides, notes, past exams, answer models), bulk ZIP drops, screenshots, and code files.
  - Fast structured forms for quartile setup, courses, grading rules, lectures, assignments, and exams.
  - Natural conversational capture inside sessions via `aristotle-mcp` (with explicit confirmation before mutating schedules/exams).
- **Phase 4 (Optional Read-Only Connectors):**
  - **Explicit TU/e Constraint:** TU/e disables student-generated Canvas Personal Access Tokens (PATs). **Step 1 must NOT assume or depend on Canvas PAT API authentication.**
  - Supported read-only sync connectors:
    1. **Canvas Calendar `.ics` Feed:** Standard private calendar feed URL available to every student in Canvas Calendar → imports/updates assignment, quiz, and course due dates.
    2. **MyTimetable (TimeEdit) `.ics` Feed:** Imports/updates scheduled lectures, tutorials, rooms, and exam timeslots.
  - **Conflict Safety:** Every sync presents a **diff preview** (new/changed/removed events); manual student edits and notes are never silently overwritten.

---

## 5. Isolated Tutoring Sessions & CSE Study Desk

### 5.1 True Session Isolation & The Compact Session Dossier
Each tutoring session spawns a **fresh Antigravity ACP conversation** so context remains sharp, focused, and free of cross-course bleed.

At session launch, `api-server` deterministically builds a compact **Session Dossier** (strictly bounded in size) injected as the session's structured context:
1. **Session Metadata & Mode Contract:** Course identity, archetype, active session mode, energy level, target duration, and exact behavioral/guardrail rules for that mode.
2. **Personal Learner Model Slice:** Relevant explanation preferences, patterns to avoid, and recurring blind spots for this course/archetype.
3. **Target Material Outline:** Metadata and outline/table-of-contents of today's lecture slides, assignment prompt, or exam blueprint (NOT the raw full text of a 100-page PDF — individual pages/crops are fetched on demand via MCP).
4. **Mastery & Prerequisite Snapshot:** Current mastery states of target concepts, prerequisite concepts, and 1–3 due cold-recall concepts.
5. **Open Course Context:** Upcoming deadlines/exams within 14 days and top open catch-up items for this course.

### 5.2 The 6-Stage Real-Tutor Session Lifecycle
Every session tracks an explicit stage state machine in `api-server`:

```mermaid
stateDiagram-v2
    [*] --> Setup
    Setup --> WarmUp: Launch ACP Session + Dossier
    Setup --> CoreWork: Low-Energy 15-Min Win (skip heavy warm-up)
    WarmUp --> CoreWork: Agenda Agreed + Recall Done
    CoreWork --> MasteryGate: Target Concepts Covered
    MasteryGate --> CoreWork: Verification Failed (re-scaffold)
    MasteryGate --> NewsIntake: Verification Passed
    CoreWork --> NewsIntake: Time Up / Student Stops Early
    NewsIntake --> WrapUp: New Info & Unfinished Items Logged
    WrapUp --> [*]: Time Finalized + Markdown Exported + Next Step Suggested
```

- **Pause / Resume:** The student can pause a session at any time (stops the focus timer cleanly) and resume it later without losing conversation state or progress.
- **Early Exit Safety:** Even if the student ends a session early due to fatigue or class starting, Aristotle executes an abbreviated Wrap-Up so active minutes, partial progress, and remaining slides are safely logged.

### 5.3 Multi-Pane CSE Study Desk (Web UI)
Designed for desktop/laptop study first, with responsive touch/stylus ergonomics on the whiteboard pane:

- **Left Workspace Pane (Tabbed / Resizable Split):**
  1. **PDF / Slide Viewer:** Renders lecture slides, tutorials, or past exams with zoom, page jump, slide bookmarks, and page sync with Aristotle. Includes **"Ask About This Page"** and **"Crop Region → Send to Tutor"** actions that send crisp rendered page/crop images to Aristotle so diagrams, graphs, circuits, and math equations are interpreted visually (never relying solely on brittle PDF text extraction).
  2. **Drawable Whiteboard / Scratchpad:** Mouse- and stylus-friendly infinite/paged canvas for sketching trees, graphs, automata, state diagrams, circuits, memory layouts, and handwritten proofs. Includes **"Show Aristotle My Sketch"** (exports PNG snapshot directly into the current turn for multimodal critique) and saves snapshots alongside the session transcript.
  3. **Code & Exercise Workspace:** Syntax-highlighted code editor with language templates relevant to TU/e CSE (Python, Java, C, C++, SQL, configurable per course) + local sandboxed execution (stdout, stderr, exit code, runtime). Aristotle can read the student's current code/output via MCP to coach debugging without writing graded solutions in `Assignment Coach` mode.
- **Right Tutor Panel:**
  - Rich streaming chat supporting **LaTeX math rendering**, **syntax-highlighted code blocks**, **inline Mermaid/SVG diagrams**, and clickable **slide page citations** (clicking `[p.14]` jumps the left PDF viewer straight to page 14).
  - Persistent top status bar displaying: **Course Badge**, **Active Mode Badge** (e.g., `Assignment Coach — Hint Tier 1/4`), **Live Idle-Aware Focus Timer** (auto-pauses after configurable inactivity, e.g., 5 minutes, with one-click resume), and **Session Stage Indicator**.
  - Collapsible **Session Agenda & Atomic Concept Checklist** updating in real time as concepts advance from `Untouched` → `Exposed` → `Solid`.

---

## 6. Exam Prep Engine

### 6.1 Auto-Scheduled Exam Ramp-Up
- Recording any `Exam` (midterm, final, or resit) automatically creates a separate **Exam Prep Track** starting $N$ days prior (smart defaults: e.g., 7 days for midterms, 14 days for finals, adjustable per exam).
- Exam prep sessions are scheduled as distinct sessions (either on dedicated days or paired alongside lighter lecture days) and build directly on the student's verified Mastery Map rather than re-teaching already-solid fundamentals from scratch.

### 6.2 Exam Blueprint Model
Each exam captures:
- Exact covered lectures and linked `ConceptNode` set.
- Question formats (formal proofs, multiple choice, algorithm design, paper coding, short conceptual questions).
- Duration, point distribution, allowed aids (`Closed Book`, `Formula Sheet`, `Open Book`), and hard pass threshold.

### 6.3 Past Exam Vault & Pattern Mapping
- Students upload real TU/e past exams (PDFs) and optional answer models.
- Aristotle parses/maps past exam questions to course `ConceptNode`s, surfacing:
  - **Topic Frequency & Point Yield:** Which concepts appear on almost every exam and carry the heaviest point weight.
  - **Priority Drill Queue:** Automatically targets concepts that are **High Exam Yield + Low Mastery (`Untouched`/`Shaky`)** first.

### 6.4 Synthetic Mock Exam Generator
- When past exams are unavailable, outdated, or already exhausted, Aristotle generates realistic TU/e-style practice exams grounded strictly in the student's uploaded lecture slides, tutorials, and exam blueprint.
- **Strict Provenance Labeling:** Every question and exam paper is unmistakably badged as either `Past Exam (Source: <filename>)` or `Synthetic Practice (Grounded in Lectures X–Y)`.
- Configurable by scope (full exam or weak-spot mini-mock), difficulty, and time limit.

### 6.5 Execution Modes & Error Post-Mortem
- **`Timed Simulation`:** Enforces a real countdown clock and server-side tool restrictions in `aristotle-mcp` until the student submits or time expires:
  - All hint/coaching tools are disabled.
  - Slide/material access strictly obeys the exam's `allowed_aids` setting (`ClosedBook` → all slide/note read tools disabled; `FormulaSheet` → read access limited strictly to the course's designated `FormulaSheet` asset; `OpenBook` → course materials accessible).
- **`Coached Walkthrough`:** Works through past/synthetic exam questions step-by-step using Socratic discovery and exam-technique coaching.
- **Structured Error Post-Mortem:** After every graded/reviewed exam attempt, every missed or partial question is classified into one or more root causes:
  - `Concept Gap` → downgrades linked `ConceptNode` to `Shaky` and queues targeted bottom-up review.
  - `Proof / Notation Structure` → logs targeted writing/formalization drill.
  - `Misread Question` / `Careless Slip` / `Time Pressure` → logged into the Personal Learner Model as exam-strategy warnings for future simulations.

---

## 7. Logging, Analytics, Motivation & Anti-Spiral System

### 7.1 Honest Idle-Aware Time & Activity Logging
- Logs active study time across every dimension: per session, per course, per activity type (`Lecture`, `Assignment`, `Exam Prep`, `Catch-Up`, `DBL Prep`), per day, per week, and across the entire quartile.
- **Idle-Aware Accuracy:** Focus timer automatically pauses after configurable inactivity (default 5 minutes with no typing, scrolling, drawing, or code runs) so logged hours reflect real effort rather than an open browser tab left overnight.
- Allows transparent manual time adjustments (e.g., for offline reading/lectures) marked clearly as `Manual Entry`.

### 7.2 Transparent Missed / Skipped / Catch-Up Ledger
- Automatically tracks missed lectures, unfinished slide ranges, skipped mastery checks, deferred assignments, and unresolved exam-attempt mistakes.
- Presented calmly with estimated recovery minutes and triage tags — never hidden, never framed with guilt or red-alarm panic.

### 7.3 Visual Course Skill Tree (Mastery Map)
- Interactive per-course directed graph of `ConceptNode`s organized by week/lecture and prerequisite edges.
- Visual states (`Untouched`, `Exposed`, `Shaky`, `Solid`, `Exam-Ready`) plus subtle decay halos when a previously solid concept is due for a quick refresh.
- Clicking any node opens its slide citations, past mastery checks, Aha! entries, and a one-click **"Study / Refresh This Node"** session launcher.

### 7.4 "Aha! Journal" (Self-Discovery Trophy Shelf)
- Whenever the student independently deduces a pattern, proof step, or bug fix during a session, Aristotle captures an **Aha! Entry** (via MCP tool, optionally refined by the student): course, concept, date, what clicked, and the student's own intuitive phrasing.
- Searchable inside the web UI and automatically mirrored as clean local Markdown files — serving both as rapid pre-exam intuition refreshers and concrete motivational proof of intellectual growth.

### 7.5 Streaks with Grace / Freeze Days
- Tracks daily consistency streaks based on meeting a realistic configurable minimum daily threshold (e.g., 15 active minutes *or* completing 1 `15-Min Win` session).
- **Grace / Freeze Tokens:** Studying consistently earns freeze tokens (e.g., 1 freeze token earned per 5 active days, capped at 2 stored). Missing a day automatically consumes a freeze token if available so one bad/sick/exam-exhausted day never wipes a streak and triggers a quit spiral.

### 7.6 Exam-Readiness Meter & Quartile Forecast
- Computes a transparent, inspectable **Exam-Readiness %** per upcoming exam from explicit components (no black-box number):
  1. **Weighted Concept Mastery Coverage** across all concepts in the exam's blueprint (weighted by exam yield and freshness/recency).
  2. **Cold-Recall & Practice Exam Accuracy** (past exams and timed simulations).
  3. **Pass-Rule Risk Indicator** (e.g., flags if critical prerequisite clusters are still `Untouched`/`Shaky` relative to days remaining and TU/e minimum exam score rules).
- Shows an actionable breakdown: *"64% Ready — 4 high-yield Week 5–6 concepts still Shaky (~2.5h estimated to reach 85%)."*

### 7.7 Guilt-Free Catch-Up Triage & "15-Min Minimum Viable Win"
- When backlog accumulates (e.g., ≥ 3 missed items or ≥ 3 days inactive), Aristotle offers a calm **Catch-Up Triage** flow that ranks open items into:
  - **`Critical`:** Prerequisites for upcoming lectures or high-yield exam topics.
  - **`Important`:** Standard exercises and secondary lecture topics.
  - **`Skippable / Low-Yield`:** Optional depth or low-exam-probability material that can safely be deferred or dropped under time pressure.
- One-click **"15-Min Minimum Viable Win"** button on the dashboard launches an immediate, low-friction micro-session designed purely to break procrastination inertia and restore momentum.

### 7.8 Light Gamification & Proactive Nudges
- **Mastery-Tied Gamification:** Lightweight XP, level progression, course milestones, and weekly quests (e.g., *"Turn 3 Shaky concepts Solid"*, *"Complete 1 Timed Past-Exam Question"*, *"Log 3 Aha! breakthroughs"*).
  - **Anti-Grind Invariant:** XP is awarded *only* for genuine verified learning, honest focus sessions, and completed reviews — never for spamming chat messages.
- **Proactive Fedora Desktop Notifications:** Optional local background scheduler sending native desktop notifications (`notify-send` / D-Bus) for:
  - Scheduled study/exam-prep sessions.
  - Approaching assignment/exam deadlines.
  - Gentle, guilt-free re-entry nudges after configured inactivity (e.g., *"Want a quick 15-min Win on Lecture 4?"*).
  - Respects configurable quiet hours and can be snoozed or muted per course.

---

## 8. System Architecture & Component Contracts

### 8.1 High-Level Architecture

```mermaid
flowchart TB
    UI["1. web-ui (Browser Study Desk, PDF, Whiteboard, Code, Skill Tree, Dashboard)"]
    API["2. api-server (REST/WS, Session Orchestrator, Idle Timer, PDF Renderer, Notifier)"]
    DB["3. domain-store (SQLite WAL + Local Asset Vault + Markdown Exporter + Backups)"]
    RT["4. agent-runtime (AgentRuntimeAdapter -> Primary: agy acp / Future: google-antigravity SDK)"]
    MCP["5. aristotle-mcp (Local Typed MCP Tool Server, Mode-Gated Permissions)"]
    SBX["6. code-sandbox (Jailed Local CSE Code Runner: CPU/RAM/Timeout, No Network)"]
    TUE["7. tue-connectors [Phase 4] (Read-Only Canvas .ics & MyTimetable .ics Importers)"]

    UI <-->|"HTTP + WebSocket (Streaming Tokens, Events, Timers)"| API
    API <--> DB
    API <-->|"Spawn / Stream Isolated Session"| RT
    RT <-->|"MCP Protocol (Scoped per Session)"| MCP
    MCP <-->|"Validated State Reads & Writes"| DB
    MCP -->|"On-Demand Slide Page/Crop Images"| API
    API <--> SBX
    TUE -->|"Diff Preview Import"| API
```

### 8.2 The 7 Modular Units (Isolation & Clear Boundaries)
Each unit must be independently understandable and testable via a clean interface:

1. **`web-ui`:** Pure presentation and interactive study desk client. Communicates solely with `api-server` over typed REST + WebSocket APIs. Never touches SQLite or spawns agent processes directly.
2. **`api-server`:** Orchestrates session lifecycles, assembles Session Dossiers, manages idle-aware timers, renders PDF pages/crops to images on demand, persists assets, and drives desktop notifications.
3. **`domain-store`:** Owns SQLite (WAL mode) schema, repositories, deterministic calculations (mastery transitions, TU/e pass rules, exam readiness, streak/grace math, catch-up triage), deterministic Markdown exports (session notes, Aha! Journal, cheat sheets), and automated rolling local backups.
4. **`agent-runtime`:** Encapsulates all communication with Antigravity behind an `AgentRuntimeAdapter` interface (`checkAuth()`, `startSession(dossier, mcpConfig)`, `sendTurn(sessionId, text, attachments)`, `streamEvents(sessionId)`, `endSession(sessionId)`).
5. **`aristotle-mcp`:** Exposes strict schema-validated tools to the running Antigravity tutoring session, scoped to the active `sessionId`, `courseId`, and `mode`. Enforces mode-level tool restrictions (e.g., disables hint tools in `Timed Simulation`) and returns clear structured responses.
6. **`code-sandbox`:** Executes student CSE code snippets in an isolated temporary directory with strict CPU, memory, wall-time, process-count, and zero-network limits.
7. **`tue-connectors` (Phase 4):** Stateless `.ics` fetch/parse modules producing normalized candidate events for diff-preview ingestion by `api-server`.

### 8.3 `AgentRuntimeAdapter` & Antigravity Integration Strategy
- **Primary Driver (`AcpAntigravityAdapter`):**
  - Connects to the official Antigravity CLI/ACP runtime (`agy acp`) so Aristotle runs directly on the student's existing Antigravity account/subscription (`oauth-personal`) with zero separate per-token API bill.
  - Spawns one genuinely isolated ACP session per `StudySession`, attaching `aristotle-mcp` with session-scoped context.
  - Supports multimodal attachments (cropped slide PNGs, whiteboard sketch PNGs) and real-time token/tool-call streaming to `web-ui`.
  - **Preflight Check:** Before starting a session, verifies `agy` is installed and authenticated; if unauthenticated, guides the user cleanly through official `agy` login (never scraping or bypassing credentials).
- **Swappable Secondary Driver (`SdkAntigravityAdapter` — Future/Optional):**
  - Cleanly supports the official `google-antigravity` Python SDK (`GEMINI_API_KEY` / Vertex) behind the identical `AgentRuntimeAdapter` interface if the student ever switches auth modes.
- **Test Driver (`MockRuntimeAdapter`):**
  - Deterministic in-memory mock adapter enabling fast offline unit/integration/E2E testing without consuming live Antigravity quota.

### 8.4 `aristotle-mcp` Tool Surface Contract
Tools exposed to each Antigravity tutoring session (all mutations validated against SQLite schemas and audited to the session log):

- **Read Tools (Context-Efficient On-Demand Retrieval):**
  - `get_session_dossier()` — Returns current mode, learner model slice, agenda, and open course context.
  - `get_slide_outline(asset_id)` — Returns slide titles/page index without dumping full deck text.
  - `read_slide_page(asset_id, page_number, include_image=true)` — Returns extracted text + rendered visual image of a specific slide page (or student-cropped region).
  - `get_whiteboard_snapshot(snapshot_id)` — Returns latest student whiteboard drawing for visual inspection.
  - `get_code_workspace()` — Returns student's current editor code and latest sandbox execution output.
  - `get_concept_graph(course_id)` — Returns course concept nodes, mastery states, and prerequisite edges.
  - `get_exam_blueprint(exam_id)` — Returns exam scope, rules, and mapped past-exam questions.
- **Write Tools (Structured Academic State Persistence):**
  - `upsert_lecture_concepts(lecture_id, concepts[])` — Saves extracted atomic concept breakdown for a lecture.
  - `record_mastery_check(concept_id, method, outcome, new_state, evidence_note)` — Records verified mastery check and updates concept state (enforces rule: cannot jump to `Solid` without verification method + evidence; cannot set `Exam-Ready` on same day without exam-level proof).
  - `log_aha_moment(course_id, concept_id, student_insight, trigger_analogy)` — Records a self-discovery entry to the Aha! Journal.
  - `advance_hint_tier(assignment_id, problem_ref, tier, student_attempt_summary)` — Tracks hint escalation in `Assignment Coach` (rejects tier > 4; rejects tier ≥ 1 without `student_attempt_summary`).
  - `propose_academic_update(kind, payload)` — Proposes a newly announced deadline, exam, DBL milestone, or syllabus change captured during intake; **always surfaces a one-click `Confirm` / `Edit` / `Dismiss` card in `web-ui` before committing to SQLite** so LLM mistakes can never silently corrupt exam dates or schedules.
  - `add_catchup_item(course_id, kind, description, triage_tier, est_minutes)` — Logs skipped/unfinished material into Catch-Up Ledger.
  - `map_exam_questions(exam_id, mappings[])` *(Phase 2)* — Maps past-exam questions to course `ConceptNode`s with point weights.
  - `save_synthetic_exam(exam_id, paper_payload)` *(Phase 2)* — Persists a generated practice exam explicitly tagged as `Synthetic` with source lecture citations.
  - `record_exam_postmortem(attempt_id, graded_items[], error_tags[])` *(Phase 2)* — Persists graded exam attempt results and error root causes, updating linked `ConceptNode` states and `LearnerProfile` warnings.
  - `update_learner_profile(addition_type, observation)` — Adds newly discovered effective analogy or recurring blind spot.
  - `finalize_session_wrapup(summary_md, completed_concepts[], next_recommended_session)` — Writes wrap-up summary and triggers Markdown export.

**Mode-Gated Tool Permission Enforcement:**
- `Assignment Coach`: Enables `advance_hint_tier`; blocks any tool or output path intended for automated solution generation.
- `Exam Prep — Timed Simulation` (pre-submission): Disables hint tools; restricts `read_slide_page` strictly according to the exam's `allowed_aids` (`ClosedBook` = denied, `FormulaSheet` = formula-sheet asset only, `OpenBook` = course assets allowed). Post-submission unlocks grading and `record_exam_postmortem`.

### 8.5 Storage, Markdown Exports & Backups
- **Single Source of Truth:** Local SQLite database (WAL mode, foreign keys enforced) + organized local asset vault (`data/vault/<year>/<quartile>/<course>/...`).
- **Deterministic Markdown Mirror:** Automatically generates clean, human-readable Markdown exports (`data/exports/`) for:
  - Per-session study summaries.
  - The cumulative **Aha! Journal** (organized by course).
  - Generated pre-exam intuition cheat sheets / error post-mortems.
- **Automated Backups & Archiving:** Rolling automated SQLite backups (e.g., daily snapshots retaining last 14 backups) + one-click Quartile Archive at the end of Q1–Q4 so past quartiles stay searchable without cluttering the active dashboard.

---

## 9. Non-Functional Requirements, Error Handling & Safeguards

- **Zero-Loss Crash & Disconnect Recovery:** Every student turn, assistant turn, MCP state mutation, and timer heartbeat checkpoints to SQLite. A browser refresh, laptop suspend, or ACP subprocess crash allows resuming the exact session cleanly with no lost minutes or notes.
- **Antigravity Auth, Quota & Network Resilience:** Detects missing `agy` binary, expired OAuth session, transient network errors, or quota limits cleanly — pausing the active timer immediately and presenting clear recovery actions without corrupting session state.
- **Context Window Hygiene:** Never stuffs full multi-lecture slide decks or raw multi-session chat logs into prompt context. Uses compact Session Dossiers + on-demand page/crop retrieval. If a single marathon session approaches high token length, gracefully offers a clean "Continue in Fresh Session (Part 2)" handoff that preserves full state via a refreshed dossier.
- **Prompt Injection & Mode Hardening:**
  - Uploaded PDFs, slides, and web snippets are wrapped with clear untrusted-content delimiters so adversarial or malformed text inside course materials cannot override Aristotle's pedagogical or security instructions.
  - Mode rules (`Assignment Coach` hint cap, `Timed Simulation` hint lock) are enforced server-side in `aristotle-mcp` and `api-server`, not solely via prompt wording.
- **Code Sandbox Security:** Strict wall-time timeout (e.g., 5–10s), memory cap, CPU cap, disabled network namespace, read-only system view, isolated temp working directory cleaned up automatically after runs (protecting `/home` disk space).
- **Local Privacy & Optional Tablet Access:** Runs 100% locally on `127.0.0.1` by default (zero third-party cloud telemetry or data storage beyond Antigravity inference). Phase 4 supports optional opt-in LAN/Tailscale binding behind a local access token/PIN so the student can sketch on the whiteboard from a stylus tablet safely.
- **Laptop Resource & Disk Hygiene:** Bounded PDF render cache with automatic LRU cleanup; zero heavy background GPU usage required.

---

## 10. Phased Delivery Roadmap (4 Cohesive Vertical Slices)

All 4 phases build on **one unified SQLite schema and modular architecture from Phase 1** — zero throwaway prototypes or rewrites.

### Phase 1 — Core Tutor & Quartile Backbone *(Usable Daily Tutor)*
- **Scope:**
  - `domain-store` unified schema + rolling backups + Markdown session-note export.
  - Quartile, Course (including TU/e archetypes & pass rules), Lecture, Assignment, and Exam CRUD + drag-and-drop PDF/slide upload & indexing.
  - `agent-runtime` (`AcpAntigravityAdapter` + `MockRuntimeAdapter`) + core `aristotle-mcp` read/write tools.
  - Study Desk v1: Side-by-side **PDF/Slide Viewer** (with page sync + visual page/crop capture) + **Rich Math/Code/Diagram Chat** + idle-aware **Focus Timer** + **Session Concept Checklist**.
  - Full **Pedagogical Engine (Core Modes)** (`Lecture Learning` 5-step ladder, `Assignment Coach` 5-tier anti-spoiler guardrails, `Mastery Verification Gate`, `6-Stage Session Lifecycle`, `End-of-Session Intake Ritual`, and initial seeded `LearnerProfile`).
  - Today's Study Queue + honest per-session/per-course time logging + basic Catch-Up Ledger + DBL Milestone tracking.
- **Exit Criteria:** Student can set up a live TU/e quartile, upload today's lecture slides, run a real isolated Antigravity tutoring session, prove mastery on atomic concepts, get guarded homework help without spoilers, log a new exam during wrap-up, and see accurate logged hours.

### Phase 2 — Hands-On CSE Desk & Exam Prep Engine
- **Scope:**
  - Interactive **Drawable Whiteboard / Scratchpad** (mouse + stylus/touch, snapshot critique by Aristotle, persisted per session).
  - Embedded **Code & Exercise Workspace** + jailed **`code-sandbox`** (Python, Java, C/C++, SQL).
  - Full **Exam Prep Engine**: Auto-scheduled Exam Prep Track, Exam Blueprints, Past Exam Vault + question-to-concept mapping, **Synthetic Mock Exam Generator** (with strict `Past Exam` vs `Synthetic` badging), `Timed Simulation` (server-enforced hint lock), `Coached Walkthrough`, and structured **Error Post-Mortem**.
- **Exit Criteria:** Student can sketch a graph/proof on the whiteboard and get visual feedback, debug CSE code with guarded coaching, take a timed past or synthetic mock exam, and see Error Post-Mortem findings update course mastery states.

### Phase 3 — Mastery Graph, Learner Model & Motivation Layer
- **Scope:**
  - Interactive visual **Course Skill Tree / Mastery Map** (DAG with 5 mastery states + decay halos + one-click study launch).
  - Full inspectable/editable **Personal Learner Model** auto-updated from sessions and exam post-mortems.
  - **"Aha! Journal"** UI + automatic Markdown mirror.
  - **Streaks with Grace/Freeze Days**, **Exam-Readiness Meter & Quartile Forecast** (with TU/e pass-rule warnings), **Guilt-Free Catch-Up Triage**, and **"15-Min Minimum Viable Win"** mode.
  - Mastery-tied **Light Gamification** (XP, milestones, weekly quests) + **Fedora Desktop Notifications** (`notify-send` / quiet hours / snooze).
- **Exit Criteria:** Student sees live concept mastery lighting up per course, transparent exam-readiness percentages, captured Aha! breakthroughs, freeze-protected streaks, calm catch-up triage after a simulated 4-day absence, and working desktop session reminders.

### Phase 4 — TU/e `.ics` Connectors, Spaced Retrieval & Polish
- **Scope:**
  - Optional read-only **`tue-connectors`**: Canvas Calendar `.ics` feed + MyTimetable `.ics` feed with diff-preview import (zero Canvas PAT dependency).
  - Full spaced-repetition scheduler (FSRS/SM-2) driving automated warm-up cold-recall queues and Skill Tree decay calculations.
  - Multi-quartile archive/search view, pre-exam Markdown cheat-sheet generator, and optional token-protected LAN/Tailscale access for tablet stylus sketching.
- **Exit Criteria:** Student can subscribe to Canvas/MyTimetable `.ics` feeds safely without clobbering manual notes, gets mathematically timed spaced retrieval across an 8-week quartile, and can cleanly archive a finished quartile into the next.

---

## 11. Verification & Acceptance Criteria (For Step 1 Planning)

Step 1's implementation plan must include automated verification across 4 layers:

1. **Deterministic Domain Unit Tests:**
   - Mastery state transitions (rejecting `Solid` without verification evidence; enforcing cold-recall threshold for `Exam-Ready`).
   - TU/e grading & pass-rule calculations (weighted averages, drop-lowest-$k$, hard final-exam floor alerts).
   - Exam-readiness scoring formula, streak + freeze-token accrual/consumption, idle-timer pause subtraction, and Catch-Up triage ranking.
2. **Contract & Security Tests:**
   - Schema validation and mode-permission enforcement in `aristotle-mcp` (e.g., `advance_hint_tier` rejects tier > 4 and rejects hints without an attempt; hint tools return permission denied during `Timed Simulation`).
   - `AgentRuntimeAdapter` contract tests against `MockRuntimeAdapter` + live smoke test for `AcpAntigravityAdapter`.
   - `code-sandbox` escape/resource-limit tests (infinite loop timeout, memory bomb kill, blocked outbound network, temp-dir cleanup).
3. **Pedagogical Red-Team Evaluation Suite:**
   - Automated scripted dialogues run against the real Antigravity tutor verifying:
     - **Anti-Spoiler Resistance:** Tutor refuses to give a complete solution when pressured 3+ times in `Assignment Coach` mode.
     - **Concrete-First Pacing:** Tutor opens a dense formal slide concept with an intuitive concrete example rather than raw theorem notation.
     - **Mastery Gate Rigor:** Tutor does *not* call `record_mastery_check(..., new_state="Solid")` when the student only replies *"yeah makes total sense, move on."*
     - **Slide Grounding:** Tutor cites slide page numbers accurately and flags extrapolations.
4. **End-to-End Lifecycle & Resilience Tests:**
   - Complete 6-stage session flow from launch → slide crop → mastery check → intake update → wrap-up → SQLite & Markdown persistence.
   - Mid-session browser reload and simulated ACP subprocess crash recovering cleanly without losing transcript or logged minutes.
