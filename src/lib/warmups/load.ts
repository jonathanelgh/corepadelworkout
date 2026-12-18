import type { SupabaseClient } from "@supabase/supabase-js";
import type { WarmupExercisePrescription, WorkoutWarmupTemplate } from "@/lib/warmups/types";

type LinkRow = { warmup_id: string; sort_order: number };

type WarmupExerciseLink = LinkRow & {
  exercise_id: string;
  duration_seconds: number | null;
  duration_minutes: number | null;
  sets: number | null;
  reps: number | null;
  rest_between_sets_seconds: number | null;
  rest_between_sides_seconds: number | null;
  rest_after_seconds: number | null;
};

function prescriptionsByWarmup(rows: WarmupExerciseLink[] | null): Map<string, WarmupExercisePrescription[]> {
  const grouped = new Map<string, WarmupExerciseLink[]>();
  for (const row of rows ?? []) {
    if (!row.exercise_id) continue;
    const list = grouped.get(row.warmup_id) ?? [];
    list.push(row);
    grouped.set(row.warmup_id, list);
  }
  const out = new Map<string, WarmupExercisePrescription[]>();
  for (const [warmupId, list] of grouped) {
    list.sort((a, b) => a.sort_order - b.sort_order);
    out.set(
      warmupId,
      list.map((row) => ({
        exerciseId: row.exercise_id,
        durationSeconds: row.duration_seconds,
        durationMinutes: row.duration_minutes,
        sets: row.sets,
        reps: row.reps,
        restBetweenSetsSeconds: row.rest_between_sets_seconds,
        restBetweenSidesSeconds: row.rest_between_sides_seconds,
        restAfterSeconds: row.rest_after_seconds,
      }))
    );
  }
  return out;
}

function idsByWarmup(rows: LinkRow[] | null, idKey: string): Map<string, string[]> {
  const grouped = new Map<string, { id: string; sort_order: number }[]>();
  for (const row of rows ?? []) {
    const id = (row as LinkRow & Record<string, string>)[idKey];
    if (!id) continue;
    const list = grouped.get(row.warmup_id) ?? [];
    list.push({ id, sort_order: row.sort_order });
    grouped.set(row.warmup_id, list);
  }
  const out = new Map<string, string[]>();
  for (const [warmupId, list] of grouped) {
    list.sort((a, b) => a.sort_order - b.sort_order);
    out.set(warmupId, list.map((item) => item.id));
  }
  return out;
}

function namesFor(ids: string[] | undefined, labels: Map<string, string>): string[] {
  return (ids ?? []).map((id) => labels.get(id)).filter((name): name is string => Boolean(name));
}

export async function loadWorkoutWarmups(
  supabase: SupabaseClient,
  options?: { activeOnly?: boolean }
): Promise<WorkoutWarmupTemplate[]> {
  let query = supabase
    .from("workout_warmups")
    .select("id, title, active, exercise_level_id")
    .order("title", { ascending: true });
  if (options?.activeOnly) query = query.eq("active", true);
  const { data: warmups, error } = await query;
  if (error) throw new Error(error.message);
  if (!warmups?.length) return [];

  const [
    exerciseRows,
    locationRows,
    equipmentRows,
    categoryRows,
    movementRows,
    regionRows,
    partRows,
    levelsRes,
    locationsRes,
    equipmentRes,
    categoryRes,
    movementRes,
    regionRes,
    partRes,
  ] = await Promise.all([
    supabase
      .from("workout_warmup_exercises")
      .select(
        "warmup_id, exercise_id, sort_order, duration_seconds, duration_minutes, sets, reps, rest_between_sets_seconds, rest_between_sides_seconds, rest_after_seconds"
      ),
    supabase.from("workout_warmup_locations").select("warmup_id, location_id, sort_order"),
    supabase.from("workout_warmup_equipment").select("warmup_id, equipment_id, sort_order"),
    supabase.from("workout_warmup_category_type_links").select("warmup_id, exercise_category_type_id, sort_order"),
    supabase.from("workout_warmup_movement_pattern_links").select("warmup_id, movement_pattern_id, sort_order"),
    supabase.from("workout_warmup_body_region_links").select("warmup_id, body_region_id, sort_order"),
    supabase.from("workout_warmup_body_part_links").select("warmup_id, body_part_id, sort_order"),
    supabase.from("exercise_levels").select("id, name, slug"),
    supabase.from("locations").select("id, name, slug"),
    supabase.from("equipment").select("id, title"),
    supabase.from("exercise_category_types").select("id, name"),
    supabase.from("movement_patterns").select("id, name"),
    supabase.from("body_regions").select("id, name"),
    supabase.from("body_parts").select("id, name"),
  ]);

  const firstError = [
    exerciseRows.error,
    locationRows.error,
    equipmentRows.error,
    categoryRows.error,
    movementRows.error,
    regionRows.error,
    partRows.error,
  ].find(Boolean);
  if (firstError) throw new Error(firstError.message);

  const exercisesByWarmup = prescriptionsByWarmup(exerciseRows.data as WarmupExerciseLink[] | null);
  const exerciseIds = new Map(
    [...exercisesByWarmup].map(([warmupId, exercises]) => [warmupId, exercises.map((exercise) => exercise.exerciseId)])
  );
  const locationIds = idsByWarmup(locationRows.data as LinkRow[] | null, "location_id");
  const equipmentIds = idsByWarmup(equipmentRows.data as LinkRow[] | null, "equipment_id");
  const categoryIds = idsByWarmup(categoryRows.data as LinkRow[] | null, "exercise_category_type_id");
  const movementIds = idsByWarmup(movementRows.data as LinkRow[] | null, "movement_pattern_id");
  const regionIds = idsByWarmup(regionRows.data as LinkRow[] | null, "body_region_id");
  const partIds = idsByWarmup(partRows.data as LinkRow[] | null, "body_part_id");

  const levelById = new Map(
    (levelsRes.data ?? []).map((row) => [row.id as string, { name: row.name as string, slug: row.slug as string }])
  );
  const locationById = new Map(
    (locationsRes.data ?? []).map((row) => [
      row.id as string,
      { name: row.name as string, slug: row.slug as string },
    ])
  );
  const equipmentById = new Map((equipmentRes.data ?? []).map((row) => [row.id as string, row.title as string]));
  const categoryById = new Map((categoryRes.data ?? []).map((row) => [row.id as string, row.name as string]));
  const movementById = new Map((movementRes.data ?? []).map((row) => [row.id as string, row.name as string]));
  const regionById = new Map((regionRes.data ?? []).map((row) => [row.id as string, row.name as string]));
  const partById = new Map((partRes.data ?? []).map((row) => [row.id as string, row.name as string]));

  return warmups.map((row) => {
    const locations = (locationIds.get(row.id) ?? [])
      .map((id) => locationById.get(id))
      .filter((location): location is { name: string; slug: string } => Boolean(location));
    const level = row.exercise_level_id ? levelById.get(row.exercise_level_id) : null;
    return {
      id: row.id,
      title: row.title,
      active: row.active,
      levelName: level?.name ?? null,
      levelSlug: level?.slug ?? null,
      locationSlugs: locations.map((location) => location.slug),
      locationNames: locations.map((location) => location.name),
      equipment: namesFor(equipmentIds.get(row.id), equipmentById),
      categoryTypes: namesFor(categoryIds.get(row.id), categoryById),
      movementPatterns: namesFor(movementIds.get(row.id), movementById),
      bodyRegions: namesFor(regionIds.get(row.id), regionById),
      bodyParts: namesFor(partIds.get(row.id), partById),
      exerciseIds: exerciseIds.get(row.id) ?? [],
      exercises: exercisesByWarmup.get(row.id) ?? [],
    };
  });
}

export function formatWarmupLibraryForPrompt(warmups: WorkoutWarmupTemplate[]): string {
  const active = warmups.filter((warmup) => warmup.active && warmup.exerciseIds.length > 0);
  if (active.length === 0) return "";
  const lines = active.map((warmup) => {
    const tags = [
      warmup.locationSlugs.length ? `locations:${warmup.locationSlugs.join("/")}` : null,
      warmup.levelSlug ? `level:${warmup.levelSlug}` : null,
      warmup.categoryTypes.length ? `types:${warmup.categoryTypes.join("/")}` : null,
      warmup.movementPatterns.length ? `move:${warmup.movementPatterns.join("/")}` : null,
      warmup.bodyRegions.length ? `regions:${warmup.bodyRegions.join("/")}` : null,
      warmup.bodyParts.length ? `parts:${warmup.bodyParts.join("/")}` : null,
      warmup.equipment.length ? `gear:${warmup.equipment.join("/")}` : null,
    ]
      .filter(Boolean)
      .join("; ");
    return `[${warmup.id}] ${warmup.title}${tags ? ` (${tags})` : ""}`;
  });
  return [
    "## Warm-up library",
    "Set warmup_id only when that warm-up's locations include this session. Then omit warmup-phase exercises and still include every main and cooldown exercise. The app inserts that warm-up with its saved sets, reps, and times. If none match the location, leave warmup_id empty and write the warmup yourself.",
    ...lines,
  ].join("\n");
}
