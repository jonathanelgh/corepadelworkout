import type { SupabaseClient } from "@supabase/supabase-js";
import type { MultiSelectOption } from "@/components/admin/multi-select-search-chips";
import { parseExerciseProgramPrescriptionMode } from "@/lib/exercises/program-prescription-mode";
import type { WarmupExerciseOption } from "@/lib/warmups/types";

export async function loadWarmupFormOptions(supabase: SupabaseClient): Promise<{
  exercises: WarmupExerciseOption[];
  locations: MultiSelectOption[];
  equipment: MultiSelectOption[];
  categoryTypes: MultiSelectOption[];
  movementPatterns: MultiSelectOption[];
  bodyRegions: MultiSelectOption[];
  bodyParts: MultiSelectOption[];
  levels: MultiSelectOption[];
}> {
  const [exercises, locations, equipment, categoryTypes, movementPatterns, bodyRegions, bodyParts, levels] =
    await Promise.all([
      supabase
        .from("exercises")
        .select("id, title, both_sides, program_prescription_mode")
        .eq("status", "published")
        .order("title", { ascending: true }),
      supabase.from("locations").select("id, name").order("sort_order", { ascending: true }),
      supabase.from("equipment").select("id, title").order("title", { ascending: true }),
      supabase.from("exercise_category_types").select("id, name").order("name", { ascending: true }),
      supabase.from("movement_patterns").select("id, name").order("name", { ascending: true }),
      supabase.from("body_regions").select("id, name").order("name", { ascending: true }),
      supabase.from("body_parts").select("id, name").order("name", { ascending: true }),
      supabase.from("exercise_levels").select("id, name").order("sort_order", { ascending: true }),
    ]);

  const options = (rows: { id: string; name?: string; title?: string }[] | null, labelKey: "name" | "title") =>
    (rows ?? []).map((row) => ({ id: row.id, label: (labelKey === "title" ? row.title : row.name) ?? row.id }));

  return {
    exercises: (exercises.data ?? []).map((row) => ({
      id: row.id,
      label: row.title ?? row.id,
      bothSides: Boolean(row.both_sides),
      programPrescriptionMode: parseExerciseProgramPrescriptionMode(row.program_prescription_mode),
    })),
    locations: options(locations.data, "name"),
    equipment: options(equipment.data, "title"),
    categoryTypes: options(categoryTypes.data, "name"),
    movementPatterns: options(movementPatterns.data, "name"),
    bodyRegions: options(bodyRegions.data, "name"),
    bodyParts: options(bodyParts.data, "name"),
    levels: options(levels.data, "name"),
  };
}
