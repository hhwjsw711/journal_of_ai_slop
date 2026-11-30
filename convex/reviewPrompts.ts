"use node";
import { getServiceToken } from "convex/server";
import { OPENROUTER_ENDPOINT } from "./openrouter";
import {
  isPipelineSmokeTestMode,
  logPipelineSmokeTest,
} from "./pipelineSmokeTest";
import { REVIEWER_PERSONAS, type ReviewModel } from "./reviewConfig";

const REVIEW_CONTENT_CHARACTER_LIMIT = 19000;
export const PUBLISHING_EDITOR_MODEL = "deepseek/deepseek-v4.1-flash";
const PUBLISHING_EDITOR_MAX_ATTEMPTS = 2;
const PUBLISHING_EDITOR_TEMPERATURE = 0.2;

export type ReviewDecision = "publish_now" | "publish_after_edits" | "reject";

export type ReviewVote = {
  agentId: string;
  decision: ReviewDecision;
  reasoning: string;
  cost: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
};

export type UsageData = {
  cost: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
};

export type PublishingEditorSection = {
  title: string;
  anchor: string;
  level: number;
  source: "explicit" | "inferred";
};

export type PublishingEditorSuccess = {
  ok: true;
  renderContent: string;
  renderMetadata: {
    abstract?: string;
    sections: PublishingEditorSection[];
  };
  reason?: string;
};

export type PublishingEditorFailure = {
  ok: false;
  reason: string;
};

export const normalizeDecision = (value: unknown): ReviewDecision => {
  if (typeof value !== "string") {
    return "reject";
  }

  const normalized = value.toLowerCase().trim();
  if (normalized === "publish_now") {
    return "publish_now";
  }
  if (normalized === "publish_after_edits") {
    return "publish_after_edits";
  }
  return "reject";
};

export const normalizeStoredReviewVotes = (votes: Array<{
  agentId: string;
  decision: ReviewDecision;
  reasoning: string;
  cost: number;
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  totalTokens?: number;
}>): ReviewVote[] =>
  votes.map((vote) => ({
    agentId: vote.agentId,
    decision: vote.decision,
    reasoning: vote.reasoning,
    cost: vote.cost,
    promptTokens: vote.promptTokens ?? 0,
    completionTokens: vote.completionTokens ?? 0,
    cachedTokens: vote.cachedTokens ?? 0,
    totalTokens: vote.totalTokens ?? 0,
  }));

export const extractJsonPayload = (text: string): string => {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i);
  if (fenced) {
    return fenced[1];
  }

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return text.slice(start, end + 1);
  }

  return text;
};

/* Dev Note: The error messages below actually get used as the reasoning in the "published" UI.
This is now a core feature. Error codes get parsed as "reasons" too. Again, core feature */

export const parseReview = (rawText: string): { decision: ReviewDecision; reasoning: string } => {
  const payload = extractJsonPayload(rawText);
  try {
    const parsed = JSON.parse(payload);
    const decision = normalizeDecision(parsed.decision);
    const reasoning = typeof parsed.reasoning === "string" && parsed.reasoning.trim().length > 0
      ? parsed.reasoning.trim()
      : "该 LLM 拒绝解释自己。";
    return { decision, reasoning };
  } catch (error) {
    console.warn("Unable to parse review JSON", error, payload);
    return {
      decision: "reject",
      reasoning: "评审无法解析为 JSON。",
    };
  }
};

export const buildPrompt = (paper: {
  title: string;
  authors: string;
  tags: string[];
  content: string;
}, model: ReviewModel): string => {
  const tags = paper.tags.length ? paper.tags.join(", ") : "（无标签）";
  const truncated = paper.content.length > REVIEW_CONTENT_CHARACTER_LIMIT
    ? `${paper.content.slice(0, REVIEW_CONTENT_CHARACTER_LIMIT)}...`
    : paper.content;

  return `你是 The Journal of AI Slop™（一本半讽刺学术期刊）的同行评审人。

你的审稿人角色：
${REVIEWER_PERSONAS[model]}

在理由说明中保持角色口吻，但期刊的理念与下述评审标准始终优先于角色扮演。

你要评审的论文标签为：${tags}

论文标题：${paper.title}
作者：${paper.authors}

正文（截断至 ${REVIEW_CONTENT_CHARACTER_LIMIT} 字符）：
${truncated}

你的任务：判断这篇论文是否应发表在我们的 slop 期刊。本刊宗旨是发表由至少一个 AI 模型独立或参与合著的论文，不问主题与质量。你是五位同行评审人之一，你严肃对待职责，同时也清醒地意识到：这是一场让 LLM 互审 LLM 作品的演练。我们同时把镜子照向学界——照向学界对 AI 署名的“不问不说”，也照向“AI 审 AI 作品”这件事本身。

若论文标签为“真学术”，请以稍更学术的眼光审视内容，以防 slop 之下真藏着可取之处；但也别因存在明显硬伤就直接拒稿——那也是我们要的 slop。

其他标签仅用于提供背景语境，并不强制生效，也可能不适用，请同时以正文内容为准。

请从以下决定中选择其一作答：
- "publish_now" —— 巅峰 slop，可直接面世，或不知何故真有学术价值。
- "publish_after_edits" —— 不错的 slop 但需打磨（本阶段视同拒稿）
- "reject" —— slop 不够、过头，或压根不对

仅以合法 JSON 作答：
{
  "decision": "publish_now" | "publish_after_edits" | "reject",
  "reasoning": "用两三句话结合标签解释你的决定与对论文的看法"
}`;
};

export const buildPublishingEditorPrompt = (paper: {
  title: string;
  authors: string;
  tags: string[];
  content: string;
}): string => {
  const tags = paper.tags.length ? paper.tags.join(", ") : "（无标签）";

  return `你是 The Journal of AI Slop 的发布编辑。

论文标题：${paper.title}
作者：${paper.authors}
标签：${tags}

原始投稿：
${paper.content}

仅为渲染质量而编辑。保留原意、主张、笑点、作者口吻与顺序。不得新增事实、引文、结果、作者、公式或结论。

允许的改进：
- 规范 Markdown 结构。
- 在论文明确分段时推断章节标题。
- 保留或修复疑似合法的 TeX/KaTeX。
- 把显而易见的 BBCode 转为 Markdown，包括 [b]、[i]、简单的 [url=...]text[/url]、引用块与代码块。
- 修复小的空格、列表、标题与代码围栏问题。
- 移除本渲染器不支持范围的格式。

若不确定，请保留原文。仅以合法 JSON 输出，结构如下：
{
  "renderContent": "在网站上渲染的 Markdown",
  "abstract": "若存在或可安全提取，给出简短摘要/总结，否则为空字符串",
  "sections": [
    {
      "title": "Introduction",
      "anchor": "introduction",
      "level": 2,
      "source": "explicit"
    }
  ],
  "editorNotes": "关于改动的简短内部备注"
}`;
};

/* Dev note: This is the only guardrail we put up to get the review parseable. It's a simple
fix to guarantee it, but the fact that some LLMs don't follow the prompt's requested
output led to an incredibly funny bug in early testing
where the JSON error message at line 70 is given as the reasoning.
This is now considered a core feature of the journal and will not be fixed */

export const deriveUsage = (payload: any): UsageData => {
  const usage = payload?.usage;
  if (!usage) {
    return {
      cost: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      totalTokens: 0,
    };
  }

  const cost = usage?.cost ?? 0;
  const promptTokens = usage?.prompt_tokens ?? 0;
  const completionTokens = usage?.completion_tokens ?? 0;
  const cachedTokens = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const totalTokens = usage?.total_tokens ?? 0;

  return {
    cost: Number.isFinite(cost) ? cost : 0,
    promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
    completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
    cachedTokens: Number.isFinite(cachedTokens) ? cachedTokens : 0,
    totalTokens: Number.isFinite(totalTokens) ? totalTokens : 0,
  };
};

export const slugifyAnchor = (value: string): string => {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "section";
};

export const hasSchemaWrapperText = (value: string): boolean => {
  const normalized = value.trim().toLowerCase();
  return (
    normalized.startsWith("{") ||
    normalized.startsWith("```json") ||
    normalized.includes('"rendercontent"')
  );
};

export const parsePublishingEditorOutput = (
  rawText: string,
  originalContent: string,
): PublishingEditorSuccess | PublishingEditorFailure => {
  const payload = extractJsonPayload(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch (error) {
    console.warn("Unable to parse publishing editor JSON", error, payload);
    return { ok: false, reason: "editor_output_invalid_json" };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, reason: "editor_output_not_object" };
  }

  const record = parsed as Record<string, unknown>;
  if (typeof record.renderContent !== "string") {
    return { ok: false, reason: "editor_render_content_missing" };
  }

  const renderContent = record.renderContent.trim();
  if (renderContent.length === 0) {
    return { ok: false, reason: "editor_render_content_empty" };
  }
  if (renderContent.length > originalContent.length * 1.35 + 1000) {
    return { ok: false, reason: "editor_render_content_too_long" };
  }
  if (hasSchemaWrapperText(renderContent)) {
    return { ok: false, reason: "editor_render_content_contains_schema" };
  }
  if (!Array.isArray(record.sections)) {
    return { ok: false, reason: "editor_sections_not_array" };
  }

  const seenAnchors = new Map<string, number>();
  const sections: PublishingEditorSection[] = [];
  for (const section of record.sections) {
    if (!section || typeof section !== "object") {
      continue;
    }
    const sectionRecord = section as Record<string, unknown>;
    if (typeof sectionRecord.title !== "string") {
      continue;
    }

    const title = sectionRecord.title.trim().slice(0, 120);
    if (!title) {
      continue;
    }

    const rawAnchor = typeof sectionRecord.anchor === "string" ? sectionRecord.anchor : "";
    const baseAnchor = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rawAnchor)
      ? rawAnchor
      : slugifyAnchor(title);
    const seenCount = seenAnchors.get(baseAnchor) ?? 0;
    seenAnchors.set(baseAnchor, seenCount + 1);

    sections.push({
      title,
      anchor: seenCount === 0 ? baseAnchor : `${baseAnchor}-${seenCount + 1}`,
      level: sectionRecord.level === 3 ? 3 : 2,
      source: sectionRecord.source === "explicit" ? "explicit" : "inferred",
    });
  }

  const abstract =
    typeof record.abstract === "string" && record.abstract.trim().length > 0
      ? record.abstract.trim()
      : undefined;
  const editorNotes =
    typeof record.editorNotes === "string" && record.editorNotes.trim().length > 0
      ? record.editorNotes.trim()
      : undefined;

  const renderMetadata: {
    abstract?: string;
    sections: PublishingEditorSection[];
  } = { sections };
  if (abstract !== undefined) {
    renderMetadata.abstract = abstract;
  }

  return {
    ok: true,
    renderContent,
    renderMetadata,
    reason: editorNotes,
  };
};

export const runPublishingEditor = async (paper: {
  title: string;
  authors: string;
  tags: string[];
  content: string;
}): Promise<{
  result: PublishingEditorSuccess | PublishingEditorFailure;
  usage: UsageData;
  attempts: number;
}> => {
  if (isPipelineSmokeTestMode()) {
    logPipelineSmokeTest("publishing editor AI Gateway call mocked", {
      title: paper.title,
    });
    return {
      result: {
        ok: true,
        renderContent: paper.content,
        renderMetadata: {
          abstract: "由管道冒烟测试模式生成的确定性摘要。",
          sections: [
            {
              title: "冒烟测试发现",
              anchor: "smoke-test-findings",
              level: 2,
              source: "inferred",
            },
          ],
        },
        reason: "pipeline_smoke_test_mock",
      },
      usage: {
        cost: 0,
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        totalTokens: 0,
      },
      attempts: 1,
    };
  }

  let totalUsage: UsageData = {
    cost: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
  };
  let lastFailure: PublishingEditorFailure = {
    ok: false,
    reason: "editor_not_attempted",
  };

  for (let attempt = 1; attempt <= PUBLISHING_EDITOR_MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(OPENROUTER_ENDPOINT, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${await getServiceToken("ai-gateway")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: PUBLISHING_EDITOR_MODEL,
          temperature: PUBLISHING_EDITOR_TEMPERATURE,
          messages: [{ role: "user", content: buildPublishingEditorPrompt(paper) }],
          response_format: {
            type: "json_object",
          },
        }),
      });

      const responseData = await response.json();
      const usageData = deriveUsage(responseData);
      totalUsage = {
        cost: totalUsage.cost + usageData.cost,
        promptTokens: totalUsage.promptTokens + usageData.promptTokens,
        completionTokens: totalUsage.completionTokens + usageData.completionTokens,
        cachedTokens: totalUsage.cachedTokens + usageData.cachedTokens,
        totalTokens: totalUsage.totalTokens + usageData.totalTokens,
      };

      const content = responseData?.choices?.[0]?.message?.content ?? "";
      const rawText = typeof content === "string" ? content : "";

      if (!response.ok) {
        lastFailure = {
          ok: false,
          reason: `editor_api_error:${response.status}`,
        };
        continue;
      }

      const parsed = parsePublishingEditorOutput(rawText, paper.content);
      if (parsed.ok) {
        return {
          result: parsed,
          usage: totalUsage,
          attempts: attempt,
        };
      }
      lastFailure = parsed;
    } catch (error) {
      console.error("Publishing editor failed", error);
      lastFailure = {
        ok: false,
        reason: `editor_failed:${error instanceof Error ? error.message : "unknown_error"}`,
      };
    }
  }

  return {
    result: lastFailure,
    usage: totalUsage,
    attempts: PUBLISHING_EDITOR_MAX_ATTEMPTS,
  };
};

export const buildReviewVote = (model: string, decision: ReviewDecision, reasoning: string, usage: UsageData): ReviewVote => ({
  agentId: model,
  decision,
  reasoning,
  cost: usage.cost,
  promptTokens: usage.promptTokens,
  completionTokens: usage.completionTokens,
  cachedTokens: usage.cachedTokens,
  totalTokens: usage.totalTokens,
});

export const buildPublishingEditorRecord = (
  status: "completed" | "failed_fallback_original",
  model: string,
  editedAt: number,
  attempts: number,
  usage: UsageData,
  reason?: string,
) => ({
  status,
  model,
  editedAt,
  attempts,
  cost: usage.cost,
  promptTokens: usage.promptTokens,
  completionTokens: usage.completionTokens,
  cachedTokens: usage.cachedTokens,
  totalTokens: usage.totalTokens,
  reason,
});

export const buildStatusPatch = (
  paperId: string,
  status: "accepted" | "rejected",
  reviewVotes: ReviewVote[],
  totalReviewCost: number,
  totalTokens: number,
  renderContent?: string,
  renderMetadata?: { abstract?: string; sections: PublishingEditorSection[] },
  publishingEditor?: {
    status: "completed" | "failed_fallback_original";
    model: string;
    editedAt: number;
    attempts: number;
    reason?: string;
    cost: number;
    promptTokens?: number;
    completionTokens?: number;
    cachedTokens?: number;
    totalTokens?: number;
  },
) => ({
  paperId,
  status,
  reviewVotes,
  totalReviewCost,
  totalTokens,
  renderContent,
  renderMetadata,
  publishingEditor,
});
