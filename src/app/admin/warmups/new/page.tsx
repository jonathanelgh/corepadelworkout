import { createClient } from "@/utils/supabase/server";
import { WarmupForm } from "../warmup-form";
import { loadWarmupFormOptions } from "../load-form-options";

export const dynamic = "force-dynamic";

export default async function NewWarmupPage() {
  const supabase = await createClient();
  const options = await loadWarmupFormOptions(supabase);
  return <WarmupForm {...options} />;
}
