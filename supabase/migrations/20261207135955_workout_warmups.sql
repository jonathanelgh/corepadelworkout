-- Admin-built warm-ups for AI programs. Labels match the exercise taxonomy so a workout can pick a suitable warm-up.

create table public.workout_warmups (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  exercise_level_id uuid references public.exercise_levels (id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index workout_warmups_exercise_level_id_idx on public.workout_warmups (exercise_level_id);

create table public.workout_warmup_exercises (
  warmup_id uuid not null references public.workout_warmups (id) on delete cascade,
  exercise_id uuid not null references public.exercises (id) on delete restrict,
  sort_order integer not null default 0,
  primary key (warmup_id, exercise_id)
);

create index workout_warmup_exercises_exercise_id_idx on public.workout_warmup_exercises (exercise_id);

create table public.workout_warmup_locations (
  warmup_id uuid not null references public.workout_warmups (id) on delete cascade,
  location_id uuid not null references public.locations (id) on delete restrict,
  sort_order integer not null default 0,
  primary key (warmup_id, location_id)
);

create index workout_warmup_locations_location_id_idx on public.workout_warmup_locations (location_id);

create table public.workout_warmup_equipment (
  warmup_id uuid not null references public.workout_warmups (id) on delete cascade,
  equipment_id uuid not null references public.equipment (id) on delete restrict,
  sort_order integer not null default 0,
  primary key (warmup_id, equipment_id)
);

create index workout_warmup_equipment_equipment_id_idx on public.workout_warmup_equipment (equipment_id);

create table public.workout_warmup_category_type_links (
  warmup_id uuid not null references public.workout_warmups (id) on delete cascade,
  exercise_category_type_id uuid not null references public.exercise_category_types (id) on delete restrict,
  sort_order integer not null default 0,
  primary key (warmup_id, exercise_category_type_id)
);

create index workout_warmup_category_type_links_type_idx
  on public.workout_warmup_category_type_links (exercise_category_type_id);

create table public.workout_warmup_movement_pattern_links (
  warmup_id uuid not null references public.workout_warmups (id) on delete cascade,
  movement_pattern_id uuid not null references public.movement_patterns (id) on delete restrict,
  sort_order integer not null default 0,
  primary key (warmup_id, movement_pattern_id)
);

create index workout_warmup_movement_pattern_links_pattern_idx
  on public.workout_warmup_movement_pattern_links (movement_pattern_id);

create table public.workout_warmup_body_region_links (
  warmup_id uuid not null references public.workout_warmups (id) on delete cascade,
  body_region_id uuid not null references public.body_regions (id) on delete restrict,
  sort_order integer not null default 0,
  primary key (warmup_id, body_region_id)
);

create index workout_warmup_body_region_links_region_idx
  on public.workout_warmup_body_region_links (body_region_id);

create table public.workout_warmup_body_part_links (
  warmup_id uuid not null references public.workout_warmups (id) on delete cascade,
  body_part_id uuid not null references public.body_parts (id) on delete restrict,
  sort_order integer not null default 0,
  primary key (warmup_id, body_part_id)
);

create index workout_warmup_body_part_links_part_idx
  on public.workout_warmup_body_part_links (body_part_id);

alter table public.workout_warmups enable row level security;
alter table public.workout_warmup_exercises enable row level security;
alter table public.workout_warmup_locations enable row level security;
alter table public.workout_warmup_equipment enable row level security;
alter table public.workout_warmup_category_type_links enable row level security;
alter table public.workout_warmup_movement_pattern_links enable row level security;
alter table public.workout_warmup_body_region_links enable row level security;
alter table public.workout_warmup_body_part_links enable row level security;

grant select, insert, update, delete on public.workout_warmups to authenticated;
grant select, insert, update, delete on public.workout_warmup_exercises to authenticated;
grant select, insert, update, delete on public.workout_warmup_locations to authenticated;
grant select, insert, update, delete on public.workout_warmup_equipment to authenticated;
grant select, insert, update, delete on public.workout_warmup_category_type_links to authenticated;
grant select, insert, update, delete on public.workout_warmup_movement_pattern_links to authenticated;
grant select, insert, update, delete on public.workout_warmup_body_region_links to authenticated;
grant select, insert, update, delete on public.workout_warmup_body_part_links to authenticated;

create policy workout_warmups_select on public.workout_warmups
  for select to authenticated using (true);
create policy workout_warmups_insert on public.workout_warmups
  for insert to authenticated with check ((select public.is_admin()));
create policy workout_warmups_update on public.workout_warmups
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy workout_warmups_delete on public.workout_warmups
  for delete to authenticated using ((select public.is_admin()));

create policy workout_warmup_exercises_select on public.workout_warmup_exercises
  for select to authenticated using (true);
create policy workout_warmup_exercises_insert on public.workout_warmup_exercises
  for insert to authenticated with check ((select public.is_admin()));
create policy workout_warmup_exercises_update on public.workout_warmup_exercises
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy workout_warmup_exercises_delete on public.workout_warmup_exercises
  for delete to authenticated using ((select public.is_admin()));

create policy workout_warmup_locations_select on public.workout_warmup_locations
  for select to authenticated using (true);
create policy workout_warmup_locations_insert on public.workout_warmup_locations
  for insert to authenticated with check ((select public.is_admin()));
create policy workout_warmup_locations_update on public.workout_warmup_locations
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy workout_warmup_locations_delete on public.workout_warmup_locations
  for delete to authenticated using ((select public.is_admin()));

create policy workout_warmup_equipment_select on public.workout_warmup_equipment
  for select to authenticated using (true);
create policy workout_warmup_equipment_insert on public.workout_warmup_equipment
  for insert to authenticated with check ((select public.is_admin()));
create policy workout_warmup_equipment_update on public.workout_warmup_equipment
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy workout_warmup_equipment_delete on public.workout_warmup_equipment
  for delete to authenticated using ((select public.is_admin()));

create policy workout_warmup_category_type_links_select on public.workout_warmup_category_type_links
  for select to authenticated using (true);
create policy workout_warmup_category_type_links_insert on public.workout_warmup_category_type_links
  for insert to authenticated with check ((select public.is_admin()));
create policy workout_warmup_category_type_links_update on public.workout_warmup_category_type_links
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy workout_warmup_category_type_links_delete on public.workout_warmup_category_type_links
  for delete to authenticated using ((select public.is_admin()));

create policy workout_warmup_movement_pattern_links_select on public.workout_warmup_movement_pattern_links
  for select to authenticated using (true);
create policy workout_warmup_movement_pattern_links_insert on public.workout_warmup_movement_pattern_links
  for insert to authenticated with check ((select public.is_admin()));
create policy workout_warmup_movement_pattern_links_update on public.workout_warmup_movement_pattern_links
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy workout_warmup_movement_pattern_links_delete on public.workout_warmup_movement_pattern_links
  for delete to authenticated using ((select public.is_admin()));

create policy workout_warmup_body_region_links_select on public.workout_warmup_body_region_links
  for select to authenticated using (true);
create policy workout_warmup_body_region_links_insert on public.workout_warmup_body_region_links
  for insert to authenticated with check ((select public.is_admin()));
create policy workout_warmup_body_region_links_update on public.workout_warmup_body_region_links
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy workout_warmup_body_region_links_delete on public.workout_warmup_body_region_links
  for delete to authenticated using ((select public.is_admin()));

create policy workout_warmup_body_part_links_select on public.workout_warmup_body_part_links
  for select to authenticated using (true);
create policy workout_warmup_body_part_links_insert on public.workout_warmup_body_part_links
  for insert to authenticated with check ((select public.is_admin()));
create policy workout_warmup_body_part_links_update on public.workout_warmup_body_part_links
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy workout_warmup_body_part_links_delete on public.workout_warmup_body_part_links
  for delete to authenticated using ((select public.is_admin()));

comment on table public.workout_warmups is
  'Reusable warm-ups. Taxonomy labels match exercises so AI can choose one for a generated workout.';
