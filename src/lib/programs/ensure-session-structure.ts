import type { ExerciseCatalogEntry } from "@/lib/programs/exercise-catalog";
import type { OnboardingLevel } from "@/lib/member/onboarding";
import { isOnboardingLevel } from "@/lib/programs/profile-ai-context";
import { parseTrainingLevelFromAthleteContext, detectFootworkSpecialtyFocus, resolveMinFootworkPerSession, parseTrainingLevelFromBrief } from "@/lib/programs/program-prescription-rules";
import type { ProgramProposal, WorkoutProposal, WorkoutProposalExercise } from "@/lib/programs/ai-coach-gemini";
import type { GeminiProgramDraft } from "@/lib/programs/gemini-generate-program";
import type { ProgramRulesContext } from "@/lib/programs/ensure-program-rules";
import { exerciseEligibleForTrainingLevel } from "@/lib/programs/exercise-level-eligibility";
import { normalizeAiExerciseRest } from "@/lib/programs/normalize-ai-exercise-prescription";
import type { SessionPhase } from "@/lib/programs/session-phase";
import { resolveProgramDurationWeeks } from "@/lib/programs/program-duration";
import {
  COOLDOWN_DURATION_SECONDS,
  COOLDOWN_REST_AFTER_SECONDS,
  WARMUP_DURATION_SECONDS,
  WARMUP_REST_AFTER_SECONDS,
} from "@/lib/programs/warmup-prescription";
import { exerciseNeedsRpeGuidance } from "@/lib/programs/ai-rpe-guidance";
import { coerceRpeField, defaultRpeForEffort, extractRpeValue } from "@/lib/programs/rpe";
import { ensureSessionDurationFit } from "@/lib/programs/ensure-session-duration";
import { applyLibraryWarmup } from "@/lib/warmups/apply";
import type { WorkoutWarmupTemplate } from "@/lib/warmups/types";

const PHASE_ORDER: Record<SessionPhase, number> = {
  warmup: 0,
  main: 1,
  cooldown: 2,
};

export type SessionStructureOptions = {
  locationSlug?: string;
  sessionLabel?: string;
  trainingLevel?: OnboardingLevel | null;
  programContext?: ProgramRulesContext;
  /** Consultation target session length — used to expand under-filled sessions. */
  targetMinutes?: number | null;
  warmups?: WorkoutWarmupTemplate[];
  warmupId?: string | null;
};

function enrichProgramContext(
  ctx: ProgramRulesContext | undefined,
  sessionCount: number,
  sessionIndex: number
): ProgramRulesContext {
  const base: ProgramRulesContext = { ...ctx };
  const specialty =
    base.specialtyFootwork === true ||
    detectFootworkSpecialtyFocus([base.title, base.description, base.goal].filter(Boolean).join(" "));
  return {
    ...base,
    specialtyFootwork: specialty,
    minFootworkPerSession: resolveMinFootworkPerSession({
      sessionCount,
      sessionIndex,
      specialtyFootwork: specialty,
    }),
  };
}

export function resolveSessionEnforcementOptions(input: {
  locationSlug?: string;
  trainingLevel?: string | null;
  athleteContext?: string | null;
  goal?: string;
}): Pick<SessionStructureOptions, "locationSlug" | "trainingLevel" | "programContext"> {
  const fromDropdown = isOnboardingLevel(input.trainingLevel) ? input.trainingLevel : null;
  const fromProfile = parseTrainingLevelFromAthleteContext(input.athleteContext);
  const fromBrief = parseTrainingLevelFromBrief(input.goal);
  const trainingLevel = fromDropdown ?? fromProfile ?? fromBrief;
  const specialtyFootwork = detectFootworkSpecialtyFocus(input.goal);
  return {
    locationSlug: input.locationSlug,
    trainingLevel,
    programContext: input.goal
      ? {
          goal: input.goal,
          specialtyFootwork,
          minFootworkPerSession: resolveMinFootworkPerSession({
            sessionCount: 1,
            sessionIndex: 0,
            specialtyFootwork,
          }),
        }
      : undefined,
  };
}

export function defaultWarmupExerciseFields(): Pick<
  WorkoutProposalExercise,
  "phase" | "duration_seconds" | "rest_after_seconds"
> {
  return {
    phase: "warmup",
    duration_seconds: WARMUP_DURATION_SECONDS,
    rest_after_seconds: WARMUP_REST_AFTER_SECONDS,
  };
}

export function defaultCooldownExerciseFields(): Pick<
  WorkoutProposalExercise,
  "phase" | "duration_seconds" | "rest_after_seconds"
> {
  return {
    phase: "cooldown",
    duration_seconds: COOLDOWN_DURATION_SECONDS,
    rest_after_seconds: COOLDOWN_REST_AFTER_SECONDS,
  };
}

/** Backfill a 60s warm-up only when the exercise has no time and no sets or reps. */
export function normalizeWarmupPrescription<T extends WorkoutProposalExercise>(ex: T): T {
  if (ex.phase !== "warmup") return ex;
  const hasDuration =
    (ex.duration_seconds != null && Number(ex.duration_seconds) > 0) ||
    (ex.duration_minutes != null && Number(ex.duration_minutes) > 0);
  const hasSetsOrReps =
    (ex.sets != null && Number(ex.sets) > 0) || (ex.reps != null && Number(ex.reps) > 0);
  return {
    ...ex,
    duration_seconds: hasDuration
      ? ex.duration_seconds
      : hasSetsOrReps
        ? ex.duration_seconds
        : WARMUP_DURATION_SECONDS,
    rest_after_seconds:
      ex.rest_after_seconds != null && Number(ex.rest_after_seconds) > 0
        ? ex.rest_after_seconds
        : WARMUP_REST_AFTER_SECONDS,
  };
}

/** Force 60s timed cool-down prescription; strip sets/reps from cool-down moves. */
export function normalizeCooldownPrescription<T extends WorkoutProposalExercise>(ex: T): T {
  if (ex.phase !== "cooldown") return ex;
  return {
    ...ex,
    duration_seconds:
      ex.duration_seconds != null && Number(ex.duration_seconds) > 0
        ? ex.duration_seconds
        : COOLDOWN_DURATION_SECONDS,
    rest_after_seconds:
      ex.rest_after_seconds != null && Number(ex.rest_after_seconds) > 0
        ? ex.rest_after_seconds
        : COOLDOWN_REST_AFTER_SECONDS,
  };
}

function exerciseMatchesLocation(entry: ExerciseCatalogEntry, locationSlug?: string): boolean {
  if (!locationSlug?.trim()) return true;
  const slug = locationSlug.trim().toLowerCase();
  return entry.locationSlugs.some((s) => s.toLowerCase() === slug);
}

function warmupCandidateScore(entry: ExerciseCatalogEntry): number {
  let score = 100;
  const blob = [entry.title, ...entry.categoryTypes, ...entry.movementPatterns, ...entry.bodyRegions]
    .join(" ")
    .toLowerCase();

  const boosts: [string, number][] = [
    ["mobility", -45],
    ["activation", -35],
    ["dynamic", -30],
    ["warm", -40],
    ["stretch", -12],
    ["footwork", -22],
    ["hip", -10],
    ["shoulder", -10],
    ["ankle", -10],
    ["thoracic", -15],
  ];
  for (const [term, delta] of boosts) {
    if (blob.includes(term)) score += delta;
  }
  if (entry.programPrescriptionMode === "sets_reps_only") score += 80;
  if (entry.programPrescriptionMode === "time_only") score -= 15;
  return score;
}

function cooldownCandidateScore(entry: ExerciseCatalogEntry): number {
  let score = 100;
  const blob = [entry.title, ...entry.categoryTypes, ...entry.movementPatterns, ...entry.bodyRegions]
    .join(" ")
    .toLowerCase();
  if (blob.includes("mobility")) score -= 45;
  if (blob.includes("stretch")) score -= 25;
  if (blob.includes("recovery")) score -= 20;
  if (entry.programPrescriptionMode === "sets_reps_only") score += 60;
  if (entry.programPrescriptionMode === "time_only") score -= 15;
  return score;
}

function pickCatalogExercises(
  catalog: ExerciseCatalogEntry[],
  excludeIds: Set<string>,
  count: number,
  score: (entry: ExerciseCatalogEntry) => number,
  locationSlug?: string,
  trainingLevel?: OnboardingLevel | null,
  preferAvoidIds?: ReadonlySet<string>
): ExerciseCatalogEntry[] {
  if (count <= 0) return [];
  const level = trainingLevel ?? "beginner";
  const eligible = catalog.filter(
    (e) =>
      e.status === "published" &&
      !excludeIds.has(e.id) &&
      exerciseMatchesLocation(e, locationSlug) &&
      exerciseEligibleForTrainingLevel(e, level)
  );
  const fresh = preferAvoidIds
    ? eligible.filter((e) => !preferAvoidIds.has(e.id))
    : eligible;
  const pool = (fresh.length >= count ? fresh : eligible).sort((a, b) => {
    const sa = score(a) + (preferAvoidIds?.has(a.id) ? 500 : 0);
    const sb = score(b) + (preferAvoidIds?.has(b.id) ? 500 : 0);
    return sa - sb;
  });
  return pool.slice(0, count);
}

function sortExercisesByPhase(exercises: WorkoutProposalExercise[]): WorkoutProposalExercise[] {
  return [...exercises].sort((a, b) => PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase]);
}

/** Fill missing structured RPE on effort-regulated exercises so athletes see Target RPE. */
function ensureExerciseRpeFields(
  exercises: WorkoutProposalExercise[],
  catalog: ExerciseCatalogEntry[],
  warnings: string[],
  sessionLabel?: string
): WorkoutProposalExercise[] {
  const byId = new Map(catalog.map((e) => [e.id, e]));
  return exercises.map((ex) => {
    const entry = byId.get(ex.exercise_id);
    if (!entry) return ex;

    const isTimed =
      (ex.duration_seconds != null && ex.duration_seconds > 0) ||
      (ex.duration_minutes != null && ex.duration_minutes > 0);
    const sets = ex.sets != null && ex.sets > 0 ? Math.ceil(ex.sets) : null;
    const reps = ex.reps != null && ex.reps > 0 ? Math.ceil(ex.reps) : null;
    if (!exerciseNeedsRpeGuidance(entry, ex, isTimed, sets, reps)) {
      return ex;
    }

    const existing =
      coerceRpeField(ex.rpe) ||
      extractRpeValue(ex.note) ||
      extractRpeValue(ex.intensity);
    if (existing) {
      return existing === ex.rpe ? ex : { ...ex, rpe: existing };
    }

    const blob = [entry.title, ...entry.categoryTypes].join(" ").toLowerCase().replace(/_/g, " ");
    const explosive = /\bexplosive\b|\bplyometric\b|\bjump\b/.test(blob);
    const rpe = defaultRpeForEffort({ reps, explosive });
    warnings.push(
      sessionLabel
        ? `${sessionLabel}: Set default RPE ${rpe} on ${entry.title} (AI omitted rpe).`
        : `Set default RPE ${rpe} on ${entry.title} (AI omitted rpe).`
    );
    return { ...ex, rpe };
  });
}

export function ensureSessionExerciseStructure(
  exercises: WorkoutProposalExercise[],
  catalog: ExerciseCatalogEntry[],
  options?: SessionStructureOptions
): { exercises: WorkoutProposalExercise[]; warnings: string[] } {
  const warnings: string[] = [];
  const sessionLabel = options?.sessionLabel?.trim();
  if (options?.warmups?.length) {
    const applied = applyLibraryWarmup(exercises, catalog, options.warmups, {
      warmupId: options.warmupId,
      locationSlug: options.locationSlug,
    });
    if (applied.warning) {
      warnings.push(sessionLabel ? `${sessionLabel}: ${applied.warning}` : applied.warning);
    }
    exercises = applied.exercises;
  }
  // Only filter by level when explicitly set. Defaulting to "beginner" wiped
  // intermediate/advanced exercises on save and produced empty workouts.
  const level = options?.trainingLevel ?? null;

  const eligibleExercises = exercises.filter((ex) => {
    const entry = catalog.find((c) => c.id === ex.exercise_id);
    if (!entry) {
      // Catalog is already level-filtered — drop IDs outside it (e.g. beginner picks).
      warnings.push(
        sessionLabel
          ? `${sessionLabel}: Removed unknown exercise ${ex.exercise_id} — not in allowed catalog.`
          : `Removed unknown exercise ${ex.exercise_id} — not in allowed catalog.`
      );
      return false;
    }
    // Library warm-ups are chosen by an admin. Keep them even when the athlete level
    // would hide those exercises from the main-block catalog.
    if (ex.phase === "warmup") return true;
    if (exerciseEligibleForTrainingLevel(entry, level)) return true;
    warnings.push(
      sessionLabel
        ? `${sessionLabel}: Removed ${entry.title} — not eligible for ${level} exercise level.`
        : `Removed ${entry.title} — not eligible for ${level} exercise level.`
    );
    return false;
  });

  const warmups = eligibleExercises.filter((e) => e.phase === "warmup").map(normalizeWarmupPrescription);
  const cooldowns = eligibleExercises.filter((e) => e.phase === "cooldown").map(normalizeCooldownPrescription);
  const mains = eligibleExercises.filter((e) => e.phase !== "warmup" && e.phase !== "cooldown");

  let out = [...warmups, ...mains, ...cooldowns];
  out = sortExercisesByPhase(out.map((ex) => normalizeCooldownPrescription(normalizeWarmupPrescription(ex))));
  const bothSidesByExerciseId = new Map(catalog.map((entry) => [entry.id, entry.bothSides]));
  out = normalizeAiExerciseRest(out, { bothSidesByExerciseId });
  out = ensureExerciseRpeFields(out, catalog, warnings, sessionLabel);

  const targetMinutes = options?.targetMinutes;
  if (targetMinutes != null && Number.isFinite(targetMinutes) && targetMinutes >= 8) {
    const filled = ensureSessionDurationFit(out, catalog, Math.round(targetMinutes), {
      locationSlug: options?.locationSlug,
      trainingLevel: level,
      sessionLabel,
    });
    out = filled.exercises;
    warnings.push(...filled.warnings);
    // Re-normalize rests/RPE after volume fill may add new mains.
    out = normalizeAiExerciseRest(out, { bothSidesByExerciseId });
    out = ensureExerciseRpeFields(out, catalog, warnings, sessionLabel);
  }

  return { exercises: out, warnings };
}

export function ensureWorkoutProposalStructure(
  proposal: WorkoutProposal,
  catalog: ExerciseCatalogEntry[],
  options?: SessionStructureOptions
): { proposal: WorkoutProposal; warnings: string[] } {
  const { exercises, warnings } = ensureSessionExerciseStructure(proposal.exercises, catalog, {
    ...options,
    warmupId: proposal.warmup_id,
    programContext: {
      ...options?.programContext,
      title: proposal.title,
      description: proposal.description,
      goal: options?.programContext?.goal,
    },
  });
  return { proposal: { ...proposal, exercises }, warnings };
}

export function ensureProgramProposalStructure(
  proposal: ProgramProposal,
  catalog: ExerciseCatalogEntry[],
  options?: Omit<SessionStructureOptions, "sessionLabel" | "programContext"> & {
    programContext?: ProgramRulesContext;
  }
): { proposal: ProgramProposal; warnings: string[] } {
  const warnings: string[] = [];
  const locationSlug = proposal.location_slug;
  const targetMinutes =
    options?.targetMinutes ??
    (proposal.minutes_per_session != null && Number.isFinite(proposal.minutes_per_session)
      ? proposal.minutes_per_session
      : null);

  const sessions = proposal.sessions.map((session) => {
    const result = ensureSessionExerciseStructure(session.exercises, catalog, {
      locationSlug,
      sessionLabel: session.name,
      trainingLevel: options?.trainingLevel,
      programContext: options?.programContext,
      targetMinutes,
      warmups: options?.warmups,
      warmupId: session.warmup_id,
    });
    warnings.push(...result.warnings);
    return { ...session, exercises: result.exercises };
  });

  const duration_weeks = resolveProgramDurationWeeks(proposal.duration_weeks);

  return {
    proposal: { ...proposal, sessions, duration_weeks },
    warnings,
  };
}

export function ensureGeminiDraftStructure(
  draft: GeminiProgramDraft,
  catalog: ExerciseCatalogEntry[],
  options?: Omit<SessionStructureOptions, "sessionLabel">
): { draft: GeminiProgramDraft; warnings: string[] } {
  const warnings: string[] = [];
  const programContext: ProgramRulesContext = {
    title: draft.title,
    description: draft.description,
    ...options?.programContext,
  };
  const tracks = draft.tracks.map((track) => {
    const weekMainUsed = new Set<string>();
    const structuredSessions = track.sessions.map((session, index) => {
      const proposalExercises: WorkoutProposalExercise[] = session.exercises.map((ex) => ({
        exercise_id: ex.exercise_id,
        title: catalog.find((c) => c.id === ex.exercise_id)?.title ?? ex.exercise_id,
        phase: ex.phase,
        choice_group: ex.choice_group ?? undefined,
        duration_seconds:
          ex.duration_seconds != null && ex.duration_seconds > 0 ? ex.duration_seconds : undefined,
        duration_minutes: ex.duration_minutes ?? undefined,
        sets: ex.sets ?? undefined,
        reps: ex.reps ?? undefined,
        rest_after_seconds: ex.rest_after_seconds ?? 0,
        rest_between_sets_seconds: ex.rest_between_sets_seconds ?? undefined,
        load_prescription: ex.load_prescription ?? undefined,
        rpe: ex.rpe ?? undefined,
        intensity: ex.intensity ?? undefined,
        note: ex.note ?? undefined,
      }));

      const dayContext = {
        ...enrichProgramContext(programContext, track.sessions.length, index),
        avoidExerciseIds: new Set(weekMainUsed),
      };
      const result = ensureSessionExerciseStructure(proposalExercises, catalog, {
        locationSlug: track.location_slug,
        sessionLabel: session.name,
        trainingLevel: options?.trainingLevel,
        programContext: dayContext,
        warmups: options?.warmups,
      });
      warnings.push(...result.warnings);
      for (const ex of result.exercises) {
        if (ex.phase === "warmup" || ex.phase === "cooldown") continue;
        weekMainUsed.add(ex.exercise_id);
      }

      return { name: session.name, exercises: result.exercises, source: session };
    });

    const sessions = structuredSessions.map((session) => {
      const source = session.source ?? track.sessions.find((s) => s.name === session.name)!;
      const exercises = session.exercises.map((ex) => ({
        exercise_id: ex.exercise_id,
        phase: ex.phase,
        choice_group: ex.choice_group ?? null,
        duration_seconds: ex.duration_seconds ?? null,
        duration_minutes: ex.duration_minutes ?? null,
        sets: ex.sets ?? null,
        reps: ex.reps ?? null,
        rest_between_sets_seconds: ex.rest_between_sets_seconds ?? null,
        rest_after_seconds: ex.rest_after_seconds,
        load_prescription: ex.load_prescription ?? null,
        rpe: ex.rpe ?? null,
        intensity: ex.intensity ?? null,
        note: ex.note ?? null,
      }));
      return { ...source, exercises };
    });

    return { ...track, sessions };
  });

  return { draft: { ...draft, tracks }, warnings };
}
