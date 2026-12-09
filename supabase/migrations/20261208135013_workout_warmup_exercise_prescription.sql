-- Per-exercise prescription on a warm-up, matching program exercise timing.

alter table public.workout_warmup_exercises
  add column duration_seconds integer,
  add column duration_minutes integer,
  add column sets integer,
  add column reps integer,
  add column rest_between_sets_seconds integer,
  add column rest_between_sides_seconds integer,
  add column rest_after_seconds integer;

alter table public.workout_warmup_exercises
  add constraint workout_warmup_exercises_duration_seconds_non_negative
    check (duration_seconds is null or duration_seconds >= 0),
  add constraint workout_warmup_exercises_duration_minutes_non_negative
    check (duration_minutes is null or duration_minutes >= 0),
  add constraint workout_warmup_exercises_sets_non_negative
    check (sets is null or sets >= 0),
  add constraint workout_warmup_exercises_reps_non_negative
    check (reps is null or reps >= 0),
  add constraint workout_warmup_exercises_rest_between_sets_non_negative
    check (rest_between_sets_seconds is null or rest_between_sets_seconds >= 0),
  add constraint workout_warmup_exercises_rest_between_sides_non_negative
    check (rest_between_sides_seconds is null or rest_between_sides_seconds >= 0),
  add constraint workout_warmup_exercises_rest_after_non_negative
    check (rest_after_seconds is null or rest_after_seconds >= 0);

comment on column public.workout_warmup_exercises.duration_seconds is
  'Timed work in seconds. Empty with sets/reps means the exercise is not timed.';
comment on column public.workout_warmup_exercises.rest_after_seconds is
  'Seconds to pause after this exercise before the next.';
