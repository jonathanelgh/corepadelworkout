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
};

export type WarmupFormValues = {
  id: string;
  title: string;
  active: boolean;
  exerciseLevelId: string | null;
  exerciseIds: string[];
  locationIds: string[];
  equipmentIds: string[];
  categoryTypeIds: string[];
  movementPatternIds: string[];
  bodyRegionIds: string[];
  bodyPartIds: string[];
};
