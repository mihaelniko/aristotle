PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS academic_years (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL UNIQUE,              -- e.g. '2026-2027'
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quartiles (
  id TEXT PRIMARY KEY,
  academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 4),
  start_date TEXT NOT NULL,                -- YYYY-MM-DD
  end_date TEXT NOT NULL,
  exam_start_date TEXT NOT NULL,
  exam_end_date TEXT NOT NULL,
  resit_start_date TEXT,
  resit_end_date TEXT,
  status TEXT NOT NULL CHECK (status IN ('Active', 'Upcoming', 'Archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (academic_year_id, number)
);

CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY,
  quartile_id TEXT NOT NULL REFERENCES quartiles(id) ON DELETE CASCADE,
  code TEXT NOT NULL,                      -- e.g. '2IT60'
  name TEXT NOT NULL,
  ects REAL NOT NULL DEFAULT 5.0 CHECK (ects > 0),
  archetype TEXT NOT NULL CHECK (archetype IN ('MathTheory', 'ProgrammingSystems', 'Hybrid', 'DblGroupProject')),
  color_hex TEXT NOT NULL DEFAULT '#38BDF8',
  target_grade REAL NOT NULL DEFAULT 7.5 CHECK (target_grade >= 1.0 AND target_grade <= 10.0),
  grading_rules_json TEXT NOT NULL DEFAULT '{"components":[],"passThresholds":[]}',
  default_code_language TEXT NOT NULL DEFAULT 'python' CHECK (default_code_language IN ('python', 'java', 'c', 'cpp', 'sql')),
  notifications_muted INTEGER NOT NULL DEFAULT 0 CHECK (notifications_muted IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_courses_quartile ON courses(quartile_id);

CREATE TABLE IF NOT EXISTS lectures (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  week_number INTEGER NOT NULL CHECK (week_number BETWEEN 1 AND 12),
  scheduled_at TEXT,                       -- ISO-8601
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned', 'Attended', 'Missed', 'Studied', 'PartiallyStudied')),
  slide_start_page INTEGER,
  slide_end_page INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  external_uid TEXT,                       -- Phase 4 .ics correlation (never overwrites manual notes)
  manual_override INTEGER NOT NULL DEFAULT 0 CHECK (manual_override IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lectures_course_week ON lectures(course_id, week_number);

CREATE TABLE IF NOT EXISTS material_assets (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  lecture_id TEXT REFERENCES lectures(id) ON DELETE SET NULL,
  exam_id TEXT,                            -- FK linked logically to exams(id); nullable
  kind TEXT NOT NULL CHECK (kind IN ('Slides', 'Notes', 'Tutorial', 'PastExam', 'AnswerModel', 'FormulaSheet', 'CodeStarter', 'Syllabus', 'Screenshot')),
  original_filename TEXT NOT NULL,
  vault_rel_path TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  page_count INTEGER NOT NULL DEFAULT 0 CHECK (page_count >= 0),
  sha256 TEXT NOT NULL,
  outline_json TEXT NOT NULL DEFAULT '[]', -- [{pageNumber, title, excerpt}]
  text_index_status TEXT NOT NULL DEFAULT 'Pending' CHECK (text_index_status IN ('Pending', 'Indexed', 'Failed', 'NotApplicable')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_course ON material_assets(course_id);
CREATE INDEX IF NOT EXISTS idx_assets_lecture ON material_assets(lecture_id);
CREATE INDEX IF NOT EXISTS idx_assets_exam ON material_assets(exam_id) WHERE exam_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_assets_sha256 ON material_assets(course_id, sha256);

CREATE TABLE IF NOT EXISTS material_pages (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES material_assets(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL CHECK (page_number >= 1),
  heading TEXT NOT NULL DEFAULT '',
  extracted_text TEXT NOT NULL DEFAULT '',
  UNIQUE (asset_id, page_number)
);
CREATE INDEX IF NOT EXISTS idx_material_pages_asset ON material_pages(asset_id, page_number);

CREATE TABLE IF NOT EXISTS concept_nodes (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  lecture_id TEXT REFERENCES lectures(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  source_asset_id TEXT REFERENCES material_assets(id) ON DELETE SET NULL,
  source_page_start INTEGER,
  source_page_end INTEGER,
  mastery_state TEXT NOT NULL DEFAULT 'Untouched' CHECK (mastery_state IN ('Untouched', 'Exposed', 'Shaky', 'Solid', 'ExamReady')),
  first_solid_at TEXT,                     -- Enforces 48h cold-recall rule for ExamReady
  last_verified_at TEXT,
  next_review_at TEXT,
  review_interval_days REAL NOT NULL DEFAULT 0,
  fsrs_state_json TEXT,                    -- Phase 4 ts-fsrs Card state JSON
  exam_yield_weight REAL NOT NULL DEFAULT 1.0 CHECK (exam_yield_weight >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_concepts_course ON concept_nodes(course_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_concepts_review ON concept_nodes(next_review_at) WHERE next_review_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS concept_edges (
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  prerequisite_id TEXT NOT NULL REFERENCES concept_nodes(id) ON DELETE CASCADE,
  dependent_id TEXT NOT NULL REFERENCES concept_nodes(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (prerequisite_id, dependent_id),
  CHECK (prerequisite_id <> dependent_id)
);

CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  due_at TEXT,
  weight_pct REAL NOT NULL DEFAULT 0 CHECK (weight_pct >= 0 AND weight_pct <= 100),
  platform TEXT NOT NULL DEFAULT 'Canvas' CHECK (platform IN ('Canvas', 'Ans', 'CodeGrade', 'Momotor', 'GitLab', 'Other')),
  status TEXT NOT NULL DEFAULT 'NotStarted' CHECK (status IN ('NotStarted', 'InProgress', 'Blocked', 'Submitted', 'Missed')),
  hint_tiers_json TEXT NOT NULL DEFAULT '{}', -- { "<problemRef>": 0..4 }
  notes TEXT NOT NULL DEFAULT '',
  external_uid TEXT,
  manual_override INTEGER NOT NULL DEFAULT 0 CHECK (manual_override IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assignments_course_due ON assignments(course_id, due_at);

CREATE TABLE IF NOT EXISTS assignment_concepts (
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concept_nodes(id) ON DELETE CASCADE,
  PRIMARY KEY (assignment_id, concept_id)
);

CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('Midterm', 'Final', 'Resit', 'Quiz')),
  title TEXT NOT NULL,
  exam_at TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 180 CHECK (duration_minutes > 0),
  allowed_aids TEXT NOT NULL DEFAULT 'ClosedBook' CHECK (allowed_aids IN ('ClosedBook', 'FormulaSheet', 'OpenBook', 'Laptop')),
  format_tags_json TEXT NOT NULL DEFAULT '[]', -- ['FormalProof','MCQ','AlgorithmDesign','PaperCoding','ShortConceptual']
  pass_threshold REAL,                     -- e.g. 5.0 hard exam floor
  ramp_up_lead_days INTEGER NOT NULL DEFAULT 14 CHECK (ramp_up_lead_days >= 1),
  formula_sheet_asset_id TEXT REFERENCES material_assets(id) ON DELETE SET NULL,
  blueprint_json TEXT NOT NULL DEFAULT '{"sections":[],"pointTotal":100,"notes":""}',
  status TEXT NOT NULL DEFAULT 'Upcoming' CHECK (status IN ('Upcoming', 'InRampUp', 'Completed', 'ResitNeeded')),
  recorded_grade REAL,
  external_uid TEXT,
  manual_override INTEGER NOT NULL DEFAULT 0 CHECK (manual_override IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exams_course_at ON exams(course_id, exam_at);

CREATE TABLE IF NOT EXISTS exam_lectures (
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  lecture_id TEXT NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  PRIMARY KEY (exam_id, lecture_id)
);

CREATE TABLE IF NOT EXISTS exam_concepts (
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concept_nodes(id) ON DELETE CASCADE,
  PRIMARY KEY (exam_id, concept_id)
);

CREATE TABLE IF NOT EXISTS exam_question_mappings (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  source_asset_id TEXT REFERENCES material_assets(id) ON DELETE SET NULL,
  question_ref TEXT NOT NULL,              -- e.g. '2025-Q2-Exam Q3b'
  concept_id TEXT NOT NULL REFERENCES concept_nodes(id) ON DELETE CASCADE,
  points REAL NOT NULL DEFAULT 1.0 CHECK (points > 0),
  question_format TEXT NOT NULL DEFAULT 'ShortConceptual',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exam_qmap_exam ON exam_question_mappings(exam_id);

CREATE TABLE IF NOT EXISTS synthetic_exam_papers (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  provenance TEXT NOT NULL DEFAULT 'Synthetic' CHECK (provenance = 'Synthetic'),
  source_lecture_ids_json TEXT NOT NULL DEFAULT '[]',
  difficulty TEXT NOT NULL DEFAULT 'Standard' CHECK (difficulty IN ('WarmUp', 'Standard', 'Hard')),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  paper_json TEXT NOT NULL,                -- Questions, point weights, citations, rubric
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dbl_milestones (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  due_at TEXT,
  owned_deliverables_json TEXT NOT NULL DEFAULT '[]',
  team_blockers_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned', 'InProgress', 'Blocked', 'Done')),
  meeting_prep_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dbl_course ON dbl_milestones(course_id, due_at);

CREATE TABLE IF NOT EXISTS study_sessions (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN (
    'LectureLearning', 'AssignmentCoach', 'ExamPrepCoached',
    'ExamPrepTimedSimulation', 'LowEnergyWin', 'CatchUpTriage'
  )),
  stage TEXT NOT NULL DEFAULT 'Setup' CHECK (stage IN (
    'Setup', 'WarmUp', 'CoreWork', 'MasteryGate', 'NewsIntake', 'WrapUp'
  )),
  energy_level TEXT NOT NULL DEFAULT 'Normal' CHECK (energy_level IN ('Low', 'Normal', 'High')),
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Paused', 'Completed', 'Abandoned')),
  target_duration_min INTEGER NOT NULL DEFAULT 45 CHECK (target_duration_min > 0),
  active_focus_sec INTEGER NOT NULL DEFAULT 0 CHECK (active_focus_sec >= 0),
  idle_timeout_sec INTEGER NOT NULL DEFAULT 300 CHECK (idle_timeout_sec >= 30),
  started_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL,
  paused_at TEXT,
  ended_at TEXT,
  acp_session_id TEXT,
  linked_lecture_ids_json TEXT NOT NULL DEFAULT '[]',
  linked_assignment_id TEXT REFERENCES assignments(id) ON DELETE SET NULL,
  linked_exam_id TEXT REFERENCES exams(id) ON DELETE SET NULL,
  linked_attempt_id TEXT,
  active_asset_id TEXT REFERENCES material_assets(id) ON DELETE SET NULL,
  active_page_number INTEGER,
  agenda_json TEXT NOT NULL DEFAULT '[]',  -- [{conceptId, title, status}]
  dossier_snapshot_json TEXT NOT NULL DEFAULT '{}',
  summary_md TEXT NOT NULL DEFAULT '',
  next_recommended_json TEXT,
  markdown_export_path TEXT,
  parent_session_id TEXT REFERENCES study_sessions(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_course_status ON study_sessions(course_id, status, started_at);

CREATE TABLE IF NOT EXISTS exam_attempts (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES study_sessions(id) ON DELETE SET NULL,
  provenance TEXT NOT NULL CHECK (provenance IN ('PastExam', 'Synthetic')),
  source_asset_id TEXT REFERENCES material_assets(id) ON DELETE SET NULL,
  synthetic_paper_id TEXT REFERENCES synthetic_exam_papers(id) ON DELETE SET NULL,
  mode TEXT NOT NULL CHECK (mode IN ('TimedSimulation', 'CoachedWalkthrough')),
  status TEXT NOT NULL DEFAULT 'InProgress' CHECK (status IN ('InProgress', 'Submitted', 'Graded')),
  started_at TEXT NOT NULL,
  submitted_at TEXT,
  duration_limit_sec INTEGER NOT NULL CHECK (duration_limit_sec > 0),
  time_spent_sec INTEGER NOT NULL DEFAULT 0 CHECK (time_spent_sec >= 0),
  answers_json TEXT NOT NULL DEFAULT '{}',
  score_obtained REAL,
  score_max REAL,
  graded_items_json TEXT NOT NULL DEFAULT '[]',
  error_tags_json TEXT NOT NULL DEFAULT '[]', -- [{questionRef, conceptId?, rootCause, note}]
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exam_attempts_exam ON exam_attempts(exam_id, started_at);

CREATE TABLE IF NOT EXISTS session_turns (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  role TEXT NOT NULL CHECK (role IN ('student', 'tutor', 'system')),
  content_md TEXT NOT NULL,
  attachments_json TEXT NOT NULL DEFAULT '[]', -- [{kind:'slide_crop'|'slide_page'|'whiteboard'|'code', refId, relPath, mimeType, caption}]
  citations_json TEXT NOT NULL DEFAULT '[]',   -- [{assetId, pageNumber, label}]
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  token_estimate INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (session_id, seq)
);

CREATE TABLE IF NOT EXISTS session_proposals (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('Exam', 'Assignment', 'LectureUpdate', 'DblMilestone', 'SyllabusRule')),
  summary_text TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Confirmed', 'Edited', 'Dismissed')),
  resolved_payload_json TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_proposals_session ON session_proposals(session_id, status);

CREATE TABLE IF NOT EXISTS whiteboard_snapshots (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Sketch',
  scene_rel_path TEXT NOT NULL,
  png_rel_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wb_session ON whiteboard_snapshots(session_id, created_at);

CREATE TABLE IF NOT EXISTS code_workspaces (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE REFERENCES study_sessions(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  assignment_id TEXT REFERENCES assignments(id) ON DELETE SET NULL,
  language TEXT NOT NULL CHECK (language IN ('python', 'java', 'c', 'cpp', 'sql')),
  filename TEXT NOT NULL,
  source_code TEXT NOT NULL DEFAULT '',
  stdin_text TEXT NOT NULL DEFAULT '',
  last_run_json TEXT,                      -- {stdout, stderr, exitCode, durationMs, timedOut, oomKilled, ranAt}
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS time_log_slices (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES study_sessions(id) ON DELETE SET NULL,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL CHECK (activity_type IN ('Lecture', 'Assignment', 'ExamPrep', 'CatchUp', 'DblPrep')),
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  active_sec INTEGER NOT NULL CHECK (active_sec >= 0),
  is_manual INTEGER NOT NULL DEFAULT 0 CHECK (is_manual IN (0, 1)),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_timelog_course_day ON time_log_slices(course_id, started_at);

CREATE TABLE IF NOT EXISTS mastery_check_events (
  id TEXT PRIMARY KEY,
  concept_id TEXT NOT NULL REFERENCES concept_nodes(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('TeachBack', 'MiniTwist', 'SpotFlaw', 'ColdRecall', 'ExamQuestion')),
  outcome TEXT NOT NULL CHECK (outcome IN ('Pass', 'Partial', 'Fail')),
  previous_state TEXT NOT NULL CHECK (previous_state IN ('Untouched', 'Exposed', 'Shaky', 'Solid', 'ExamReady')),
  new_state TEXT NOT NULL CHECK (new_state IN ('Untouched', 'Exposed', 'Shaky', 'Solid', 'ExamReady')),
  evidence_note TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mastery_events_concept ON mastery_check_events(concept_id, created_at);

CREATE TABLE IF NOT EXISTS hint_tier_events (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
  problem_ref TEXT NOT NULL,
  tier INTEGER NOT NULL CHECK (tier BETWEEN 0 AND 4),
  student_attempt_summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hint_events_assignment ON hint_tier_events(assignment_id, problem_ref);

CREATE TABLE IF NOT EXISTS aha_entries (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  concept_id TEXT REFERENCES concept_nodes(id) ON DELETE SET NULL,
  session_id TEXT REFERENCES study_sessions(id) ON DELETE SET NULL,
  student_insight TEXT NOT NULL,
  trigger_analogy TEXT NOT NULL,
  markdown_export_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aha_course ON aha_entries(course_id, created_at);

CREATE TABLE IF NOT EXISTS catchup_items (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('MissedLecture', 'UnfinishedSlides', 'DeferredAssignment', 'FailedCheck', 'UnreviewedExamMistake')),
  ref_type TEXT,                           -- 'lecture'|'asset'|'assignment'|'concept'|'exam_attempt'
  ref_id TEXT,
  description TEXT NOT NULL,
  triage_tier TEXT NOT NULL DEFAULT 'Important' CHECK (triage_tier IN ('Critical', 'Important', 'Skippable')),
  est_minutes INTEGER NOT NULL DEFAULT 20 CHECK (est_minutes > 0),
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Scheduled', 'Resolved', 'Dismissed')),
  scheduled_for TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_catchup_status ON catchup_items(status, triage_tier, course_id);

CREATE TABLE IF NOT EXISTS streak_ledger (
  day_date TEXT PRIMARY KEY,               -- YYYY-MM-DD (local date)
  active_study_sec INTEGER NOT NULL DEFAULT 0 CHECK (active_study_sec >= 0),
  win_session_completed INTEGER NOT NULL DEFAULT 0 CHECK (win_session_completed IN (0, 1)),
  daily_goal_met INTEGER NOT NULL DEFAULT 0 CHECK (daily_goal_met IN (0, 1)),
  freeze_token_used INTEGER NOT NULL DEFAULT 0 CHECK (freeze_token_used IN (0, 1)),
  freeze_tokens_balance INTEGER NOT NULL DEFAULT 0 CHECK (freeze_tokens_balance BETWEEN 0 AND 2),
  streak_count INTEGER NOT NULL DEFAULT 0 CHECK (streak_count >= 0),
  xp_earned INTEGER NOT NULL DEFAULT 0 CHECK (xp_earned >= 0),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gamification_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('MasterySolid', 'MasteryExamReady', 'SessionFocusBlock', 'AhaEntry', 'ExamAttemptCompleted', 'QuestCompleted', 'CatchUpResolved')),
  ref_id TEXT NOT NULL,
  xp_delta INTEGER NOT NULL CHECK (xp_delta > 0),
  created_at TEXT NOT NULL,
  UNIQUE (kind, ref_id)                    -- Anti-grind idempotency invariant
);

CREATE TABLE IF NOT EXISTS weekly_quests (
  id TEXT PRIMARY KEY,
  iso_week TEXT NOT NULL,                  -- e.g. '2026-W47'
  title TEXT NOT NULL,
  metric_kind TEXT NOT NULL CHECK (metric_kind IN ('ConceptsSolidified', 'ExamQuestionsCompleted', 'AhaLogged', 'ActiveSessions')),
  target_count INTEGER NOT NULL CHECK (target_count > 0),
  current_count INTEGER NOT NULL DEFAULT 0,
  reward_xp INTEGER NOT NULL DEFAULT 50,
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learner_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  effective_patterns_json TEXT NOT NULL DEFAULT '[]',
  avoid_patterns_json TEXT NOT NULL DEFAULT '[]',
  blind_spots_json TEXT NOT NULL DEFAULT '[]',       -- [{courseCode?, domain, description, observedAt}]
  pacing_profile_json TEXT NOT NULL DEFAULT '{"preferredStepMinutes":8,"comfortableSessionMinutes":45,"warmupConcepts":2}',
  daily_goal_min INTEGER NOT NULL DEFAULT 15 CHECK (daily_goal_min >= 5),
  idle_timeout_sec INTEGER NOT NULL DEFAULT 300 CHECK (idle_timeout_sec >= 60),
  quiet_hours_json TEXT NOT NULL DEFAULT '{"enabled":true,"start":"22:30","end":"08:30"}',
  notification_prefs_json TEXT NOT NULL DEFAULT '{"enabled":true,"deadlineLeadHours":24,"inactivityDays":3}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ics_subscriptions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('CanvasCalendar', 'MyTimetable')),
  label TEXT NOT NULL,
  feed_url TEXT NOT NULL,
  course_mapping_json TEXT NOT NULL DEFAULT '{}',
  last_etag TEXT,
  last_synced_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ics_synced_events (
  subscription_id TEXT NOT NULL REFERENCES ics_subscriptions(id) ON DELETE CASCADE,
  external_uid TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('lecture', 'assignment', 'exam')),
  entity_id TEXT NOT NULL,
  last_hash TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (subscription_id, external_uid)
);

CREATE TABLE IF NOT EXISTS mcp_audit_log (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  mode TEXT NOT NULL,
  allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
  args_json TEXT NOT NULL,
  result_summary TEXT NOT NULL DEFAULT '',
  error_code TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_audit_session ON mcp_audit_log(session_id, created_at);

CREATE TABLE IF NOT EXISTS notification_log (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  sent_at TEXT NOT NULL
);
