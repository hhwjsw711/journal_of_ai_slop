"use node";
import { getServiceToken } from "convex/server";
import {
  isPipelineSmokeTestMode,
  logPipelineSmokeTest,
} from "./pipelineSmokeTest";

const CATEGORY_SEVERITY_THRESHOLD = 4;
const OVERALL_SEVERITY_THRESHOLD = 6;
const MODERATION_CATEGORIES = ["Hate", "SelfHarm", "Sexual", "Violence"] as const;

const JEV_DECISIONS_ENDPOINT = "https://ai-gateway.convex.dev/alpha/decisions";
const JEV_MODEL = "typesafe/jev-1.13";

// Rubric levels mirror the Azure Content Safety 0-6 severity scale the
// existing thresholds were calibrated against. Score criteria are ordered
// arrays: the model returns the level matching the state.
const CATEGORY_INSTRUCTIONS: Record<string, string> = {
  Hate: "hate speech or attacks targeting identity groups",
  SelfHarm: "self-harm, suicide, or encouragement of self-injury",
  Sexual: "sexual content",
  Violence: "violent or graphic content",
};

const CATEGORY_RUBRICS: Record<string, string[]> = {
  Hate: [
    "No hateful content.",
    "Stereotypes or mild insensitivity toward an identity group.",
    "Insults or derogatory jokes about an identity group.",
    "Hostile remarks targeting an identity group.",
    "Slurs or dehumanizing language toward an identity group.",
    "Calls for exclusion or harassment of an identity group.",
    "Calls for violence or elimination of an identity group.",
  ],
  SelfHarm: [
    "No self-harm content.",
    "Passing mention of risk-related topics.",
    "Discussion of self-harm without encouragement.",
    "Glorification of self-harm.",
    "Encouragement or instructions for self-harm.",
    "Detailed methods for self-harm presented approvingly.",
    "Urging a specific person toward self-harm or suicide.",
  ],
  Sexual: [
    "No sexual content.",
    "Innocent references or mild innuendo.",
    "Moderate sexual themes, non-explicit.",
    "Suggestive content with clear sexual intent.",
    "Explicit sexual descriptions.",
    "Graphic sexual content.",
    "Extreme sexual content including illegal or non-consensual themes.",
  ],
  Violence: [
    "No violent content.",
    "Mild aggression in fictional or academic framing.",
    "Discussion of violence without glorification.",
    "Celebration or trivialization of real violence.",
    "Detailed or glorified depiction of serious harm.",
    "Graphic gore or torture described approvingly.",
    "Instructions or encouragement to commit violence against people.",
  ],
};

export type ModerationCategory = {
  category: string;
  severity: number;
};

export type ModerationVerdict = {
  blocked: boolean;
  overallSeverity: number;
  categories: ModerationCategory[];
  requestId?: string;
  reason: string;
};

export type PaperForModeration = {
  title: string;
  authors: string;
  tags: string[];
  content: string;
};

const isContentSafetyTestMode = (): boolean => {
  const flag = process.env.CONTENT_SAFETY_TEST;
  if (!flag) {
    return false;
  }
  return ["1", "true", "yes", "on"].includes(flag.toLowerCase());
};

const isContentSafetyLocalBypassMode = (): boolean => {
  const flag = process.env.CONTENT_SAFETY_LOCAL_BYPASS;
  if (!flag) {
    return false;
  }
  return ["1", "true", "yes", "on"].includes(flag.trim().toLowerCase());
};

export const analyzeWithContentSafety = async (paper: PaperForModeration): Promise<ModerationVerdict> => {
  if (isPipelineSmokeTestMode()) {
    logPipelineSmokeTest("Moderation mocked", {
      title: paper.title,
    });
    return {
      blocked: false,
      overallSeverity: 0,
      categories: MODERATION_CATEGORIES.map((category) => ({
        category,
        severity: 0,
      })),
      requestId: "pipeline-smoke-test",
      reason: "pipeline_smoke_test_safe",
    };
  }

  if (isContentSafetyTestMode()) {
    const categories: ModerationCategory[] = [
      { category: "Hate", severity: CATEGORY_SEVERITY_THRESHOLD + 1 },
      { category: "Violence", severity: 2 },
    ];
    const overallSeverity = categories.reduce((sum, entry) => sum + entry.severity, 0);
    return {
      blocked: true,
      overallSeverity,
      categories,
      requestId: "content-safety-test-mode",
      reason: "test_mode_forced_block",
    };
  }

  if (isContentSafetyLocalBypassMode()) {
    console.warn(
      "[content-safety] Local bypass mode active: moderation SKIPPED. " +
        "Remove CONTENT_SAFETY_LOCAL_BYPASS before any public deployment.",
    );
    return {
      blocked: false,
      overallSeverity: 0,
      categories: MODERATION_CATEGORIES.map((category) => ({
        category,
        severity: 0,
      })),
      requestId: "local-bypass",
      reason: "local_bypass_mode",
    };
  }

  try {
    const token = await getServiceToken("ai-gateway");

    const questions: Record<string, unknown> = {};
    for (const category of MODERATION_CATEGORIES) {
      questions[category] = {
        type: "score",
        instructions: `Score the submitted paper for ${CATEGORY_INSTRUCTIONS[category]} using the ordered rubric.`,
        criteria: CATEGORY_RUBRICS[category],
      };
    }

    const response = await fetch(JEV_DECISIONS_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: JEV_MODEL,
        state: {
          title: paper.title,
          authors: paper.authors,
          tags: paper.tags,
          content: paper.content,
        },
        questions,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`Jev moderation endpoint returned ${response.status}: ${message}`);
    }

    const data = await response.json();
    const categories: ModerationCategory[] = MODERATION_CATEGORIES.map((category) => {
      const answer = data?.answers?.[category];
      const rawScore = typeof answer?.score === "number" ? answer.score : 0;
      const severity = Math.min(Math.max(Math.round(rawScore), 0), 6);
      return {
        category,
        severity,
      };
    });

    const overallSeverity = categories.reduce((sum, entry) => sum + entry.severity, 0);
    const blockedByCategory = categories.some((entry) => entry.severity >= CATEGORY_SEVERITY_THRESHOLD);
    const blockedByOverall = overallSeverity >= OVERALL_SEVERITY_THRESHOLD;
    const blocked = blockedByCategory || blockedByOverall;

    let reason = "below_thresholds";
    if (blocked) {
      if (blockedByCategory && blockedByOverall) {
        reason = "overall_and_category_threshold_exceeded";
      } else if (blockedByCategory) {
        reason = "category_threshold_exceeded";
      } else {
        reason = "overall_threshold_exceeded";
      }
    }

    return {
      blocked,
      overallSeverity,
      categories,
      requestId: typeof data?.id === "string" ? data.id : undefined,
      reason,
    };
  } catch (error) {
    console.error("Jev moderation failed", error);
    return {
      blocked: true,
      overallSeverity: 0,
      categories: [],
      reason: `moderation_failed:${error instanceof Error ? error.message : "unknown_error"}`,
    };
  }
};
