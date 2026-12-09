"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { getIsAdmin } from "@/utils/supabase/is-admin";
import type { WarmupExercisePrescription } from "@/lib/warmups/types";

const PATH = "/admin/warmups";

function parseUuidList(formData: FormData, key: string): string[] {
  const out: string[] = [];
  for (const value of formData.getAll(key)) {
    if (typeof value === "string" && value.trim()) out.push(value.trim());
  }
  return [...new Set(out)];
}

async function requireAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !(await getIsAdmin(supabase))) return null;
  return supabase;
}

async function replaceLinks(
  supabase: SupabaseClient,
  table: string,
  warmupId: string,
  column: string,
  ids: string[]
) {
  const { error: deleteError } = await supabase.from(table).delete().eq("warmup_id", warmupId);
  if (deleteError) throw new Error(deleteError.message);
  if (ids.length === 0) return;
  const rows = ids.map((id, sort_order) => ({ warmup_id: warmupId, [column]: id, sort_order }));
  const { error } = await supabase.from(table).insert(rows);
  if (error) throw new Error(error.message);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function optionalCount(value: unknown, max: number): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n) || n < 0 || n > max) return null;
  return n;
}

function parseExercises(formData: FormData): { error?: string; exercises: WarmupExercisePrescription[] } {
  const raw = String(formData.get("exercises_json") ?? "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "Choose at least one exercise.", exercises: [] };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { error: "Choose at least one exercise.", exercises: [] };
  }
  const exercises: WarmupExercisePrescription[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const exerciseId = typeof row.exerciseId === "string" ? row.exerciseId.trim() : "";
    if (!UUID_PATTERN.test(exerciseId) || seen.has(exerciseId)) continue;
    seen.add(exerciseId);
    exercises.push({
      exerciseId,
      durationSeconds: optionalCount(row.durationSeconds, 86400),
      durationMinutes: optionalCount(row.durationMinutes, 1440),
      sets: optionalCount(row.sets, 99),
      reps: optionalCount(row.reps, 999),
      restBetweenSetsSeconds: optionalCount(row.restBetweenSetsSeconds, 86400),
      restBetweenSidesSeconds: optionalCount(row.restBetweenSidesSeconds, 86400),
      restAfterSeconds: optionalCount(row.restAfterSeconds, 86400),
    });
  }
  if (exercises.length === 0) return { error: "Choose at least one exercise.", exercises: [] };
  return { exercises };
}

async function saveExercises(
  supabase: SupabaseClient,
  warmupId: string,
  exercises: WarmupExercisePrescription[]
) {
  const { error: deleteError } = await supabase.from("workout_warmup_exercises").delete().eq("warmup_id", warmupId);
  if (deleteError) throw new Error(deleteError.message);
  const rows = exercises.map((exercise, sort_order) => ({
    warmup_id: warmupId,
    exercise_id: exercise.exerciseId,
    sort_order,
    duration_seconds: exercise.durationSeconds,
    duration_minutes: exercise.durationMinutes,
    sets: exercise.sets,
    reps: exercise.reps,
    rest_between_sets_seconds: exercise.restBetweenSetsSeconds,
    rest_between_sides_seconds: exercise.restBetweenSidesSeconds,
    rest_after_seconds: exercise.restAfterSeconds,
  }));
  const { error } = await supabase.from("workout_warmup_exercises").insert(rows);
  if (error) throw new Error(error.message);
}

async function saveLinks(
  supabase: SupabaseClient,
  warmupId: string,
  formData: FormData,
  exercises: WarmupExercisePrescription[]
) {
  await saveExercises(supabase, warmupId, exercises);
  await replaceLinks(supabase, "workout_warmup_locations", warmupId, "location_id", parseUuidList(formData, "location_ids"));
  await replaceLinks(supabase, "workout_warmup_equipment", warmupId, "equipment_id", parseUuidList(formData, "equipment_ids"));
  await replaceLinks(
    supabase,
    "workout_warmup_category_type_links",
    warmupId,
    "exercise_category_type_id",
    parseUuidList(formData, "exercise_category_type_ids")
  );
  await replaceLinks(
    supabase,
    "workout_warmup_movement_pattern_links",
    warmupId,
    "movement_pattern_id",
    parseUuidList(formData, "movement_pattern_ids")
  );
  await replaceLinks(
    supabase,
    "workout_warmup_body_region_links",
    warmupId,
    "body_region_id",
    parseUuidList(formData, "body_region_ids")
  );
  await replaceLinks(
    supabase,
    "workout_warmup_body_part_links",
    warmupId,
    "body_part_id",
    parseUuidList(formData, "body_part_ids")
  );
}

function readWarmupFields(formData: FormData): {
  error?: string;
  title?: string;
  levelId: string | null;
  active: boolean;
  exercises: WarmupExercisePrescription[];
} {
  const title = String(formData.get("title") ?? "").trim();
  const levelId = String(formData.get("exercise_level_id") ?? "").trim() || null;
  const active = formData.get("active") === "on";
  const parsed = parseExercises(formData);
  if (!title) return { error: "Enter a title.", levelId, active, exercises: parsed.exercises };
  if (parsed.error) return { error: parsed.error, levelId, active, exercises: [] };
  return { title, levelId, active, exercises: parsed.exercises };
}

export async function createWarmup(formData: FormData): Promise<{ error: string } | { ok: true }> {
  const supabase = await requireAdmin();
  if (!supabase) return { error: "You need an admin account." };
  const fields = readWarmupFields(formData);
  if (fields.error || !fields.title) return { error: fields.error ?? "Enter a title." };

  const { data, error } = await supabase
    .from("workout_warmups")
    .insert({
      title: fields.title,
      exercise_level_id: fields.levelId,
      active: fields.active,
    })
    .select("id")
    .single();
  if (error || !data) return { error: error?.message ?? "Could not save the warm-up." };

  try {
    await saveLinks(supabase, data.id, formData, fields.exercises);
  } catch (error) {
    await supabase.from("workout_warmups").delete().eq("id", data.id);
    return { error: error instanceof Error ? error.message : "Could not save the warm-up." };
  }

  revalidatePath(PATH);
  return { ok: true };
}

export async function updateWarmup(formData: FormData): Promise<{ error: string } | { ok: true }> {
  const supabase = await requireAdmin();
  if (!supabase) return { error: "You need an admin account." };
  const id = String(formData.get("id") ?? "").trim();
  const fields = readWarmupFields(formData);
  if (!id) return { error: "Missing warm-up." };
  if (fields.error || !fields.title) return { error: fields.error ?? "Enter a title." };

  const { error } = await supabase
    .from("workout_warmups")
    .update({
      title: fields.title,
      exercise_level_id: fields.levelId,
      active: fields.active,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) return { error: error.message };

  try {
    await saveLinks(supabase, id, formData, fields.exercises);
  } catch (linkError) {
    return { error: linkError instanceof Error ? linkError.message : "Could not save the warm-up." };
  }

  revalidatePath(PATH);
  revalidatePath(`${PATH}/${id}/edit`);
  return { ok: true };
}

export async function deleteWarmup(formData: FormData) {
  const supabase = await requireAdmin();
  if (!supabase) redirect(`${PATH}?error=${encodeURIComponent("You need an admin account.")}`);
  const id = String(formData.get("id") ?? "").trim();
  if (!id) redirect(PATH);
  const { error } = await supabase.from("workout_warmups").delete().eq("id", id);
  if (error) redirect(`${PATH}?error=${encodeURIComponent(error.message)}`);
  revalidatePath(PATH);
  redirect(PATH);
}
