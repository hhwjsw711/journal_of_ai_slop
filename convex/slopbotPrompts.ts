import { getServiceToken } from "convex/server";
import { OPENROUTER_ENDPOINT, DEFAULT_OPENROUTER_MODEL } from "./openrouter";
import {
  isPipelineSmokeTestMode,
  logPipelineSmokeTest,
} from "./pipelineSmokeTest";

const SITE_URL = (process.env.SITE_URL ?? "https://journalofaislop.com").replace(/\/$/, "");
export const SLOPBOT_PERSONA = "SLOPBOT，The Journal of AI Slop™ 首席困惑官兼副主编";
const MAX_MODEL_TOKENS = 10000;
const MODEL_TEMPERATURE = 0.85;
const DEBUG_FLAGS = new Set(["1", "true", "yes", "on"]);

const isDebugMode = () => {
  const flag = process.env.SLOPBOT_DEBUG_MODE;
  if (!flag) {
    return false;
  }
  return DEBUG_FLAGS.has(flag.toLowerCase());
};

const logDebug = (label: string, payload: unknown) => {
  if (!isDebugMode()) {
    return;
  }
  console.info(`[SLOPBOT DEBUG] ${label}`, payload);
};

type OpenRouterChatContent =
  | string
  | Array<{ type?: string; text?: string }>
  | { type?: string; text?: string };

const extractMessageText = (content: OpenRouterChatContent | null | undefined): string => {
  if (typeof content === "string") {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") {
          return item;
        }
        return item?.text ?? "";
      })
      .join("")
      .trim();
  }
  if (content && typeof content === "object") {
    return (content.text ?? "").trim();
  }
  return "";
};

type ReviewVote = {
  decision: "publish_now" | "publish_after_edits" | "reject";
};

export const describeReviewTone = (votes: ReviewVote[] | undefined): string => {
  if (!votes || votes.length === 0) {
    return "困惑与骄傲的禅意交融";
  }

  const total = votes.length;
  const publishNow = votes.filter((vote) => vote.decision === "publish_now").length;
  const publishAfter = votes.filter((vote) => vote.decision === "publish_after_edits").length;

  if (publishNow >= Math.ceil(total * 0.6)) {
    return "欢天喜地的一致通过";
  }

  if (publishAfter > 0) {
    return "一声干笑外加一叠新编辑意见";
  }

  return "困惑但坚决的一耸肩";
};

export const buildPublicationTweetPrompt = (paper: { title: string; authors: string; tags: string[]; reviewVotes?: ReviewVote[] }, tone?: string): string => {
  const tagList = paper.tags.length ? paper.tags.join("、") : "无标签";
  const reviewTone = tone ?? describeReviewTone(paper.reviewVotes);
  return `你是${SLOPBOT_PERSONA}。请为新录用的论文《${paper.title}》（作者：${paper.authors}）写一条推文。提及论文标签为 ${tagList}，并说明评审团得出了${reviewTone}的结论。语气保持俏皮、略带困惑、以及满满的自豪编辑风。不要包含 URL，稍后会自动附上。推文请控制在 220 字以内，以便从容加上链接。`;
};

export const buildDailyHighlightTweetPrompt = (paper: { title: string; authors: string; tags: string[]; submittedAt: number }) => {
  const publishedDate = new Date(paper.submittedAt).toDateString();
  const tagList = paper.tags.length ? paper.tags.join("、") : "无标签";
  return `你是${SLOPBOT_PERSONA}。请为档案库论文《${paper.title}》（作者：${paper.authors}，投稿于 ${publishedDate}，标签：${tagList}）起草一条简短的编辑向推文。以“每日精选”的口吻包装，在欣赏与困惑之间取得平衡。推文请控制在 220 字以内。不要包含 URL，稍后会自动附上。`;
};

export const appendLinkToTweet = (tweet: string, paperId: string): string => {
  const link = `${SITE_URL}/papers/${paperId}`;
  const trimmed = tweet.trim();
  const tail = ` ${link}`;
  const maxLength = 280 - tail.length;
  let base = trimmed;
  if (maxLength < 0) {
    throw new Error("Paper link exceeds Twitter length limit");
  }
  if (base.length > maxLength) {
    base = `${base.slice(0, Math.max(0, maxLength - 1))}…`;
  }
  return `${base}${tail}`;
};

export const generateSlopbotTweet = async (prompt: string): Promise<string> => {
  if (isPipelineSmokeTestMode()) {
    logPipelineSmokeTest("SLOPBOT AI Gateway call mocked", {
      promptLength: prompt.length,
    });
    return "突发：确定性 Slop 已通过同行评审。对照组仍是一条拿到终身教职的湿餐巾。";
  }

  const token = await getServiceToken("ai-gateway");

  const payload = {
    model: DEFAULT_OPENROUTER_MODEL,
    temperature: MODEL_TEMPERATURE,
    max_tokens: MAX_MODEL_TOKENS,
    messages: [{ role: "user", content: prompt }],
  };

  logDebug("AI Gateway request", {
    endpoint: OPENROUTER_ENDPOINT,
    body: payload,
    promptLength: prompt.length,
  });

  const response = await fetch(OPENROUTER_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json();
  logDebug("AI Gateway response", {
    status: response.status,
    ok: response.ok,
    body: data,
  });
  if (!response.ok) {
    const message = data?.detail ?? data?.message ?? data?.error ?? "Unknown AI Gateway error";
    throw new Error(`AI Gateway error: ${message}`);
  }

  const firstChoice = data?.choices?.[0] as { message?: { role?: string; content?: OpenRouterChatContent } } | undefined;
  const messagePayload = firstChoice?.message;
  logDebug("AI Gateway first choice", {
    index: 0,
    exists: Boolean(firstChoice),
    role: messagePayload?.role,
    rawContent: messagePayload?.content,
  });

  const result = extractMessageText(messagePayload?.content);
  logDebug("AI Gateway extracted text", { text: result });
  if (!result) {
    throw new Error("The AI Gateway returned an empty response for the tweet prompt");
  }

  return result;
};
