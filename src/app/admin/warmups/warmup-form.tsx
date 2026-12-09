"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { MultiSelectSearchChips, type MultiSelectOption } from "@/components/admin/multi-select-search-chips";
import { clampProgramPrescriptionType } from "@/lib/exercises/program-prescription-mode";
import { inferExercisePrescriptionType, type ExercisePrescriptionType } from "@/lib/programs/program-exercises";
import type { WarmupExerciseOption, WarmupExercisePrescription, WarmupFormValues } from "@/lib/warmups/types";
import { createWarmup, updateWarmup } from "./actions";

type DurationUnit = "sec" | "min";

type ExerciseDraft = {
  exerciseId: string;
  prescriptionType: ExercisePrescriptionType;
  durationValue: string;
  durationUnit: DurationUnit;
  sets: string;
  reps: string;
  restBetweenSetsSeconds: string;
  restBetweenSidesSeconds: string;
  restAfterSeconds: string;
};

const PRESCRIPTION_OPTIONS: { id: ExercisePrescriptionType; label: string; hint: string }[] = [
  { id: "sets_reps", label: "Sets & reps", hint: "Go at your own pace. No timer." },
  { id: "time", label: "Time", hint: "Single timed work period." },
  { id: "timed_intervals", label: "Timed sets + rest", hint: "Repeat work and rest." },
];

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

function countOrNull(value: string): number | null {
  if (!value.trim()) return null;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function draftFromStored(item: WarmupExercisePrescription, option?: WarmupExerciseOption): ExerciseDraft {
  const mode = option?.programPrescriptionMode ?? "all";
  const empty =
    item.durationSeconds == null &&
    item.durationMinutes == null &&
    item.sets == null &&
    item.reps == null &&
    item.restAfterSeconds == null;
  if (empty) return defaultDraft(item.exerciseId, option);
  const inferred = inferExercisePrescriptionType({
    durationSeconds: item.durationSeconds,
    durationMinutes: item.durationMinutes,
    sets: item.sets,
    restBetweenSetsSeconds: item.restBetweenSetsSeconds,
  });
  const durationUnit: DurationUnit = item.durationMinutes != null && item.durationSeconds == null ? "min" : "sec";
  return {
    exerciseId: item.exerciseId,
    prescriptionType: clampProgramPrescriptionType(mode, inferred),
    durationValue:
      durationUnit === "min"
        ? item.durationMinutes != null
          ? String(item.durationMinutes)
          : ""
        : item.durationSeconds != null
          ? String(item.durationSeconds)
          : "",
    durationUnit,
    sets: item.sets != null ? String(item.sets) : "",
    reps: item.reps != null ? String(item.reps) : "",
    restBetweenSetsSeconds: item.restBetweenSetsSeconds != null ? String(item.restBetweenSetsSeconds) : "",
    restBetweenSidesSeconds: item.restBetweenSidesSeconds != null ? String(item.restBetweenSidesSeconds) : "",
    restAfterSeconds: item.restAfterSeconds != null ? String(item.restAfterSeconds) : "15",
  };
}

function defaultDraft(exerciseId: string, option?: WarmupExerciseOption): ExerciseDraft {
  const timed = option?.programPrescriptionMode !== "sets_reps_only";
  return {
    exerciseId,
    prescriptionType: timed ? "time" : "sets_reps",
    durationValue: timed ? "60" : "",
    durationUnit: "sec",
    sets: "",
    reps: "",
    restBetweenSetsSeconds: "",
    restBetweenSidesSeconds: option?.bothSides ? "15" : "",
    restAfterSeconds: "15",
  };
}

function toPrescription(draft: ExerciseDraft, option?: WarmupExerciseOption): WarmupExercisePrescription {
  const prescriptionType = clampProgramPrescriptionType(option?.programPrescriptionMode ?? "all", draft.prescriptionType);
  const timed = prescriptionType === "time" || prescriptionType === "timed_intervals";
  const duration = timed ? countOrNull(draft.durationValue) : null;
  const sets = prescriptionType === "sets_reps" || prescriptionType === "timed_intervals"
    ? countOrNull(draft.sets)
    : null;
  const rounds = prescriptionType === "timed_intervals" && sets != null && sets > 1 ? sets : prescriptionType === "sets_reps" ? sets : null;
  return {
    exerciseId: draft.exerciseId,
    durationSeconds: timed && draft.durationUnit === "sec" ? duration : null,
    durationMinutes: timed && draft.durationUnit === "min" ? duration : null,
    sets: rounds,
    reps: prescriptionType === "sets_reps" ? countOrNull(draft.reps) : null,
    restBetweenSetsSeconds:
      (prescriptionType === "sets_reps" && rounds != null && rounds > 1) ||
      (prescriptionType === "timed_intervals" && rounds != null && rounds > 1)
        ? countOrNull(draft.restBetweenSetsSeconds)
        : null,
    restBetweenSidesSeconds: timed ? countOrNull(draft.restBetweenSidesSeconds) : null,
    restAfterSeconds: countOrNull(draft.restAfterSeconds),
  };
}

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
  exercises: WarmupExerciseOption[];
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
  const optionById = new Map(exercises.map((exercise) => [exercise.id, exercise]));
  const [drafts, setDrafts] = useState<ExerciseDraft[]>(() =>
    (initial?.exercises ?? []).map((exercise) => draftFromStored(exercise, optionById.get(exercise.exerciseId)))
  );
  const [locationIds, setLocationIds] = useState(initial?.locationIds ?? []);
  const [equipmentIds, setEquipmentIds] = useState(initial?.equipmentIds ?? []);
  const [categoryTypeIds, setCategoryTypeIds] = useState(initial?.categoryTypeIds ?? []);
  const [movementPatternIds, setMovementPatternIds] = useState(initial?.movementPatternIds ?? []);
  const [bodyRegionIds, setBodyRegionIds] = useState(initial?.bodyRegionIds ?? []);
  const [bodyPartIds, setBodyPartIds] = useState(initial?.bodyPartIds ?? []);
  const exerciseIds = drafts.map((draft) => draft.exerciseId);

  function setExerciseIds(ids: string[]) {
    setDrafts((current) => {
      const byId = new Map(current.map((draft) => [draft.exerciseId, draft]));
      return ids.map((id) => byId.get(id) ?? defaultDraft(id, optionById.get(id)));
    });
  }

  function patchDraft(exerciseId: string, patch: Partial<ExerciseDraft>) {
    setDrafts((current) => current.map((draft) => (draft.exerciseId === exerciseId ? { ...draft, ...patch } : draft)));
  }

  function setPrescriptionType(exerciseId: string, prescriptionType: ExercisePrescriptionType) {
    setDrafts((current) =>
      current.map((draft) => {
        if (draft.exerciseId !== exerciseId) return draft;
        const next = { ...draft, prescriptionType };
        if (prescriptionType === "time" && !next.durationValue) {
          next.durationValue = "60";
          next.durationUnit = "sec";
        }
        if (prescriptionType === "timed_intervals") {
          if (!next.durationValue) next.durationValue = "20";
          if (!next.sets || Number.parseInt(next.sets, 10) < 2) next.sets = "2";
          if (!next.restBetweenSetsSeconds) next.restBetweenSetsSeconds = "15";
        }
        return next;
      })
    );
  }

  function moveExercise(index: number, delta: number) {
    const next = index + delta;
    if (next < 0 || next >= drafts.length) return;
    setDrafts((current) => {
      const copy = [...current];
      const [item] = copy.splice(index, 1);
      if (!item) return current;
      copy.splice(next, 0, item);
      return copy;
    });
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const formData = new FormData(event.currentTarget);
    formData.set(
      "exercises_json",
      JSON.stringify(drafts.map((draft) => toPrescription(draft, optionById.get(draft.exerciseId))))
    );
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
            <p className="text-xs text-gray-500">
              Add exercises in the order athletes should do them, then set time, sets, or reps for each one.
            </p>
            {drafts.length > 0 ? (
              <ul className="space-y-3">
                {drafts.map((draft, index) => {
                  const option = optionById.get(draft.exerciseId);
                  const allowed = PRESCRIPTION_OPTIONS.filter((item) =>
                    clampProgramPrescriptionType(option?.programPrescriptionMode ?? "all", item.id) === item.id
                  );
                  const activeType = allowed.some((item) => item.id === draft.prescriptionType)
                    ? draft.prescriptionType
                    : allowed[0]?.id ?? "time";
                  return (
                    <li key={draft.exerciseId} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                            Exercise {index + 1}
                          </p>
                          <h3 className="mt-0.5 text-sm font-semibold text-gray-900">
                            {option?.label ?? "Exercise"}
                          </h3>
                        </div>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={index === 0 || pending}
                            onClick={() => moveExercise(index, -1)}
                            className="rounded-md px-2 py-1 text-xs font-medium text-gray-600 hover:bg-white disabled:opacity-30"
                          >
                            Up
                          </button>
                          <button
                            type="button"
                            disabled={index === drafts.length - 1 || pending}
                            onClick={() => moveExercise(index, 1)}
                            className="rounded-md px-2 py-1 text-xs font-medium text-gray-600 hover:bg-white disabled:opacity-30"
                          >
                            Down
                          </button>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        {allowed.map((item) => (
                          <label
                            key={item.id}
                            className={`flex flex-1 cursor-pointer flex-col rounded-lg border px-3 py-2 ${
                              activeType === item.id ? "border-black bg-white" : "border-gray-200 bg-white"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <input
                                type="radio"
                                name={`prescription-${draft.exerciseId}`}
                                checked={activeType === item.id}
                                onChange={() => setPrescriptionType(draft.exerciseId, item.id)}
                                className="h-4 w-4"
                              />
                              <span className="text-sm font-medium text-gray-900">{item.label}</span>
                            </span>
                            <span className="mt-1 pl-6 text-xs text-gray-500">{item.hint}</span>
                          </label>
                        ))}
                      </div>
                      {activeType === "sets_reps" ? (
                        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                          <NumberField
                            label="Sets"
                            value={draft.sets}
                            onChange={(value) => patchDraft(draft.exerciseId, { sets: value })}
                          />
                          <NumberField
                            label="Reps"
                            value={draft.reps}
                            onChange={(value) => patchDraft(draft.exerciseId, { reps: value })}
                          />
                          {Number.parseInt(draft.sets, 10) > 1 ? (
                            <NumberField
                              label="Rest between sets (sec)"
                              value={draft.restBetweenSetsSeconds}
                              onChange={(value) => patchDraft(draft.exerciseId, { restBetweenSetsSeconds: value })}
                            />
                          ) : null}
                        </div>
                      ) : null}
                      {activeType === "time" || activeType === "timed_intervals" ? (
                        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <div>
                            <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-gray-500">
                              {option?.bothSides ? "Total time (both sides)" : activeType === "time" ? "Duration" : "Work"}
                            </span>
                            <div className="flex gap-1">
                              <input
                                inputMode="numeric"
                                value={draft.durationValue}
                                onChange={(event) =>
                                  patchDraft(draft.exerciseId, { durationValue: digits(event.target.value) })
                                }
                                className="min-w-0 flex-1 rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm"
                              />
                              <select
                                value={draft.durationUnit}
                                onChange={(event) =>
                                  patchDraft(draft.exerciseId, { durationUnit: event.target.value as DurationUnit })
                                }
                                className="rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm"
                                aria-label="Duration unit"
                              >
                                <option value="sec">Sec</option>
                                <option value="min">Min</option>
                              </select>
                            </div>
                          </div>
                          {activeType === "timed_intervals" ? (
                            <>
                              <NumberField
                                label="Rounds"
                                value={draft.sets}
                                onChange={(value) => patchDraft(draft.exerciseId, { sets: value })}
                              />
                              <NumberField
                                label="Rest (sec)"
                                value={draft.restBetweenSetsSeconds}
                                onChange={(value) => patchDraft(draft.exerciseId, { restBetweenSetsSeconds: value })}
                              />
                            </>
                          ) : null}
                          {option?.bothSides ? (
                            <NumberField
                              label="Rest between sides (sec)"
                              value={draft.restBetweenSidesSeconds}
                              onChange={(value) => patchDraft(draft.exerciseId, { restBetweenSidesSeconds: value })}
                            />
                          ) : null}
                        </div>
                      ) : null}
                      <div className="mt-3 max-w-xs">
                        <NumberField
                          label="Rest after (sec)"
                          value={draft.restAfterSeconds}
                          onChange={(value) => patchDraft(draft.exerciseId, { restAfterSeconds: value })}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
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

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-gray-500">{label}</span>
      <input
        inputMode="numeric"
        value={value}
        onChange={(event) => onChange(digits(event.target.value))}
        className="w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm"
      />
    </label>
  );
}
