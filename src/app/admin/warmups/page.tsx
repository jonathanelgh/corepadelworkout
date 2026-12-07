import Link from "next/link";
import { Plus } from "lucide-react";
import { createClient } from "@/utils/supabase/server";
import { loadWorkoutWarmups } from "@/lib/warmups/load";
import { deleteWarmup } from "./actions";

export const dynamic = "force-dynamic";

export default async function WarmupsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();
  let warmups: Awaited<ReturnType<typeof loadWorkoutWarmups>> = [];
  let loadError: string | null = null;
  try {
    warmups = await loadWorkoutWarmups(supabase);
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Could not load warm-ups.";
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-gray-50">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold text-gray-900">Warm-ups</h1>
            <p className="mt-1 max-w-2xl text-sm text-gray-500">
              Build a warm-up from exercises, then label it the same way you label an exercise. AI programs use those labels to choose a warm-up.
            </p>
          </div>
          <Link
            href="/admin/warmups/new"
            className="inline-flex shrink-0 items-center gap-2 rounded-full bg-black px-4 py-2 text-sm font-medium text-white"
          >
            <Plus className="h-4 w-4" />
            Add warm-up
          </Link>
        </div>
        {sp.error ? <p className="text-sm text-red-600">{sp.error}</p> : null}
        {loadError ? <p className="text-sm text-red-600">{loadError}</p> : null}
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-3 font-medium">Title</th>
                <th className="px-4 py-3 font-medium">Exercises</th>
                <th className="px-4 py-3 font-medium">Labels</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {warmups.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-gray-500">
                    No warm-ups yet.
                  </td>
                </tr>
              ) : (
                warmups.map((warmup) => {
                  const labels = [
                    ...warmup.locationNames,
                    warmup.levelName,
                    ...warmup.categoryTypes,
                    ...warmup.movementPatterns,
                    ...warmup.bodyRegions,
                  ].filter(Boolean);
                  return (
                    <tr key={warmup.id} className="border-b border-gray-100 last:border-0">
                      <td className="px-4 py-3 font-medium">
                        <Link href={`/admin/warmups/${warmup.id}/edit`} className="hover:underline">
                          {warmup.title}
                        </Link>
                      </td>
                      <td className="px-4 py-3">{warmup.exerciseIds.length}</td>
                      <td className="px-4 py-3 text-gray-600">{labels.slice(0, 4).join(", ") || "-"}</td>
                      <td className="px-4 py-3">{warmup.active ? "Active" : "Inactive"}</td>
                      <td className="px-4 py-3 text-right">
                        <form action={deleteWarmup}>
                          <input type="hidden" name="id" value={warmup.id} />
                          <button type="submit" className="text-sm text-red-600 hover:underline">
                            Delete
                          </button>
                        </form>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
