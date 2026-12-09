import type { ExerciseProgramPrescriptionMode } from "@/lib/exercises/program-prescription-mode";

export type WarmupExerciseOption = {
  id: string;
  label: string;
  bothSides: boolean;
  programPrescriptionMode: ExerciseProgramPrescriptionMode;
};

export type WarmupExercisePrescription = {
  exerciseId: string;
  durationSeconds: number | null;
  durationMinutes: number | null;
  sets: number | null;
  reps: number | null;
  restBetweenSetsSeconds: number | null;
  restBetweenSidesSeconds: number | null;
  restAfterSeconds: number | null;
};

export type WorkoutWarmupTemplate = {
  id: string;
  title: string;
  active: boolean;
  levelName: string | null;
  levelSlug: string | null;
  locationSlugs: string[];
  locationNames: string[];
  equipment: string[];
  categoryTypes: string[];
  movementPatterns: string[];
  bodyRegions: string[];
  bodyParts: string[];
  exerciseIds: string[];
  exercises: WarmupExercisePrescription[];
};

export type WarmupFormValues = {
  id: string;
  title: string;
  active: boolean;
  exerciseLevelId: string | null;
  exercises: WarmupExercisePrescription[];
  locationIds: string[];
  equipmentIds: string[];
  categoryTypeIds: string[];
  movementPatternIds: string[];
  bodyRegionIds: string[];
  bodyPartIds: string[];
};
