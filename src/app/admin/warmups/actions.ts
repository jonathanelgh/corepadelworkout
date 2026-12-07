"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { getIsAdmin } from "@/utils/supabase/is-admin";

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

async function saveLinks(
  supabase: SupabaseClient,
  warmupId: string,
  formData: FormData
) {
  await replaceLinks(supabase, "workout_warmup_exercises", warmupId, "exercise_id", parseUuidList(formData, "exercise_ids"));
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

function readWarmupFields(formData: FormData): { error?: string; title?: string; levelId: string | null; active: boolean; exerciseIds: string[] } {
  const title = String(formData.get("title") ?? "").trim();
  const levelId = String(formData.get("exercise_level_id") ?? "").trim() || null;
  const active = formData.get("active") === "on";
  const exerciseIds = parseUuidList(formData, "exercise_ids");
  if (!title) return { error: "Enter a title.", levelId, active, exerciseIds };
  if (exerciseIds.length === 0) return { error: "Choose at least one exercise.", levelId, active, exerciseIds };
  return { title, levelId, active, exerciseIds };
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
    await saveLinks(supabase, data.id, formData);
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
    await saveLinks(supabase, id, formData);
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
