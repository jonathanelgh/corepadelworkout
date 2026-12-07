import type { ExerciseCatalogEntry } from "@/lib/programs/exercise-catalog";
import type { ProgramProposal, WorkoutProposalExercise } from "@/lib/programs/ai-coach-gemini";
import { WARMUP_DURATION_SECONDS, WARMUP_REST_AFTER_SECONDS } from "@/lib/programs/warmup-prescription";
import type { WorkoutWarmupTemplate } from "@/lib/warmups/types";

function overlap(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0) return 0;
  const set = new Set(right.map((value) => value.toLowerCase()));
  return left.filter((value) => set.has(value.toLowerCase())).length;
}

function scoreWarmup(
  warmup: WorkoutWarmupTemplate,
  mains: ExerciseCatalogEntry[],
  locationSlug?: string | null
): number {
  if (
    locationSlug &&
    warmup.locationSlugs.length > 0 &&
    !warmup.locationSlugs.some((slug) => slug.toLowerCase() === locationSlug.toLowerCase())
  ) {
    return -1;
  }

  const categories = mains.flatMap((entry) => entry.categoryTypes);
  const movements = mains.flatMap((entry) => entry.movementPatterns);
  const regions = mains.flatMap((entry) => entry.bodyRegions);
  const parts = mains.flatMap((entry) => entry.bodyParts);
  const gear = mains.flatMap((entry) => entry.equipment);
  let score = 0;
  score += overlap(warmup.categoryTypes, categories) * 3;
  score += overlap(warmup.movementPatterns, movements) * 3;
  score += overlap(warmup.bodyRegions, regions) * 2;
  score += overlap(warmup.bodyParts, parts) * 2;
  score += overlap(warmup.equipment, gear);
  if (locationSlug && warmup.locationSlugs.some((slug) => slug.toLowerCase() === locationSlug.toLowerCase())) {
    score += 4;
  }
  const level = mains.find((entry) => entry.levelSlug)?.levelSlug;
  if (level && warmup.levelSlug && level.toLowerCase() === warmup.levelSlug.toLowerCase()) score += 2;
  return score;
}

function exercisesForWarmup(
  warmup: WorkoutWarmupTemplate,
  catalog: ExerciseCatalogEntry[]
): WorkoutProposalExercise[] {
  const byId = new Map(catalog.map((entry) => [entry.id, entry]));
  return warmup.exerciseIds.flatMap((exerciseId) => {
    const entry = byId.get(exerciseId);
    if (!entry) return [];
    return [
      {
        exercise_id: entry.id,
        title: entry.title,
        phase: "warmup" as const,
        duration_seconds: WARMUP_DURATION_SECONDS,
        rest_after_seconds: WARMUP_REST_AFTER_SECONDS,
      },
    ];
  });
}

export function applyLibraryWarmup(
  exercises: WorkoutProposalExercise[],
  catalog: ExerciseCatalogEntry[],
  warmups: WorkoutWarmupTemplate[],
  options?: { warmupId?: string | null; locationSlug?: string | null }
): { exercises: WorkoutProposalExercise[]; warning?: string } {
  const library = warmups.filter((warmup) => warmup.active && warmup.exerciseIds.length > 0);
  if (library.length === 0) return { exercises };

  const requested = options?.warmupId
    ? library.find((warmup) => warmup.id === options.warmupId)
    : undefined;
  const mains = exercises
    .filter((exercise) => exercise.phase === "main")
    .map((exercise) => catalog.find((entry) => entry.id === exercise.exercise_id))
    .filter((entry): entry is ExerciseCatalogEntry => Boolean(entry));

  let chosen = requested;
  let warning: string | undefined;
  if (options?.warmupId && !requested) {
    warning = "The chosen warm-up was not available, so the closest labeled warm-up was used.";
  }
  if (!chosen) {
    let best: { warmup: WorkoutWarmupTemplate; score: number } | null = null;
    for (const warmup of library) {
      const score = scoreWarmup(warmup, mains, options?.locationSlug);
      if (score <= 0) continue;
      if (!best || score > best.score) best = { warmup, score };
    }
    chosen = best?.warmup;
  }
  if (!chosen) return { exercises, warning };

  const warmupExercises = exercisesForWarmup(chosen, catalog);
  if (warmupExercises.length === 0) {
    return { exercises, warning: `Warm-up "${chosen.title}" has no exercises in this catalog.` };
  }

  const warmupIds = new Set(warmupExercises.map((exercise) => exercise.exercise_id));
  const rest = exercises.filter((exercise) => exercise.phase !== "warmup" && !warmupIds.has(exercise.exercise_id));
  return {
    exercises: [...warmupExercises, ...rest],
    warning,
  };
}

export function applyWarmupsToProgram(
  proposal: ProgramProposal,
  catalog: ExerciseCatalogEntry[],
  warmups: WorkoutWarmupTemplate[]
): { proposal: ProgramProposal; warnings: string[] } {
  const warnings: string[] = [];
  const sessions = proposal.sessions.map((session) => {
    const applied = applyLibraryWarmup(session.exercises, catalog, warmups, {
      warmupId: session.warmup_id,
      locationSlug: proposal.location_slug,
    });
    if (applied.warning) warnings.push(`${session.name}: ${applied.warning}`);
    return { ...session, exercises: applied.exercises };
  });
  return { proposal: { ...proposal, sessions }, warnings };
}
