"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/utils/supabase/server";
import { getHasActivePro } from "@/lib/member/has-active-pro";
import { loadAiPrompt } from "@/lib/programs/ai-prompts";
import {
  type AiCoachToolName,
  type ChatHistoryMessage,
  type ProgramProposal,
  type WorkoutProposal,
} from "@/lib/programs/ai-coach-gemini";
import { chatWithAiCoachOpenAI } from "@/lib/programs/ai-coach-openai";
import {
  catalogForAiPayload,
  fetchProgramsCatalog,
  type ProgramCatalogRow,
} from "@/lib/programs/programs-catalog";
import { formatExerciseCatalogForPrompt, loadProgramAiContext } from "@/lib/programs/exercise-catalog";
import { withWarmupCatalogEntries } from "@/lib/warmups/apply";
import { formatWarmupLibraryForPrompt, loadWorkoutWarmups } from "@/lib/warmups/load";
import type { SwapExerciseOption } from "@/lib/programs/swap-exercises";
import { filterCatalogByTrainingLevel } from "@/lib/programs/exercise-level-eligibility";
import {
  buildMemberAiAthleteContext,
  loadProfileAiContext,
} from "@/lib/programs/profile-ai-context";
import {
  loadMemberCoachTrainingContext,
  memberTrainingContextBlock,
} from "@/lib/programs/load-member-coach-context";
import { MEMBER_AI_COACH_ENABLED } from "@/lib/member/member-ai-coach";
import { getIsAdminUser } from "@/utils/supabase/is-admin";
import { coachShouldCreateNew, coachShouldRecommendCatalogOnly, coachWantsRehabProgram } from "@/lib/programs/coach-intent";
import {
  buildConsultationState,
  buildConsultationPrompt,
  buildConsultationResponseText,
  coachWantsProgram,
  formatConsultationGuide,
  formatGenerationCoachBrief,
  getCurrentConsultationTopic,
  isConsultationComplete,
  isValidLocationSlug,
  sanitizeCoachChatReply,
  shouldRunConsultation,
  type ConsultationLocationOption,
  type ConsultationPrompt,
} from "@/lib/programs/coach-consultation";
import {
  ensureProgramProposalStructure,
  ensureWorkoutProposalStructure,
  resolveSessionEnforcementOptions,
} from "@/lib/programs/ensure-session-structure";
import { saveAiWorkoutProgram } from "@/lib/programs/save-ai-workout";
import { saveAiProgram } from "@/lib/programs/save-ai-program";
import { fetchProgramSessionsForProgram } from "@/lib/programs/program-sessions";
import { playHrefForSession } from "@/lib/programs/program-progress";

const MEMBER_TOOLS: AiCoachToolName[] = ["recommend_programs", "generate_workout", "generate_program"];

async function requireProMember() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: "You must be signed in.", supabase: null as null, user: null as null };
  }
  if (!(await getHasActivePro(supabase, user.id))) {
    return { error: "Pro membership required for AI Coach.", supabase: null as null, user: null as null };
  }
  return { error: null, supabase, user };
}

const COACH_COMING_SOON = "AI Coach is coming soon. Browse our programs in the meantime.";

async function memberCoachClosed(supabase: SupabaseClient, userId: string): Promise<boolean> {
  if (MEMBER_AI_COACH_ENABLED) return false;
  return !(await getIsAdminUser(supabase, userId));
}

function exercisesForLocation(
  exercises: Awaited<ReturnType<typeof loadProgramAiContext>>["exercises"],
  locationSlug: string | undefined,
  locations: ConsultationLocationOption[]
) {
  if (!locationSlug) return exercises;
  const loc = locations.find((l) => l.slug === locationSlug);
  if (!loc) return exercises;

  const atLocation = exercises.filter((e) => e.locationIds.includes(loc.id));
  if (atLocation.length > 0) return atLocation;

  if (locationSlug === "at-the-court") {
    const courtPortable = exercises.filter(
      (e) =>
        e.locationSlugs.includes("at-the-court") ||
        (e.locationSlugs.includes("home") && e.equipment.length === 0)
    );
    if (courtPortable.length > 0) return courtPortable;
  }

  return atLocation;
}

export type MemberCoachInitialData = {
  programsCatalog: ProgramCatalogRow[];
  equipmentOptions: string[];
  swapExercises: SwapExerciseOption[];
};

export async function loadMemberCoachData(): Promise<
  { ok: true; data: MemberCoachInitialData } | { error: string }
> {
  const auth = await requireProMember();
  if (auth.error || !auth.supabase || !auth.user) return { error: auth.error ?? "Unauthorized" };
  if (await memberCoachClosed(auth.supabase, auth.user.id)) {
    return { error: COACH_COMING_SOON };
  }

  try {
    const [programsCatalog, equipmentResult, aiContext] = await Promise.all([
      fetchProgramsCatalog(auth.supabase),
      auth.supabase.from("equipment").select("title").order("title", { ascending: true }),
      loadProgramAiContext(auth.supabase),
    ]);
    const equipmentOptions = (equipmentResult.data ?? [])
      .map((row) => (typeof row.title === "string" ? row.title.trim() : ""))
      .filter((title) => title.length > 0);
    const swapExercises = aiContext.exercises
      .filter((exercise) => exercise.status === "published")
      .map((exercise) => ({
        id: exercise.id,
        title: exercise.title,
        categories: exercise.categoryTypes,
        imageUrl: exercise.imageUrl,
        videoUrl: exercise.videoUrl,
      }))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
    return { ok: true, data: { programsCatalog, equipmentOptions, swapExercises } };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not load coach data." };
  }
}

export type SendMemberCoachMessageResult =
  | { type: "text"; text: string }
  | { type: "consultation"; text: string; prompt: ConsultationPrompt }
  | {
      type: "recommend_programs";
      introText: string;
      programs: ProgramCatalogRow[];
    }
  | { type: "program_proposal"; proposal: ProgramProposal; locationSlug?: string }
  | { type: "workout_proposal"; proposal: WorkoutProposal; locationSlug?: string }
  | { error: string };

export async function sendMemberCoachMessage(input: {
  history: ChatHistoryMessage[];
  userMessage: string;
  programsCatalog: ProgramCatalogRow[];
  /** Form submissions always build a program from the answers. */
  creationKind?: "program" | null;
}): Promise<SendMemberCoachMessageResult> {
  const auth = await requireProMember();
  if (auth.error || !auth.supabase || !auth.user) return { error: auth.error ?? "Unauthorized" };
  if (await memberCoachClosed(auth.supabase, auth.user.id)) {
    return { error: COACH_COMING_SOON };
  }

  const userMessage = input.userMessage.trim();
  if (!userMessage) return { error: "Message cannot be empty." };

  try {
    const ctx = await loadProgramAiContext(auth.supabase);
    const publishedExercises = ctx.exercises.filter((e) => e.status === "published");
    if (publishedExercises.length === 0) {
      return { error: "Workouts are temporarily unavailable. Please try again later." };
    }

    const { data: locationRows } = await auth.supabase
      .from("locations")
      .select("id, name, slug")
      .order("sort_order", { ascending: true });
    const locations: ConsultationLocationOption[] = (locationRows ?? []).map((row) => ({
      id: row.id as string,
      name: row.name as string,
      slug: row.slug as string,
    }));

    const { data: equipmentRows } = await auth.supabase
      .from("equipment")
      .select("title")
      .order("title", { ascending: true });
    const equipmentLibrary = (equipmentRows ?? [])
      .map((r) => (r.title as string)?.trim())
      .filter(Boolean);

    const userTexts: string[] = [];
    for (const m of input.history) {
      if (m.role === "user") userTexts.push(m.parts[0].text.trim());
    }
    userTexts.push(userMessage);

    const formProgram = input.creationKind === "program";
    const wantsProgram = formProgram || coachWantsProgram(userTexts);
    const wantsRehab = formProgram ? false : userTexts.some((t) => coachWantsRehabProgram(t));
    const wantsRecommend = formProgram
      ? false
      : coachShouldRecommendCatalogOnly(userMessage) || wantsProgram || wantsRehab;
    const wantsWorkoutCreate = formProgram
      ? false
      : !wantsRecommend &&
        (userTexts.some((t) => coachShouldCreateNew(t)) ||
          shouldRunConsultation(input.history, userMessage));

    const consultation = buildConsultationState(
      input.history,
      userMessage,
      equipmentLibrary,
      locations
    );
    const consultationComplete = isConsultationComplete(
      consultation,
      wantsProgram,
      equipmentLibrary
    );

    if ((wantsWorkoutCreate || wantsProgram) && !consultationComplete) {
      const topic = getCurrentConsultationTopic(consultation, wantsProgram);
      if (topic) {
        const prompt = buildConsultationPrompt(topic, locations, equipmentLibrary, wantsProgram);
        const text = buildConsultationResponseText(consultation, topic, prompt.question, locations);
        if (formProgram) {
          return { error: text || "Add the missing answer and try again." };
        }
        return { type: "consultation", text, prompt };
      }
    }

    const [profileContext, trainingContext] = await Promise.all([
      loadProfileAiContext(auth.supabase, auth.user.id),
      loadMemberCoachTrainingContext(auth.supabase, auth.user.id),
    ]);

    const userContextBlock =
      buildMemberAiAthleteContext(profileContext) + memberTrainingContextBlock(trainingContext);
    const warmups = await loadWorkoutWarmups(auth.supabase, { activeOnly: true });
    const enforcementOptions = {
      ...resolveSessionEnforcementOptions({
        locationSlug:
          consultation.locationSlug && isValidLocationSlug(consultation.locationSlug)
            ? consultation.locationSlug
            : undefined,
        athleteContext: userContextBlock,
        goal: [consultation.goal, userMessage].filter(Boolean).join("\n"),
      }),
      warmups,
    };
    const levelCap = enforcementOptions.trainingLevel ?? "beginner";

    const generationExercises = filterCatalogByTrainingLevel(
      consultationComplete && (wantsWorkoutCreate || formProgram)
        ? exercisesForLocation(publishedExercises, consultation.locationSlug, locations)
        : publishedExercises,
      levelCap
    );
    const structureCatalog = withWarmupCatalogEntries(generationExercises, publishedExercises, warmups);

    const catalogById = new Map(generationExercises.map((e) => [e.id, e.title]));
    const bothSidesByExerciseId = new Map(
      generationExercises.map((e) => [e.id, e.bothSides])
    );
    const exerciseCatalog = [formatExerciseCatalogForPrompt(generationExercises), formatWarmupLibraryForPrompt(warmups)]
      .filter(Boolean)
      .join("\n\n");

    const fullHistory: ChatHistoryMessage[] = [
      ...input.history,
      { role: "user", parts: [{ text: userMessage }] },
    ];

    const systemPromptTemplate = await loadAiPrompt(auth.supabase, "ai_member_coach_system");
    const inCreateFlow = wantsWorkoutCreate || wantsRecommend || wantsProgram;
    const consultationBrief = inCreateFlow
      ? formatConsultationGuide(consultation, wantsProgram, equipmentLibrary)
      : undefined;

    const forcedTool: AiCoachToolName | undefined =
      wantsWorkoutCreate && consultationComplete
        ? "generate_workout"
        : wantsProgram && consultationComplete
          ? "generate_program"
          : wantsRecommend && true
            ? "recommend_programs"
          : undefined;

    const coachParams = {
      programsCatalog: catalogForAiPayload(input.programsCatalog),
      exerciseCatalog,
      catalogById,
      bothSidesByExerciseId,
      systemPromptTemplate,
      userContextBlock,
      extraTemplateVars: {
        methodology_block:
          "(Methodology and hard generation rules are injected by the app below — follow those if anything conflicts.)",
      },
      creationOnly: inCreateFlow,
      consultationBrief,
      toolsEnabled:
        !inCreateFlow ||
        (wantsWorkoutCreate && consultationComplete) ||
        (wantsProgram && consultationComplete) ||
        (wantsRecommend && (!wantsProgram || consultationComplete)),
      audience: "member" as const,
      allowedTools: MEMBER_TOOLS,
    };

    const generationBrief =
      forcedTool != null
        ? formatGenerationCoachBrief(
            consultation,
            wantsProgram,
            forcedTool
          )
        : consultationBrief;

    const generationHistory: ChatHistoryMessage[] =
      forcedTool != null
        ? [
            {
              role: "user",
              parts: [
                {
                  text: [
                    consultation.goal ?? userMessage,
                    "",
                    `Consultation is complete. Call ${forcedTool} now using the consultation parameters in your instructions.`,
                  ].join("\n"),
                },
              ],
            },
          ]
        : fullHistory;

    let result = await chatWithAiCoachOpenAI({
      history: forcedTool != null ? generationHistory : fullHistory,
      ...coachParams,
      consultationBrief: generationBrief,
      forcedTool,
    });

    if (
      wantsWorkoutCreate &&
      !consultationComplete &&
      result.type === "functionCall" &&
      (result.name === "generate_workout" || result.name === "recommend_programs")
    ) {
      result = await chatWithAiCoachOpenAI({
        history: fullHistory,
        ...coachParams,
        toolsEnabled: false,
        consultationBrief: `${consultationBrief ?? ""}\n\n## Not ready to generate yet\nReply with one friendly question about the next missing topic. Do not call tools.`,
      });
    }

    if (forcedTool != null && result.type === "text") {
      result = await chatWithAiCoachOpenAI({
        history: [
          ...generationHistory,
          { role: "model", parts: [{ text: result.text }] },
          {
            role: "user",
            parts: [
              {
                text: `Call ${forcedTool} now. Return the tool call — do not reply with prose only.`,
              },
            ],
          },
        ],
        ...coachParams,
        consultationBrief: generationBrief,
        forcedTool,
      });
    }

    if (result.type === "text") {
      const cleaned = sanitizeCoachChatReply(result.text);
      const text = cleaned.trim() || result.text.trim();
      if (!text) throw new Error("AI returned an empty response. Try again.");
      return { type: "text", text };
    }

    if (result.name === "recommend_programs") {
      const idSet = new Set(result.args.program_ids);
      const programs = input.programsCatalog.filter((p) => idSet.has(p.id));
      return {
        type: "recommend_programs",
        introText: result.args.intro_text,
        programs,
      };
    }

    if (result.name === "generate_workout") {
      const { proposal } = ensureWorkoutProposalStructure(
        result.args,
        structureCatalog,
        {
          ...enforcementOptions,
          targetMinutes: consultation.minutes ?? null,
        }
      );
      return {
        type: "workout_proposal",
        proposal,
        locationSlug: consultation.locationSlug,
      };
    }

    if (result.name === "generate_program") {
      const located = {
        ...result.args,
        location_slug:
          consultation.locationSlug && isValidLocationSlug(consultation.locationSlug)
            ? consultation.locationSlug
            : result.args.location_slug,
      };
      const { proposal } = ensureProgramProposalStructure(located, structureCatalog, {
        ...enforcementOptions,
        targetMinutes: consultation.minutes ?? located.minutes_per_session ?? null,
      });
      return {
        type: "program_proposal",
        proposal,
        locationSlug: consultation.locationSlug,
      };
    }

    return { error: "Unexpected coach response. Try again." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Chat failed." };
  }
}

export type SaveMemberCoachWorkoutResult =
  | { ok: true; slug: string; title: string; playHref: string }
  | { error: string };

export type SaveMemberCoachProgramResult =
  | { ok: true; slug: string; title: string; playHref: string }
  | { error: string };

export async function saveMemberCoachWorkout(
  proposal: WorkoutProposal,
  options?: { locationSlug?: string }
): Promise<SaveMemberCoachWorkoutResult> {
  const auth = await requireProMember();
  if (auth.error || !auth.supabase || !auth.user) return { error: auth.error ?? "Unauthorized" };
  if (await memberCoachClosed(auth.supabase, auth.user.id)) {
    return { error: COACH_COMING_SOON };
  }

  try {
    const ctx = await loadProgramAiContext(auth.supabase);
    const publishedExercises = ctx.exercises.filter((e) => e.status === "published");
    const allowedExerciseIds = new Set(publishedExercises.map((e) => e.id));

    const { proposal: fixed } = ensureWorkoutProposalStructure(proposal, publishedExercises, {
      locationSlug: options?.locationSlug,
    });

    const saved = await saveAiWorkoutProgram(auth.supabase, fixed, {
      status: "published",
      allowedExerciseIds,
      createdByUserId: auth.user.id,
      locationSlug: options?.locationSlug,
    });

    const { sessions } = await fetchProgramSessionsForProgram(auth.supabase, saved.programId);
    const session = sessions[0];
    if (!session) {
      return { error: "Workout saved but session not found." };
    }

    revalidatePath("/member");
    revalidatePath("/programs");

    return {
      ok: true,
      slug: saved.slug,
      title: saved.title,
      playHref: playHrefForSession(saved.slug, session.id),
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not save workout." };
  }
}

export async function saveMemberCoachProgram(
  proposal: ProgramProposal,
  options?: { locationSlug?: string }
): Promise<SaveMemberCoachProgramResult> {
  const auth = await requireProMember();
  if (auth.error || !auth.supabase || !auth.user) return { error: auth.error ?? "Unauthorized" };
  if (await memberCoachClosed(auth.supabase, auth.user.id)) {
    return { error: COACH_COMING_SOON };
  }

  try {
    const ctx = await loadProgramAiContext(auth.supabase);
    const publishedExercises = ctx.exercises.filter((e) => e.status === "published");
    const allowedExerciseIds = new Set(publishedExercises.map((e) => e.id));

    const fixed: ProgramProposal = {
      ...proposal,
      location_slug: options?.locationSlug ?? proposal.location_slug,
      design_rationale: undefined,
    };

    const saved = await saveAiProgram(auth.supabase, fixed, {
      status: "published",
      allowedExerciseIds,
      durationWeeks: fixed.duration_weeks,
      sessionsPerWeek: fixed.sessions_per_week,
      minutesPerSession: fixed.minutes_per_session,
      createdByUserId: auth.user.id,
    });

    const { sessions } = await fetchProgramSessionsForProgram(auth.supabase, saved.programId);
    const session = sessions[0];
    if (!session) {
      return { error: "Program saved but first session not found." };
    }

    revalidatePath("/member");
    revalidatePath("/programs");

    return {
      ok: true,
      slug: saved.slug,
      title: saved.title,
      playHref: playHrefForSession(saved.slug, session.id),
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not save program." };
  }
}
