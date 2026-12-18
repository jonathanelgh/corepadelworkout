import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import {
  OPENAI_CHAT_LIKE,
  requireOpenAiApiKey,
  resolveOpenAiModel,
  resolveOpenAiReasoningEffort,
} from "@/lib/openai-config";
import {
  buildSystemInstruction,
  IncompleteToolCallError,
  parseProgramProposal,
  parseRecommendPrograms,
  parseWorkoutProposal,
  type AiCoachChatResult,
  type AiCoachToolName,
  type ChatHistoryMessage,
} from "@/lib/programs/ai-coach-gemini";
import type { ProgramCatalogForAI } from "@/lib/programs/programs-catalog";
import { AI_DESIGN_RATIONALE_FIELD_DESCRIPTION } from "@/lib/programs/ai-program-rules";

type FunctionTool = Extract<ChatCompletionTool, { type: "function" }>;

/** Responses API function-tool shape (flat, not chat.completions nested). */
export type ResponsesFunctionTool = {
  type: "function";
  name: string;
  description?: string;
  parameters: Record<string, unknown> | null;
  strict: boolean;
};

export function toResponsesFunctionTools(tools: FunctionTool[]): ResponsesFunctionTool[] {
  return tools.map((t) => ({
    type: "function" as const,
    name: t.function.name,
    description: t.function.description,
    parameters: (t.function.parameters ?? null) as Record<string, unknown> | null,
    strict: false,
  }));
}

const EXERCISE_PROPERTIES = {
  exercise_id: {
    type: "string",
    description: "UUID from the exercise catalog — copy exactly from [uuid] in catalog",
  },
  duration_seconds: {
    type: "number",
    description:
      "Timed work in seconds. For both_sides catalog exercises this is TOTAL for both sides (app splits evenly). Warm-up/cool-down typically 30–60s.",
  },
  duration_minutes: { type: "number", description: "Avoid — prefer duration_seconds" },
  sets: {
    type: "number",
    description:
      "Sets for sets×reps, or timed rounds when repeating a timed bout. Omit or leave unset for a single continuous Time bout (duration_seconds only — no rest_between_sets). Use 2+ only for true intervals with rest between rounds.",
  },
  reps: {
    type: "number",
    description: "Reps per set. For both_sides: reps PER SIDE.",
  },
  rest_between_sets_seconds: {
    type: "number",
    description:
      "Rest between sets/rounds when sets > 1. Use the strength-tag rest matrix (often 60–180s for strength/power — never blanket 30s for heavy/explosive work). The coach note must quote this exact number.",
  },
  rest_between_sides_seconds: {
    type: "number",
    description:
      "Required when the catalog exercise is both_sides AND timed: rest when switching sides (must be > 0).",
    minimum: 1,
  },
  rest_after_seconds: {
    type: "number",
    description:
      "Rest after the final set before the next exercise. Required on every exercise except the last in a session.",
  },
  phase: {
    type: "string",
    description: "warmup, main, or cooldown — every exercise must have a phase",
  },
  choice_group: {
    type: "string",
    description:
      "Optional. Same value on 2–3 exercises = athlete picks one alternative.",
  },
  note: {
    type: "string",
    description:
      "Coach note shown in-workout. For sets×reps with 2+ sets always include \"Rest N sec between sets\" (or for both_sides: \"Rest N seconds after both sides are completed\") where N matches rest_between_sets_seconds exactly. Add RPE load guidance only when effort must be athlete-regulated (weighted strength, conditioning, repeated explosive work) — not for mobility/warm-up/cool-down/technique/standard isometric holds. Never invent kg/lb or week-to-week progression text.",
  },
  rpe: {
    type: "string",
    description:
      "Rate of Perceived Exertion when effort must be regulated (e.g. \"7\", \"8-9\"). Omit for mobility, warm-up, cool-down, technique drills, and standard isometric holds unless effort-based progression is required.",
  },
  intensity: {
    type: "string",
    description:
      "Optional legacy field — prefer structured rpe instead. Omit when unused.",
  },
  load_prescription: {
    type: "string",
    description: "Leave blank. Athletes choose their own weight — never invent kg/lb amounts.",
  },
} as const;

const OPENAI_TOOLS: FunctionTool[] = [
  {
    type: "function",
    function: {
      name: "generate_program",
      description:
        "Create a full multi-week training program. Return ALL sessions for ALL weeks (duration_weeks × sessions_per_week). You decide structure, progression, variation, and deload across the block. Use catalog UUIDs only. Never recommend existing published programs.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string", description: "Short summary for program cards" },
          body: { type: "string", description: "Optional longer copy for the program detail page" },
          design_rationale: {
            type: "string",
            description: AI_DESIGN_RATIONALE_FIELD_DESCRIPTION,
          },
          duration_weeks: {
            type: "number",
            description:
              "Program length in weeks. Default 8. Use 2, 3, etc. when the brief/admin explicitly asks for a shorter or different block (1–16).",
          },
          sessions_per_week: {
            type: "number",
            description: "Training sessions per week (honor the brief).",
          },
          minutes_per_session: { type: "number" },
          location_slug: {
            type: "string",
            description: "Location slug from the library (e.g. home, gym). Defaults to home.",
          },
          sessions: {
            type: "array",
            description:
              "FULL PROGRAM: return exactly duration_weeks × sessions_per_week sessions in order (Week 1 Day 1, Week 1 Day 2, … through the last week). Do NOT return only week-1 templates. Decide warmup/main/cooldown freely per session; progress and vary across weeks as appropriate.",
            items: {
              type: "object",
              properties: {
                name: {
                  type: "string",
                  description: "e.g. Week 1 — Day 1: Bilateral lower + push/pull",
                },
                description: { type: "string" },
                duration_minutes: { type: "number" },
                warmup_id: {
                  type: "string",
                  description: "UUID of the warm-up library entry that best matches this session. Copy it exactly.",
                },
                exercises: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: EXERCISE_PROPERTIES,
                    required: [
                      "exercise_id",
                      "rest_after_seconds",
                      "phase",
                    ],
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
  },
  {
    type: "function",
    function: {
      name: "generate_workout",
      description:
        "Create exactly one workout session (not a multi-week program). You decide warmup/main/cooldown structure, exercise selection, volume, intensity, and rest based on the athlete brief. Use catalog UUIDs only.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          design_rationale: {
            type: "string",
            description: AI_DESIGN_RATIONALE_FIELD_DESCRIPTION,
          },
          warmup_id: {
            type: "string",
            description: "UUID of the warm-up library entry that best matches this workout. Copy it exactly.",
          },
          exercises: {
            type: "array",
            items: {
              type: "object",
              properties: EXERCISE_PROPERTIES,
              required: [
                "exercise_id",
                "rest_after_seconds",
                "phase",
              ],
            },
          },
        },
        required: ["title", "description", "design_rationale", "exercises"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "recommend_programs",
      description:
        "Browse the existing published program catalog ONLY when the admin explicitly asks to find, recommend, list, or compare programs already in the library. Never use when they ask to create, build, make, or generate something new.",
      parameters: {
        type: "object",
        properties: {
          intro_text: { type: "string", description: "Short markdown intro before the cards" },
          program_ids: {
            type: "array",
            items: { type: "string" },
            description: "1–5 program UUIDs from the catalog only",
          },
        },
        required: ["intro_text", "program_ids"],
      },
    },
  },
];

/** Tool schemas for OpenAI function calling (used by Edge Function wiring). */
export function getAiCoachOpenAiTools(): FunctionTool[] {
  return OPENAI_TOOLS;
}

function toOpenAiMessages(history: ChatHistoryMessage[]): ChatCompletionMessageParam[] {
  return history.map((m) => ({
    role: m.role === "model" ? "assistant" : "user",
    content: m.parts.map((p) => p.text).join("\n"),
  }));
}

function parseToolArgsJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function chatWithAiCoachOpenAI(params: {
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
  toolsEnabled?: boolean;
  forcedTool?: AiCoachToolName;
  audience?: "admin" | "member";
  allowedTools?: AiCoachToolName[];
}): Promise<AiCoachChatResult> {
  const apiKey = requireOpenAiApiKey();

  if (params.catalogById.size === 0) {
    throw new Error("Your exercise library has no published exercises. Add and publish exercises first.");
  }

  const toolsEnabled = params.toolsEnabled !== false;
  const allowedToolSet = new Set<AiCoachToolName>(
    params.allowedTools ?? ["generate_program", "generate_workout", "recommend_programs"]
  );
  const filteredTools = OPENAI_TOOLS.filter((t) =>
    allowedToolSet.has(t.function.name as AiCoachToolName)
  );
  const activeTools: FunctionTool[] =
    params.forcedTool != null
      ? filteredTools.filter((t) => t.function.name === params.forcedTool)
      : filteredTools;

  const client = new OpenAI({ apiKey });
  const model = resolveOpenAiModel();
  const reasoningEffort = resolveOpenAiReasoningEffort();

  async function runTurn(
    creationOnly: boolean,
    history: ChatHistoryMessage[],
    turnToolsEnabled: boolean
  ): Promise<AiCoachChatResult> {
    const system = buildSystemInstruction(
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

    // Chat Completions + function tools requires reasoning_effort "none" on GPT-5.6,
    // which is not ChatGPT-like. Use Responses with configurable reasoning effort
    // (default low for cost) and omit temperature/top_p so sampling matches chat.
    if (turnToolsEnabled) {
      const response = await client.responses.create({
        model,
        instructions: system,
        input: toOpenAiMessages(history).map((m) => ({
          role: m.role as "user" | "assistant",
          content: typeof m.content === "string" ? m.content : "",
        })),
        tools: toResponsesFunctionTools(activeTools),
        tool_choice: params.forcedTool
          ? { type: "function" as const, name: params.forcedTool }
          : ("auto" as const),
        reasoning: { effort: reasoningEffort },
        max_output_tokens: OPENAI_CHAT_LIKE.maxOutputTokensTools,
      });

      let failedToolName: string | undefined;
      for (const item of response.output ?? []) {
        if (item.type !== "function_call") continue;
        failedToolName = item.name;
        const args = parseToolArgsJson(item.arguments ?? "");
        if (!args) continue;

        if (item.name === "recommend_programs") {
          const parsed = parseRecommendPrograms(args);
          if (parsed) return { type: "functionCall", name: "recommend_programs", args: parsed };
        }
        if (item.name === "generate_workout") {
          const parsed = parseWorkoutProposal(
            args,
            params.catalogById,
            params.bothSidesByExerciseId ?? new Map()
          );
          if (parsed) return { type: "functionCall", name: "generate_workout", args: parsed };
        }
        if (item.name === "generate_program") {
          const parsed = parseProgramProposal(
            args,
            params.catalogById,
            params.bothSidesByExerciseId ?? new Map()
          );
          if (parsed) return { type: "functionCall", name: "generate_program", args: parsed };
        }
      }

      const text =
        typeof response.output_text === "string" ? response.output_text.trim() : "";
      if (text) return { type: "text", text };

      if (failedToolName) {
        throw new IncompleteToolCallError(failedToolName);
      }
      if (response.status === "incomplete") {
        throw new Error("The AI response was cut off. Try a shorter message or try again.");
      }
      throw new Error("AI returned an empty response. Try again.");
    }

    // Text-only consultation turns: Chat Completions with ChatGPT-like defaults
    // (omit temperature / top_p / reasoning_effort overrides).
    const response = await client.chat.completions.create({
      model,
      messages: [{ role: "system", content: system }, ...toOpenAiMessages(history)],
      max_completion_tokens: OPENAI_CHAT_LIKE.maxOutputTokensChat,
    });

    const message = response.choices[0]?.message;
    if (!message) {
      throw new Error("AI returned an empty response. Try again.");
    }

    const text = message.content?.trim();
    if (text) return { type: "text", text };

    const finish = response.choices[0]?.finish_reason;
    if (finish === "length") {
      throw new Error("The AI response was cut off. Try a shorter message or try again.");
    }
    throw new Error("AI returned an empty response. Try again.");
  }

  function isRetryableGenerationError(err: unknown): boolean {
    if (err instanceof IncompleteToolCallError) return true;
    if (err instanceof Error) {
      return err.message.includes("empty response") || err.message.includes("cut off");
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
      `Call ${toolName} now with a complete payload. Copy every exercise_id exactly from catalog UUIDs in square brackets. Include title, description, and exercises with phase, rest_after_seconds, plus sets/reps or duration as appropriate. For multi-set work include rest_between_sets_seconds AND a matching \"Rest N sec between sets\" (or both_sides after-both-sides cue) in note. Set rpe/intensity only when effort must be athlete-regulated. For both_sides timed work include rest_between_sides_seconds > 0.`,
      `Your previous response was empty or incomplete. Call ${toolName} again with a compact but complete payload. For programs: return ALL sessions for ALL weeks (duration_weeks × sessions_per_week) — not week-1 templates only. Each session needs a main block and cooldown. Set warmup_id and omit warmup-phase exercises only when a library warm-up matches the session location. Otherwise write the warmup yourself.`,
      `Final attempt: call ${toolName} only — no prose. Keep the payload complete and valid. For programs include every week.`,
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
        history = [...history, { role: "user", parts: [{ text: retryMessages[attempt]! }] }];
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
      return runTurn(
        creationOnly,
        [
          ...history,
          {
            role: "user",
            parts: [
              {
                text: "Please reply with a short helpful message (one question if gathering details).",
              },
            ],
          },
        ],
        turnToolsEnabled
      );
    }
  }

  const creationOnly = params.creationOnly === true;
  const first = await runTurnWithRetry(creationOnly, params.history, toolsEnabled);
  if (creationOnly && first.type === "functionCall" && first.name === "recommend_programs") {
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
