"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { MultiSelectSearchChips, type MultiSelectOption } from "@/components/admin/multi-select-search-chips";
import type { WarmupFormValues } from "@/lib/warmups/types";
import { createWarmup, updateWarmup } from "./actions";

export function WarmupForm({
  initial,
  exercises,
  locations,
  equipment,
  categoryTypes,
  movementPatterns,
  bodyRegions,
  bodyParts,
  levels,
}: {
  initial?: WarmupFormValues;
  exercises: MultiSelectOption[];
  locations: MultiSelectOption[];
  equipment: MultiSelectOption[];
  categoryTypes: MultiSelectOption[];
  movementPatterns: MultiSelectOption[];
  bodyRegions: MultiSelectOption[];
  bodyParts: MultiSelectOption[];
  levels: MultiSelectOption[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [exerciseIds, setExerciseIds] = useState(initial?.exerciseIds ?? []);
  const [locationIds, setLocationIds] = useState(initial?.locationIds ?? []);
  const [equipmentIds, setEquipmentIds] = useState(initial?.equipmentIds ?? []);
  const [categoryTypeIds, setCategoryTypeIds] = useState(initial?.categoryTypeIds ?? []);
  const [movementPatternIds, setMovementPatternIds] = useState(initial?.movementPatternIds ?? []);
  const [bodyRegionIds, setBodyRegionIds] = useState(initial?.bodyRegionIds ?? []);
  const [bodyPartIds, setBodyPartIds] = useState(initial?.bodyPartIds ?? []);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const formData = new FormData(event.currentTarget);
    for (const id of exerciseIds) formData.append("exercise_ids", id);
    for (const id of locationIds) formData.append("location_ids", id);
    for (const id of equipmentIds) formData.append("equipment_ids", id);
    for (const id of categoryTypeIds) formData.append("exercise_category_type_ids", id);
    for (const id of movementPatternIds) formData.append("movement_pattern_ids", id);
    for (const id of bodyRegionIds) formData.append("body_region_ids", id);
    for (const id of bodyPartIds) formData.append("body_part_ids", id);

    const result = initial ? await updateWarmup(formData) : await createWarmup(formData);
    setPending(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    router.push("/admin/warmups");
    router.refresh();
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-gray-50">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8">
        <div className="flex items-center gap-3">
          <Link href="/admin/warmups" className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-black">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="text-lg font-semibold text-gray-900">{initial ? "Edit warm-up" : "Create warm-up"}</h1>
        </div>
        <form onSubmit={(event) => void onSubmit(event)} className="space-y-6">
          {initial ? <input type="hidden" name="id" value={initial.id} /> : null}
          <section className="space-y-5 rounded-xl border border-gray-200 bg-white p-6">
            <div>
              <label htmlFor="title" className="mb-1.5 block text-sm font-medium text-gray-700">
                Title <span className="text-red-600">*</span>
              </label>
              <input
                id="title"
                name="title"
                required
                defaultValue={initial?.title ?? ""}
                placeholder="e.g. Court dynamic warm-up"
                className="w-full rounded-lg border border-gray-200 px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-black"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" name="active" defaultChecked={initial?.active ?? true} className="h-4 w-4" />
              Active for AI programs
            </label>
            <MultiSelectSearchChips
              label="Exercises"
              options={exercises}
              value={exerciseIds}
              onChange={setExerciseIds}
              searchPlaceholder="Search exercises…"
              emptyListHint="No published exercises yet."
              disabled={pending}
            />
            <p className="text-xs text-gray-500">Add exercises in the order athletes should do them.</p>
          </section>
          <section className="space-y-5 rounded-xl border border-gray-200 bg-white p-6">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Labels</h2>
              <p className="mt-1 text-sm text-gray-500">
                These use the same labels as an exercise. The AI uses them to pick a warm-up that fits the workout.
              </p>
            </div>
            <MultiSelectSearchChips
              label="Locations"
              options={locations}
              value={locationIds}
              onChange={setLocationIds}
              searchPlaceholder="Search locations…"
              disabled={pending}
            />
            <div>
              <label htmlFor="exercise_level_id" className="mb-1.5 block text-sm font-medium text-gray-700">
                Exercise level <span className="text-gray-400">(optional)</span>
              </label>
              <div className="relative">
                <select
                  id="exercise_level_id"
                  name="exercise_level_id"
                  defaultValue={initial?.exerciseLevelId ?? ""}
                  className="w-full appearance-none rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-black"
                >
                  <option value="">None</option>
                  {levels.map((level) => (
                    <option key={level.id} value={level.id}>
                      {level.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              </div>
            </div>
            <MultiSelectSearchChips
              label="Gear / equipment"
              options={equipment}
              value={equipmentIds}
              onChange={setEquipmentIds}
              searchPlaceholder="Search gear…"
              disabled={pending}
            />
            <MultiSelectSearchChips
              label="Category types"
              options={categoryTypes}
              value={categoryTypeIds}
              onChange={setCategoryTypeIds}
              searchPlaceholder="Search category types…"
              disabled={pending}
            />
            <MultiSelectSearchChips
              label="Movement patterns"
              options={movementPatterns}
              value={movementPatternIds}
              onChange={setMovementPatternIds}
              searchPlaceholder="Search movement patterns…"
              disabled={pending}
            />
            <MultiSelectSearchChips
              label="Body regions"
              options={bodyRegions}
              value={bodyRegionIds}
              onChange={setBodyRegionIds}
              searchPlaceholder="Search body regions…"
              disabled={pending}
            />
            <MultiSelectSearchChips
              label="Body parts"
              options={bodyParts}
              value={bodyPartIds}
              onChange={setBodyPartIds}
              searchPlaceholder="Search body parts…"
              disabled={pending}
            />
          </section>
          {error ? <p className="text-sm text-red-600">{error}</p> : null}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={pending}
              className="rounded-full bg-black px-5 py-2.5 text-sm font-medium text-white disabled:opacity-60"
            >
              {pending ? "Saving..." : initial ? "Save warm-up" : "Create warm-up"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
