import {
  FunctionCallingMode,
  GoogleGenerativeAI,
  SchemaType,
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
} from "@google/generative-ai";
import { resolveGeminiModel } from "@/lib/gemini-config";
import { fillPromptTemplate } from "@/lib/programs/ai-prompts";
import { appendHardAiConstraints } from "@/lib/programs/ai-hard-constraints";
import { resolveProgramDurationWeeks } from "@/lib/programs/program-duration";
import {
  parseChoiceGroup,
  parseSessionPhase,
  type SessionPhase,
} from "@/lib/programs/session-phase";
import { normalizeAiExerciseRest } from "@/lib/programs/normalize-ai-exercise-prescription";
import { coerceRpeField } from "@/lib/programs/rpe";
import type { ProgramCatalogForAI } from "./programs-catalog";
import { AI_DESIGN_RATIONALE_FIELD_DESCRIPTION } from "@/lib/programs/ai-program-rules";

export type ChatHistoryMessage = {
  role: "user" | "model";
  parts: [{ text: string }];
};

export type WorkoutProposalExercise = {
  exercise_id: string;
  title: string;
  phase: SessionPhase;
  choice_group?: string;
  /** Timed work in seconds (preferred for warm-up — always 60s). */
  duration_seconds?: number;
  duration_minutes?: number;
  sets?: number;
  reps?: number;
  rest_between_sets_seconds?: number;
  rest_between_sides_seconds?: number;
  rest_after_seconds: number;
  load_prescription?: string;
  note?: string;
  rpe?: string;
  intensity?: string;
};

export type WorkoutProposal = {
  title: string;
  description: string;
  exercises: WorkoutProposalExercise[];
  /** Library warm-up chosen for this session. */
  warmup_id?: string;
  /** Optional coach explanation of structure / split choices (admin debug). */
  design_rationale?: string;
};

export type ProgramProposalSession = {
  name: string;
  description?: string;
  duration_minutes?: number;
  warmup_id?: string;
  exercises: WorkoutProposalExercise[];
};

export type ProgramProposal = {
  title: string;
  description: string;
  body?: string;
  duration_weeks: number;
  sessions_per_week: number;
  minutes_per_session?: number;
  location_slug?: string;
  sessions: ProgramProposalSession[];
  /** Optional coach explanation of weekly split / progression intent (admin debug). */
  design_rationale?: string;
};

export type RecommendProgramsArgs = {
  intro_text: string;
  program_ids: string[];
};

export type AiCoachChatResult =
  | { type: "text"; text: string }
  | { type: "functionCall"; name: "recommend_programs"; args: RecommendProgramsArgs }
  | { type: "functionCall"; name: "generate_workout"; args: WorkoutProposal }
  | { type: "functionCall"; name: "generate_program"; args: ProgramProposal };

export type AiCoachToolName = "recommend_programs" | "generate_workout" | "generate_program";

export function buildSystemInstruction(
  template: string,
  params: {
    programsCatalog: ProgramCatalogForAI[];
    exerciseCatalog: string;
    exerciseCount: number;
    userContextBlock: string;
    extraTemplateVars?: Record<string, string>;
  },
  options?: {
    creationOnly?: boolean;
    consultationBrief?: string;
    toolsEnabled?: boolean;
    omitProgramsCatalog?: boolean;
    audience?: "admin" | "member";
  }
): string {
  const catalogJson = options?.omitProgramsCatalog
    ? "[]"
    : JSON.stringify(params.programsCatalog, null, 0);

  let out = fillPromptTemplate(template, {
    user_context_block: params.userContextBlock,
    programs_catalog: catalogJson,
    exercise_catalog: params.exerciseCatalog,
    exercise_count: String(params.exerciseCount),
    exercise_titles: "",
    training_context_block: "",
    methodology_block: "",
    ...params.extraTemplateVars,
  });

  if (options?.consultationBrief?.trim()) {
    out += `\n\n${options.consultationBrief.trim()}`;
  }

  // Hard product rules always win over editable DB prompts (which may be stale).
  out = appendHardAiConstraints(out);

  if (options?.creationOnly) {
    const who = options.audience === "member" ? "The athlete" : "The admin";
    if (options.toolsEnabled === false) {
      out += `

## Consultation phase — text only
${who} wants a new workout or program ideas. Gather missing details with one short question per turn.
Tools are OFF this turn — reply with plain text only. Do not call generate_workout or recommend_programs${options.audience === "admin" ? " or generate_program" : ""}.
1–2 short sentences + one question. No praise filler, no repeating their brief back, never expose consultation_state.`;
    } else {
      out += `

## CRITICAL — this message is a creation request
${who} asked you to build or find something. Use generate_workout for a custom session${options.audience === "member" ? " or recommend_programs for multi-week library programs" : " or generate_program for a multi-week plan"}.
${options.audience === "admin" ? "Do NOT use recommend_programs when building something new." : "Do NOT invent multi-week programs — use recommend_programs for structured plans from the catalog. For rehab / injury programs: recommend pre-made rehab programs from the catalog and say custom AI rehab programs are coming soon."}
When the consultation block says CONSULTATION COMPLETE, you MUST call the tool in this turn — never reply with prose only.
During consultation: 1–2 short sentences + one question. No praise filler, never expose consultation_state.`;
    }
  }

  return out;
}

const TOOLS: FunctionDeclaration[] = [
  {
    name: "generate_program",
    description:
      "Create a full multi-week training program. Return ALL sessions for ALL weeks (duration_weeks × sessions_per_week). Decide structure, progression, variation, and deload across the block. Never recommend existing published programs.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        title: { type: SchemaType.STRING },
        description: { type: SchemaType.STRING, description: "Short summary for program cards" },
        body: { type: SchemaType.STRING, description: "Optional longer copy for the program detail page" },
        design_rationale: {
          type: SchemaType.STRING,
          description: AI_DESIGN_RATIONALE_FIELD_DESCRIPTION,
        },
        duration_weeks: {
          type: SchemaType.NUMBER,
          description:
            "Program length in weeks. Default 8. Use 2, 3, etc. when the brief/admin explicitly asks for a shorter or different block (1–16).",
        },
        sessions_per_week: {
          type: SchemaType.NUMBER,
          description: "Training sessions per week (typically 3).",
        },
        minutes_per_session: { type: SchemaType.NUMBER },
        location_slug: {
          type: SchemaType.STRING,
          description: "Location slug from the library (e.g. home, gym). Defaults to home.",
        },
        sessions: {
          type: SchemaType.ARRAY,
          description:
              "FULL PROGRAM: return exactly duration_weeks × sessions_per_week sessions in order (Week 1 Day 1 … through last week). Do NOT return only week-1 templates. Each session must include warmup/main/cooldown phases (counts are free).",
          items: {
            type: SchemaType.OBJECT,
            properties: {
              name: { type: SchemaType.STRING, description: "e.g. Week 1 — Day 1: Bilateral lower + push/pull" },
              description: { type: SchemaType.STRING },
              warmup_id: {
                type: SchemaType.STRING,
                description: "UUID of the warm-up library entry that best matches this session. Copy it exactly.",
              },
              duration_minutes: { type: SchemaType.NUMBER },
              exercises: {
          type: SchemaType.ARRAY,
          items: {
            type: SchemaType.OBJECT,
            properties: {
              exercise_id: {
                type: SchemaType.STRING,
                description: "UUID from the exercise catalog — copy exactly from [uuid] in catalog",
              },
              duration_seconds: {
                type: SchemaType.NUMBER,
                description:
                  "Timed work in seconds. For both_sides catalog exercises this is TOTAL for both sides (app splits evenly, e.g. 60 → 30s each). Warm-up/cool-down typically 30–60s.",
              },
              duration_minutes: { type: SchemaType.NUMBER, description: "Avoid — prefer duration_seconds" },
              sets: {
                type: SchemaType.NUMBER,
                description:
                  "Sets for strength, or timed rounds when repeating a timed bout. Omit for a single Time bout (duration_seconds only).",
              },
              reps: {
                type: SchemaType.NUMBER,
                description: "Reps per set. For both_sides: reps PER SIDE.",
              },
              rest_between_sets_seconds: {
                type: SchemaType.NUMBER,
                description:
                  "Rest between sets of the same exercise. Use strength-tag rest bands (often 60–180s for strength/power — never blanket 30s for heavy/explosive). Coach note must quote this exact number.",
              },
              rest_after_seconds: {
                type: SchemaType.NUMBER,
                description:
                  "Rest after the final set before the next exercise. Required on every exercise except the last in a session.",
              },
              phase: {
                type: SchemaType.STRING,
                description: "warmup, main, or cooldown — every exercise must have a phase",
              },
              choice_group: {
                type: SchemaType.STRING,
                description:
                  "Optional. Same value on 2–3 warmup or cooldown exercises = athlete picks one alternative.",
              },
              note: {
                type: SchemaType.STRING,
                description:
                  "Coach note. For sets×reps with 2+ sets include \"Rest N sec between sets\" (or both_sides: \"Rest N seconds after both sides are completed\") matching rest_between_sets_seconds. Add RPE only when effort must be athlete-regulated — not mobility/warm-up/cool-down/technique/standard isometric holds. Never invent kg/lb.",
              },
              rpe: {
                type: SchemaType.STRING,
                description:
                  'RPE when effort must be regulated (e.g. "7", "8-9"). Omit for mobility, warm-up, cool-down, technique, and standard isometric holds unless effort-based progression is required.',
              },
              intensity: {
                type: SchemaType.STRING,
                description:
                  'Short RPE/load cue when RPE applies (e.g. "RPE 7-8"). Omit when RPE is not used. Never invent kg/lb.',
              },
              load_prescription: {
                type: SchemaType.STRING,
                description:
                  "Leave blank. Athletes choose their own weight — never invent kg/lb amounts.",
              },
            },
            required: ["exercise_id", "rest_after_seconds", "phase"],
          },
        },
            },
            required: ["name", "exercises"],
          },
        },
      },
      required: [
        "title",
        "description",
        "design_rationale",
        "duration_weeks",
        "sessions_per_week",
        "sessions",
      ],
    },
  },
  {
    name: "generate_workout",
    description:
      "Create exactly one workout session (not an 8-week program). Decide the warmup/main/cooldown structure freely. Ensure every exercise has a phase (warmup/main/cooldown) and includes required technical fields. Use catalog UUIDs only.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        title: { type: SchemaType.STRING },
        description: { type: SchemaType.STRING },
        design_rationale: {
          type: SchemaType.STRING,
          description: AI_DESIGN_RATIONALE_FIELD_DESCRIPTION,
        },
        warmup_id: {
          type: SchemaType.STRING,
          description: "UUID of the warm-up library entry that best matches this workout. Copy it exactly.",
        },
        exercises: {
          type: SchemaType.ARRAY,
          items: {
            type: SchemaType.OBJECT,
            properties: {
              exercise_id: {
                type: SchemaType.STRING,
                description: "UUID from the exercise catalog — copy exactly from [uuid] in catalog",
              },
              duration_seconds: {
                type: SchemaType.NUMBER,
                description:
                  "Timed work in seconds. For both_sides: TOTAL for both sides (split evenly). Warm-up/cool-down typically 30–60s.",
              },
              duration_minutes: { type: SchemaType.NUMBER, description: "Avoid — prefer duration_seconds" },
              sets: {
                type: SchemaType.NUMBER,
                description:
                  "Sets for strength, or 2+ rounds for true timed intervals. Omit for a single continuous Time bout.",
              },
              reps: {
                type: SchemaType.NUMBER,
                description: "Reps per set. For both_sides: reps PER SIDE.",
              },
              rest_between_sets_seconds: {
                type: SchemaType.NUMBER,
                description:
                  "Rest between sets. Use strength-tag rest bands (often 60–180s for strength/power — never blanket 30s for heavy/explosive). Coach note must quote this exact number.",
              },
              rest_after_seconds: {
                type: SchemaType.NUMBER,
                description:
                  "Rest after the final set before the next exercise. Required except on the last exercise.",
              },
              phase: {
                type: SchemaType.STRING,
                description: "warmup, main, or cooldown — every exercise must have a phase",
              },
              choice_group: {
                type: SchemaType.STRING,
                description:
                  "Optional. Same value on 2–3 warmup or cooldown exercises = athlete picks one alternative.",
              },
              note: {
                type: SchemaType.STRING,
                description:
                  "Coach note. For sets×reps with 2+ sets include \"Rest N sec between sets\" (or both_sides after-both-sides cue) matching rest_between_sets_seconds. Add RPE only when effort must be athlete-regulated. Never invent kg/lb.",
              },
              rpe: {
                type: SchemaType.STRING,
                description:
                  'RPE when effort must be regulated (e.g. "7", "8-9"). Omit for mobility/warm-up/cool-down/technique/standard isometric holds unless effort-based progression is required.',
              },
              intensity: {
                type: SchemaType.STRING,
                description:
                  'Short RPE/load cue when RPE applies (e.g. "RPE 7-8"). Omit when RPE is not used. Never invent kg/lb.',
              },
              load_prescription: {
                type: SchemaType.STRING,
                description:
                  "Leave blank. Athletes choose their own weight — never invent kg/lb amounts.",
              },
            },
            required: ["exercise_id", "rest_after_seconds", "phase"],
          },
        },
      },
      required: ["title", "description", "design_rationale", "exercises"],
    },
  },
  {
    name: "recommend_programs",
    description:
      "Browse the existing published program catalog ONLY when the admin explicitly asks to find, recommend, list, or compare programs already in the library. Never use when they ask to create, build, make, or generate something new.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        intro_text: { type: SchemaType.STRING, description: "Short markdown intro before the cards" },
        program_ids: {
          type: SchemaType.ARRAY,
          items: { type: SchemaType.STRING },
          description: "1–5 program UUIDs from the catalog only",
        },
      },
      required: ["intro_text", "program_ids"],
    },
  },
];

function parseOptionalPositiveInt(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return Math.floor(v);
  return null;
}

function parseNonNegInt(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.ceil(v);
  return null;
}

function parseExerciseList(
  rawList: unknown,
  catalogById: Map<string, string>,
  bothSidesByExerciseId: Map<string, boolean> = new Map()
): WorkoutProposalExercise[] {
  const exercises: WorkoutProposalExercise[] = [];
  const seenIds = new Set<string>();

  if (!Array.isArray(rawList)) return exercises;

  for (const raw of rawList) {
    if (!raw || typeof raw !== "object") continue;
    const ex = raw as Record<string, unknown>;
    const exercise_id = typeof ex.exercise_id === "string" ? ex.exercise_id.trim() : "";
    if (!exercise_id || !/^[0-9a-f-]{36}$/i.test(exercise_id)) continue;
    if (!catalogById.has(exercise_id) || seenIds.has(exercise_id)) continue;
    seenIds.add(exercise_id);

    const restAfter = parseNonNegInt(ex.rest_after_seconds);
    const restBetween = parseNonNegInt(ex.rest_between_sets_seconds);
    const restBetweenSides = parseNonNegInt(ex.rest_between_sides_seconds);

    const rpe = coerceRpeField(ex.rpe) ?? undefined;
    const intensity =
      typeof ex.intensity === "string" && ex.intensity.trim() ? ex.intensity.trim() : undefined;

    exercises.push({
      exercise_id,
      title: catalogById.get(exercise_id)!,
      phase: parseSessionPhase(ex.phase),
      choice_group: parseChoiceGroup(ex.choice_group) ?? undefined,
      note: typeof ex.note === "string" && ex.note.trim() ? ex.note.trim() : undefined,
      load_prescription: undefined,
      duration_seconds:
        typeof ex.duration_seconds === "number" && Number.isFinite(ex.duration_seconds)
          ? Math.ceil(ex.duration_seconds)
          : undefined,
      duration_minutes:
        typeof ex.duration_minutes === "number" && Number.isFinite(ex.duration_minutes)
          ? Math.ceil(ex.duration_minutes)
          : undefined,
      sets: typeof ex.sets === "number" && Number.isFinite(ex.sets) ? Math.ceil(ex.sets) : undefined,
      reps: typeof ex.reps === "number" && Number.isFinite(ex.reps) ? Math.ceil(ex.reps) : undefined,
      rest_between_sets_seconds: restBetween ?? undefined,
      rest_between_sides_seconds: restBetweenSides ?? undefined,
      rest_after_seconds: restAfter ?? 0,
      rpe,
      intensity,
    });
  }

  return normalizeAiExerciseRest(exercises, { bothSidesByExerciseId });
}

export function parseWorkoutProposal(
  args: Record<string, unknown>,
  catalogById: Map<string, string>,
  bothSidesByExerciseId: Map<string, boolean>
): WorkoutProposal | null {
  const title = typeof args.title === "string" ? args.title.trim() : "";
  const description = typeof args.description === "string" ? args.description.trim() : "";
  if (!title || !description) return null;

  const exercises = parseExerciseList(args.exercises, catalogById, bothSidesByExerciseId);
  if (exercises.length === 0) return null;
  const design_rationale =
    typeof args.design_rationale === "string" ? args.design_rationale.trim() || undefined : undefined;
  const warmup_id = parseWarmupId(args.warmup_id);
  return { title, description, exercises, design_rationale, ...(warmup_id ? { warmup_id } : {}) };
}

function parseWarmupId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = value.trim();
  return /^[0-9a-f-]{36}$/i.test(id) ? id : undefined;
}

export function parseProgramProposal(
  args: Record<string, unknown>,
  catalogById: Map<string, string>,
  bothSidesByExerciseId: Map<string, boolean>
): ProgramProposal | null {
  const title = typeof args.title === "string" ? args.title.trim() : "";
  const description = typeof args.description === "string" ? args.description.trim() : "";
  const duration_weeks = resolveProgramDurationWeeks(args.duration_weeks);
  const sessions_per_week = parseOptionalPositiveInt(args.sessions_per_week) ?? 1;
  if (!title || !description) return null;

  const sessions: ProgramProposalSession[] = [];
  if (Array.isArray(args.sessions)) {
    for (const raw of args.sessions) {
      if (!raw || typeof raw !== "object") continue;
      const row = raw as Record<string, unknown>;
      const name = typeof row.name === "string" ? row.name.trim() : "";
      if (!name) continue;

      const exercises = parseExerciseList(row.exercises, catalogById, bothSidesByExerciseId);
      if (exercises.length === 0) continue;

      const warmup_id = parseWarmupId(row.warmup_id);
      sessions.push({
        name,
        description: typeof row.description === "string" ? row.description.trim() : undefined,
        ...(warmup_id ? { warmup_id } : {}),
        duration_minutes:
          typeof row.duration_minutes === "number" && Number.isFinite(row.duration_minutes)
            ? Math.ceil(row.duration_minutes)
            : undefined,
        exercises,
      });
    }
  }

  if (sessions.length === 0) return null;

  return {
    title,
    description,
    body: typeof args.body === "string" ? args.body.trim() : undefined,
    design_rationale:
      typeof args.design_rationale === "string"
        ? args.design_rationale.trim() || undefined
        : undefined,
    duration_weeks,
    sessions_per_week,
    minutes_per_session:
      typeof args.minutes_per_session === "number" && Number.isFinite(args.minutes_per_session)
        ? Math.ceil(args.minutes_per_session)
        : undefined,
    location_slug:
      typeof args.location_slug === "string" ? args.location_slug.trim().toLowerCase() : undefined,
    sessions,
  };
}

export function parseRecommendPrograms(args: Record<string, unknown>): RecommendProgramsArgs | null {
  const intro_text = typeof args.intro_text === "string" ? args.intro_text.trim() : "";
  if (!intro_text) return null;
  const program_ids: string[] = [];
  if (Array.isArray(args.program_ids)) {
    for (const id of args.program_ids) {
      if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) {
        program_ids.push(id);
      }
    }
  }
  if (program_ids.length === 0) return null;
  return { intro_text, program_ids: program_ids.slice(0, 5) };
}

export class IncompleteToolCallError extends Error {
  constructor(readonly toolName: string) {
    super(`Incomplete ${toolName} tool call`);
    this.name = "IncompleteToolCallError";
  }
}

export async function chatWithAiCoach(params: {
  history: ChatHistoryMessage[];
  programsCatalog: ProgramCatalogForAI[];
  exerciseCatalog: string;
  catalogById: Map<string, string>;
  bothSidesByExerciseId?: Map<string, boolean>;
  systemPromptTemplate: string;
  userContextBlock: string;
  extraTemplateVars?: Record<string, string>;
  creationOnly?: boolean;
  consultationBrief?: string;
  /** When false, model replies with text only (consultation Q&A). Default true. */
  toolsEnabled?: boolean;
  /** Force a single tool call (generation after consultation). */
  forcedTool?: AiCoachToolName;
  audience?: "admin" | "member";
  allowedTools?: AiCoachToolName[];
}): Promise<AiCoachChatResult> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const openaiModel = process.env.OPENAI_MODEL?.trim() ?? "gpt-4o-mini";
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not configured.");
  }

  if (params.catalogById.size === 0) {
    throw new Error("Your exercise library has no published exercises. Add and publish exercises first.");
  }

  const toolsEnabled = params.toolsEnabled !== false;
  const allowedToolSet = new Set<AiCoachToolName>(
    params.allowedTools ?? ["generate_program", "generate_workout", "recommend_programs"]
  );
  const filteredTools = TOOLS.filter((t) => allowedToolSet.has(t.name as AiCoachToolName));

  function emptyResponseError(response: GenerateContentResponse): Error {
    const candidate = response.candidates?.[0];
    const finishReason = candidate?.finishReason;
    const blocked = candidate?.safetyRatings?.some(
      (r) => r.probability === "HIGH" || r.probability === "MEDIUM"
    );
    if (finishReason === "SAFETY" || blocked) {
      return new Error("The AI blocked this response. Rephrase your message and try again.");
    }
    if (finishReason === "MAX_TOKENS") {
      return new Error("The AI response was cut off. Try a shorter message or try again.");
    }
    return new Error("AI returned an empty response. Try again.");
  }

  const activeTools =
    params.forcedTool != null
      ? filteredTools.filter((t) => t.name === params.forcedTool)
      : filteredTools;

  async function runTurn(
    creationOnly: boolean,
    history: ChatHistoryMessage[],
    turnToolsEnabled: boolean
  ): Promise<AiCoachChatResult> {
    const systemPrompt = buildSystemInstruction(
      params.systemPromptTemplate,
      {
        programsCatalog: params.programsCatalog,
        exerciseCatalog: params.exerciseCatalog,
        exerciseCount: params.catalogById.size,
        userContextBlock: params.userContextBlock,
        extraTemplateVars: params.extraTemplateVars,
      },
      {
        creationOnly,
        consultationBrief: params.consultationBrief,
        toolsEnabled: turnToolsEnabled,
        omitProgramsCatalog: params.forcedTool != null,
        audience: params.audience,
      }
    );

    const openaiMessages = [
      { role: "system" as const, content: systemPrompt },
      ...history.map((m) => ({
        role: m.role === "model" ? ("assistant" as const) : ("user" as const),
        content: m.parts?.[0]?.text ?? "",
      })),
    ];

    const tools = turnToolsEnabled
      ? activeTools.map((t) => ({
          type: "function" as const,
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters as unknown as Record<string, unknown>,
          },
        }))
      : undefined;

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: openaiModel,
        messages: openaiMessages,
        ...(tools ? { tools } : {}),
        ...(turnToolsEnabled && params.forcedTool
          ? {
              tool_choice: {
                type: "function",
                function: { name: params.forcedTool },
              },
            }
          : {}),
        max_completion_tokens: turnToolsEnabled ? 4096 : 2048,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(
        typeof (data as { error?: { message?: unknown } })?.error?.message ===
          "string"
          ? (data as { error?: { message?: string } }).error?.message
          : "OpenAI chat completion failed."
      );
    }

    const msg = data?.choices?.[0]?.message;
    if (!msg) throw new Error("Empty model response.");

    const toolCall = msg.tool_calls?.[0];
    if (toolCall?.function?.name) {
      const toolName = toolCall.function.name as AiCoachToolName;
      const rawArgs =
        typeof toolCall.function.arguments === "string"
          ? JSON.parse(toolCall.function.arguments)
          : toolCall.function.arguments ?? {};

      if (toolName === "recommend_programs") {
        const parsed = parseRecommendPrograms(rawArgs);
        if (parsed)
          return { type: "functionCall", name: "recommend_programs", args: parsed };
      }
      if (toolName === "generate_workout") {
        const parsed = parseWorkoutProposal(
          rawArgs,
          params.catalogById,
          params.bothSidesByExerciseId ?? new Map()
        );
        if (parsed)
          return { type: "functionCall", name: "generate_workout", args: parsed };
      }
      if (toolName === "generate_program") {
        const parsed = parseProgramProposal(
          rawArgs,
          params.catalogById,
          params.bothSidesByExerciseId ?? new Map()
        );
        if (parsed)
          return { type: "functionCall", name: "generate_program", args: parsed };
      }

      throw new IncompleteToolCallError(toolName);
    }

    const text = typeof msg.content === "string" ? msg.content.trim() : "";
    if (text) return { type: "text", text };

    throw new Error("AI returned an empty response.");
  }

  function isRetryableGenerationError(err: unknown): boolean {
    if (err instanceof IncompleteToolCallError) return true;
    if (err instanceof Error) {
      return (
        err.message.includes("empty response") ||
        err.message.includes("cut off")
      );
    }
    return false;
  }

  async function runTurnWithToolRetries(
    creationOnly: boolean,
    initialHistory: ChatHistoryMessage[],
    turnToolsEnabled: boolean
  ): Promise<AiCoachChatResult> {
    let history = initialHistory;
    const toolName = params.forcedTool ?? "generate_program";
    const retryMessages = [
      `Call ${toolName} now with a complete payload. Copy every exercise_id exactly from catalog UUIDs in square brackets. Include title, description, and exercises with phase, rest_after_seconds (between exercises), rest_between_sets_seconds for sets×reps with sets >= 2 plus a matching note cue (\"Rest N sec between sets\" or both_sides after-both-sides), and rest_between_sets_seconds when using timed sets (duration + sets >= 2). Set rpe only when effort must be athlete-regulated.`,
      `Your previous response was empty or incomplete. Call ${toolName} again with a compact payload. For programs: return ALL sessions for ALL weeks (duration_weeks × sessions_per_week). Each session needs a main block and cooldown. Set warmup_id and omit warmup-phase exercises only when a library warm-up matches the session location. Otherwise write the warmup yourself. Include the required technical fields.`,
      `Final attempt: call ${toolName} only — no prose. Use fewer exercises per session if needed, but return a valid complete tool call.`,
    ];

    for (let attempt = 0; attempt <= retryMessages.length; attempt++) {
      try {
        return await runTurn(creationOnly, history, turnToolsEnabled);
      } catch (err) {
        if (!isRetryableGenerationError(err) || attempt >= retryMessages.length) {
          if (err instanceof IncompleteToolCallError || isRetryableGenerationError(err)) {
            throw new Error(
              "The coach could not finish the draft after several tries. Click send or try again — no need to re-enter consultation answers."
            );
          }
          throw err;
        }
        history = [
          ...history,
          { role: "user", parts: [{ text: retryMessages[attempt]! }] },
        ];
      }
    }

    throw new Error("Generation failed. Please try again.");
  }

  async function runTurnWithRetry(
    creationOnly: boolean,
    history: ChatHistoryMessage[],
    turnToolsEnabled: boolean
  ): Promise<AiCoachChatResult> {
    if (turnToolsEnabled && creationOnly) {
      return runTurnWithToolRetries(creationOnly, history, turnToolsEnabled);
    }
    try {
      return await runTurn(creationOnly, history, turnToolsEnabled);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (!message.includes("empty response")) throw err;
      return runTurn(creationOnly, [
        ...history,
        {
          role: "user",
          parts: [{ text: "Please reply with a short helpful message (one question if gathering details)." }],
        },
      ], turnToolsEnabled);
    }
  }

  const creationOnly = params.creationOnly === true;
  const first = await runTurnWithRetry(creationOnly, params.history, toolsEnabled);
  if (
    creationOnly &&
    first.type === "functionCall" &&
    first.name === "recommend_programs"
  ) {
    const second = await runTurnWithRetry(true, params.history, toolsEnabled);
    if (second.type === "functionCall" && second.name === "recommend_programs") {
      throw new Error(
        "The coach tried to recommend existing programs instead of creating a new one. Please try again with your program details (duration, frequency, goals)."
      );
    }
    return second;
  }

  return first;
}
