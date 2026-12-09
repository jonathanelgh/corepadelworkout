import { notFound } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import type { WarmupExercisePrescription, WarmupFormValues } from "@/lib/warmups/types";
import { WarmupForm } from "../../warmup-form";
import { loadWarmupFormOptions } from "../../load-form-options";

export const dynamic = "force-dynamic";

export default async function EditWarmupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: warmup } = await supabase
    .from("workout_warmups")
    .select("id, title, active, exercise_level_id")
    .eq("id", id)
    .maybeSingle();
  if (!warmup) notFound();

  const [options, exercises, locations, equipment, categories, movements, regions, parts] = await Promise.all([
    loadWarmupFormOptions(supabase),
    supabase
      .from("workout_warmup_exercises")
      .select(
        "exercise_id, sort_order, duration_seconds, duration_minutes, sets, reps, rest_between_sets_seconds, rest_between_sides_seconds, rest_after_seconds"
      )
      .eq("warmup_id", id)
      .order("sort_order"),
    supabase.from("workout_warmup_locations").select("location_id, sort_order").eq("warmup_id", id).order("sort_order"),
    supabase.from("workout_warmup_equipment").select("equipment_id, sort_order").eq("warmup_id", id).order("sort_order"),
    supabase
      .from("workout_warmup_category_type_links")
      .select("exercise_category_type_id, sort_order")
      .eq("warmup_id", id)
      .order("sort_order"),
    supabase
      .from("workout_warmup_movement_pattern_links")
      .select("movement_pattern_id, sort_order")
      .eq("warmup_id", id)
      .order("sort_order"),
    supabase
      .from("workout_warmup_body_region_links")
      .select("body_region_id, sort_order")
      .eq("warmup_id", id)
      .order("sort_order"),
    supabase
      .from("workout_warmup_body_part_links")
      .select("body_part_id, sort_order")
      .eq("warmup_id", id)
      .order("sort_order"),
  ]);

  const ids = (rows: Record<string, string | number>[] | null, key: string) =>
    [...(rows ?? [])]
      .sort((a, b) => Number(a.sort_order) - Number(b.sort_order))
      .map((row) => String(row[key]));

  const initial: WarmupFormValues = {
    id: warmup.id,
    title: warmup.title,
    active: warmup.active,
    exerciseLevelId: warmup.exercise_level_id,
    exercises: [...(exercises.data ?? [])]
      .sort((a, b) => Number(a.sort_order) - Number(b.sort_order))
      .map(
        (row): WarmupExercisePrescription => ({
          exerciseId: row.exercise_id,
          durationSeconds: row.duration_seconds,
          durationMinutes: row.duration_minutes,
          sets: row.sets,
          reps: row.reps,
          restBetweenSetsSeconds: row.rest_between_sets_seconds,
          restBetweenSidesSeconds: row.rest_between_sides_seconds,
          restAfterSeconds: row.rest_after_seconds,
        })
      ),
    locationIds: ids(locations.data, "location_id"),
    equipmentIds: ids(equipment.data, "equipment_id"),
    categoryTypeIds: ids(categories.data, "exercise_category_type_id"),
    movementPatternIds: ids(movements.data, "movement_pattern_id"),
    bodyRegionIds: ids(regions.data, "body_region_id"),
    bodyPartIds: ids(parts.data, "body_part_id"),
  };

  return <WarmupForm initial={initial} {...options} />;
}
