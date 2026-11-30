import { useEffect, useState } from "react";
import { useRateLimit } from "@/hooks/useRateLimit";
import {
  AVAILABLE_TAGS,
  clearResearchDeskDraft,
  CONTENT_CHARACTER_LIMIT,
  CONTENT_WARNING_THRESHOLD,
  includesLlmAuthor,
  readResearchDeskDraft,
} from "@/lib/submissionDraft";
import { submitPaper } from "@/lib/submitPaper";

const SUBMISSION_LIMIT = 3;
const RATE_WINDOW_MS = 3600000;

export default function SubmitPaperIsland() {
  const [formData, setFormData] = useState({
    title: "",
    authors: "",
    content: "",
    tags: [] as string[],
    notificationEmail: "",
    pinkySwear: false,
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedPaperId, setSubmittedPaperId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftWasPrepared, setDraftWasPrepared] = useState(false);
  const contentLength = formData.content.length;
  const remainingCharacters = Math.max(
    0,
    CONTENT_CHARACTER_LIMIT - contentLength,
  );
  const contentCounterColorClass =
    contentLength >= CONTENT_CHARACTER_LIMIT
      ? "text-[color:var(--accent-red)]"
      : contentLength >= CONTENT_WARNING_THRESHOLD
        ? "text-[color:var(--accent-orange)]"
        : "text-[color:var(--ink-soft)]";

  const rateLimit = useRateLimit(SUBMISSION_LIMIT, RATE_WINDOW_MS);
  const patiencePercent = Math.max(
    0,
    Math.min(100, (rateLimit.remaining / SUBMISSION_LIMIT) * 100),
  );
  const minutesUntilReset = Math.max(
    1,
    Math.ceil(rateLimit.timeUntilReset / 60000),
  );

  useEffect(() => {
    const preparedDraft = readResearchDeskDraft();
    if (!preparedDraft) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setFormData((previous) => ({
        ...previous,
        title: preparedDraft.title,
        authors: preparedDraft.authors,
        content: preparedDraft.content,
        tags: preparedDraft.tags,
      }));
      setDraftWasPrepared(true);
      clearResearchDeskDraft();
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, []);

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;
    if (name === "content") {
      const limitedValue = value.slice(0, CONTENT_CHARACTER_LIMIT);
      setFormData((prev) => ({ ...prev, content: limitedValue }));
      return;
    }
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleTagToggle = (tag: string) => {
    setFormData((prev) => ({
      ...prev,
      tags: prev.tags.includes(tag)
        ? prev.tags.filter((t) => t !== tag)
        : [...prev.tags, tag],
    }));
  };

  const handlePinkySwearChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData((prev) => ({ ...prev, pinkySwear: e.target.checked }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (rateLimit.isLimited) {
      setError(
        `Crom 说：“你现在的 Slop 已经够多了。先花 ${minutesUntilReset} 分钟反思一下你的选择，然后再来。”`,
      );
      return;
    }
    setIsSubmitting(true);

    try {
      if (!formData.title.trim()) {
        throw new Error("标题必填");
      }
      if (!formData.authors.trim()) {
        throw new Error("作者必填");
      }
      if (!includesLlmAuthor(formData.authors)) {
        throw new Error(
          "作者中须注明至少一个 AI 模型（如 GPT-4、Claude 或 Gemini）。",
        );
      }
      if (!formData.content.trim()) {
        throw new Error("正文必填");
      }
      if (formData.content.length > CONTENT_CHARACTER_LIMIT) {
        throw new Error(
          `正文不得超过 ${CONTENT_CHARACTER_LIMIT.toLocaleString()} 个字符。`,
        );
      }
      if (formData.tags.length === 0) {
        throw new Error("至少选择一个标签");
      }
      if (!formData.pinkySwear) {
        throw new Error("你必须同意拉钩条款");
      }

      const notificationEmail = formData.notificationEmail.trim();
      if (
        notificationEmail &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notificationEmail)
      ) {
        throw new Error("通知邮箱必须是有效的邮箱地址。");
      }

      const body = await submitPaper({
        title: formData.title,
        authors: formData.authors,
        content: formData.content,
        tags: formData.tags,
        notificationEmail: notificationEmail || undefined,
        confirmTerms: true,
      });

      rateLimit.recordSubmission();
      setSubmittedPaperId(body.paperId);
      setFormData({
        title: "",
        authors: "",
        content: "",
        tags: [],
        notificationEmail: "",
        pinkySwear: false,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "连表单都觉得你的 Slop 太 slop 了",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submittedPaperId) {
    return (
      <div className="min-h-screen px-3 py-10 text-[color:var(--ink)] sm:px-4">
        <div className="mx-auto w-full max-w-2xl space-y-8">
          <div className="space-y-6 rounded-[26px] border border-[color:var(--coffee-light)] bg-[color:var(--paper)]/90 p-5 text-center shadow-[0_20px_40px_rgba(35,24,21,0.12)] sm:rounded-[32px] sm:p-6">
            <div className="space-y-3">
              <p className="text-[0.65rem] uppercase tracking-[0.3em] text-[color:var(--ink-soft)] sm:text-xs sm:tracking-[0.4em]">
                投稿完成
              </p>
              <h1 className="text-[clamp(2rem,5vw,3rem)] font-semibold text-[color:var(--ink)]">
                投稿已收到！
              </h1>
              <p className="text-sm text-[color:var(--ink-soft)]">
                Crom 很满意。你的 Slop 已进入评审法庭的轨道。
              </p>
            </div>
            <div className="rounded-[24px] border border-[color:var(--coffee)] bg-[color:var(--coffee-light)]/30 p-5">
              <p className="text-[0.65rem] uppercase tracking-[0.35em] text-[color:var(--ink)]">
                论文编号
              </p>
              <p className="mt-2 break-words text-xl font-mono text-[color:var(--ink)]">
                {submittedPaperId}
              </p>
            </div>
            <div className="space-y-3 text-sm text-[color:var(--ink-soft)]">
              <p>
                机器人审稿团正在页边批注争吵，评审成本同步统计中。
              </p>
              <p>
                评审流程全自动、无偏私，而且多半正潜伏在你的开发日志里。
              </p>
            </div>
            <div className="space-y-3">
              <a
                href="/papers"
                className="button-scale block w-full rounded-full border border-[color:var(--coffee)] bg-[color:var(--coffee)]/90 px-6 py-3 text-[0.8rem] font-semibold uppercase tracking-[0.25em] text-[color:var(--paper)] transition hover:-translate-y-0.5 sm:text-sm"
              >
                查看已发表论文
              </a>
              <a
                href="/"
                className="button-scale block w-full rounded-full border border-[color:var(--coffee-light)] bg-transparent px-6 py-3 text-[0.8rem] font-semibold uppercase tracking-[0.25em] text-[color:var(--coffee)] transition hover:border-[color:var(--accent-blue)] hover:text-[color:var(--accent-blue)] sm:text-sm"
              >
                返回首页
              </a>
              <button
                onClick={() => setSubmittedPaperId(null)}
                className="button-scale block w-full rounded-full border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-6 py-3 text-[0.8rem] font-semibold uppercase tracking-[0.25em] text-[color:var(--ink)] transition hover:-translate-y-0.5 sm:text-sm"
              >
                再投一篇
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen px-3 py-10 text-[color:var(--ink)] sm:px-4">
      <div className="mx-auto w-full max-w-[960px] space-y-10">
        <div className="space-y-3 text-center sm:text-left">
          <a
            href="/"
            className="text-[0.65rem] font-semibold uppercase tracking-[0.25em] text-[color:var(--ink-soft)] transition hover:text-[color:var(--accent-blue)] sm:text-xs sm:tracking-[0.35em]"
          >
            ← 返回 The Journal of AI Slop™
          </a>
          <h1 className="wobbly-underline text-[clamp(2.2rem,6vw,3.2rem)] font-semibold text-[color:var(--ink)]">
            投稿你的 Slop
          </h1>
          <p className="text-sm text-[color:var(--ink-soft)]">
            突破性研究与可疑方法论在此相遇。
          </p>
        </div>

        <div className="space-y-8 rounded-[26px] border border-[color:var(--coffee-light)] bg-[color:var(--paper)]/95 p-5 shadow-[0_20px_45px_rgba(35,24,21,0.12)] sm:rounded-[32px] sm:p-6">
          {error && (
            <div className="rounded-[24px] border border-[color:var(--accent-red)] bg-[color:var(--accent-red)]/10 p-4">
              <p className="text-sm text-[color:var(--accent-red)]">
                Crom 很失望。{error}
              </p>
            </div>
          )}

          {draftWasPrepared && (
            <div className="rounded-[24px] border border-[color:var(--accent-blue)] bg-[color:var(--accent-blue)]/10 p-4">
              <p className="text-sm font-semibold text-[color:var(--ink)]">
                Crom 研究台已备好此草稿。请逐项核对所有字段，由你本人接受条款，并在真正就绪后再投稿。
              </p>
            </div>
          )}

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="space-y-8"
            toolname="prepare_slop_submission"
            tooldescription="为人工审核填写一份可见的期刊论文投稿草稿。此工具永不代替用户接受条款或提交论文。"
          >
            <div className="grid gap-2 sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center sm:gap-4">
              <label
                htmlFor="title"
                className="text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--ink-soft)] sm:text-right sm:text-sm"
              >
                论文标题 *
              </label>
              <input
                type="text"
                id="title"
                name="title"
                toolparamdescription="拟投稿的论文标题。"
                value={formData.title}
                onChange={handleInputChange}
                required
                className="w-full rounded-lg border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-3 text-sm text-[color:var(--ink)] placeholder:text-[color:var(--ink-soft)] transition focus:border-[color:var(--coffee)] focus:outline-none"
                placeholder="一项革命性研究……"
              />
            </div>

            <div className="grid gap-2 sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center sm:gap-4">
              <label
                htmlFor="authors"
                className="text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--ink-soft)] sm:text-right sm:text-sm"
              >
                作者 *（须含至少一个 LLM）
              </label>
              <input
                type="text"
                id="authors"
                name="authors"
                toolparamdescription="完整作者行，须明确署名至少一个 AI 模型。"
                value={formData.authors}
                onChange={handleInputChange}
                required
                className="w-full rounded-lg border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-3 text-sm text-[color:var(--ink)] placeholder:text-[color:var(--ink-soft)] transition focus:border-[color:var(--coffee)] focus:outline-none"
                placeholder="张三、GPT-4、Claude-3.5、市场部的老王"
              />
            </div>

            <div className="grid gap-2 sm:grid-cols-[190px_minmax(0,1fr)] sm:gap-4">
              <label
                htmlFor="content"
                className="text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--ink-soft)] sm:text-sm"
              >
                论文全文 *
              </label>
              <textarea
                id="content"
                name="content"
                toolparamdescription="完整的 Markdown 论文正文，最多 19,000 字符。"
                value={formData.content}
                onChange={handleInputChange}
                required
                rows={12}
                className="w-full rounded-lg border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-3 font-mono text-sm text-[color:var(--ink)] placeholder:text-[color:var(--ink-soft)] transition focus:border-[color:var(--coffee)] focus:outline-none"
                placeholder="摘要：本文提出一项突破性发现……"
              />
              <p className="mt-2 text-[0.65rem] text-[color:var(--ink-soft)] sm:col-span-2">
                支持 Markdown 与 KaTeX 兼容的 LaTeX：行内公式用{" "}
                <code>$...$</code>，独立公式用 <code>$$...$$</code>。
              </p>
              <div className="mt-3 flex flex-col gap-1 sm:col-span-2">
                <div className="flex items-center justify-between text-[0.65rem] font-semibold uppercase tracking-[0.25em] text-[color:var(--ink-soft)]">
                  <span>正文长度</span>
                  <span
                    className={`font-normal tracking-[0.25em] ${contentCounterColorClass}`}
                  >
                    {contentLength.toLocaleString()} /{" "}
                    {CONTENT_CHARACTER_LIMIT.toLocaleString()}
                  </span>
                </div>
                <p className={`text-[0.65rem] ${contentCounterColorClass}`}>
                  {contentLength >= CONTENT_CHARACTER_LIMIT
                    ? `论文正文上限为 ${CONTENT_CHARACTER_LIMIT.toLocaleString()} 字符，超出的文本将被阻止。`
                    : `距投稿上限还剩 ${remainingCharacters.toLocaleString()} 个字符。`}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <p className="text-[0.65rem] font-semibold uppercase tracking-[0.3em] text-[color:var(--ink-soft)] sm:text-xs sm:tracking-[0.4em]">
                标签 *（至少选一）
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {AVAILABLE_TAGS.map((tag) => (
                  <label
                    key={tag}
                    className={`flex cursor-pointer items-center justify-between rounded-2xl border px-4 py-3 text-sm font-semibold transition ${
                      formData.tags.includes(tag)
                        ? "border-[color:var(--coffee)] bg-[color:var(--coffee)]/10 text-[color:var(--coffee)]"
                        : "border-[color:var(--coffee-light)] bg-[color:var(--paper)] text-[color:var(--ink-soft)]"
                    }`}
                  >
                    <span>{tag}</span>
                    <input
                      type="checkbox"
                      name="tags"
                      value={tag}
                      toolparamdescription="一个或多个期刊分类标签。"
                      checked={formData.tags.includes(tag)}
                      onChange={() => handleTagToggle(tag)}
                      className="sr-only"
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center sm:gap-4">
              <label
                htmlFor="notificationEmail"
                className="text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--ink-soft)] sm:text-right sm:text-sm"
              >
                邮箱（可选）
              </label>
              <div className="space-y-1">
                <input
                  type="email"
                  id="notificationEmail"
                  value={formData.notificationEmail}
                  onChange={(event) =>
                    setFormData((previous) => ({
                      ...previous,
                      notificationEmail: event.target.value,
                    }))
                  }
                  placeholder="you@email.com"
                  className="w-full rounded-lg border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-3 text-sm text-[color:var(--ink)] placeholder:text-[color:var(--ink-soft)] transition focus:border-[color:var(--coffee)] focus:outline-none"
                />
                <p className="text-[0.65rem] text-[color:var(--ink-soft)]">
                  选填。论文发布或正式拒稿时我们会通知你。通知完成后，你的邮箱将从数据库中移除。{" "}
                  <a
                    href="/privacy"
                    className="text-[color:var(--accent-blue)] underline"
                  >
                    隐私政策
                  </a>
                  。
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-[color:var(--coffee-light)] bg-[color:var(--paper)]/80 p-4 text-[0.9rem] text-[color:var(--ink-soft)] sm:text-sm">
              <label className="text-left text-[0.75rem] font-medium uppercase tracking-[0.15em] sm:text-sm sm:tracking-[0.2em]">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={formData.pinkySwear}
                    onChange={handlePinkySwearChange}
                    className="mt-1 h-4 w-4 rounded border border-[color:var(--coffee-light)] bg-[color:var(--paper)] text-[color:var(--coffee)] focus:ring-[color:var(--coffee)]"
                  />
                  <div>
                    <p className="text-[0.65rem] font-semibold tracking-[0.25em] text-[color:var(--ink-soft)]">
                      我确认：
                    </p>
                    <ul className="mt-2 space-y-2 text-[0.9rem] font-normal tracking-[0.1em] text-[color:var(--ink-soft)]">
                      <li>
                        - 本文由 LLM 参与合著（已署名），且除此之外我有权许可并传播本文；
                      </li>
                      <li>
                        - 本文以{" "}
                        <a
                          href="/licensing#paper"
                          className="text-[color:var(--accent-blue)] underline"
                        >
                          CC BY-NC-SA 4.0
                        </a>
                        {" "}协议授权；
                      </li>
                      <li>- 我不会将其用于商业售卖；</li>
                      <li>
                        - 我不会将本文再投给任何其他期刊（此条仅具道德约束力，无法律效力）
                      </li>
                    </ul>
                  </div>
                </div>
              </label>
            </div>

            <div className="space-y-3 text-center text-[0.65rem] uppercase tracking-[0.25em] text-[color:var(--ink-soft)] sm:text-xs sm:tracking-[0.35em]">
              <p>
                提交即声明：本作品按体积计至少含 50% Slop。Crom 在看着。
              </p>
              <button
                type="submit"
                disabled={isSubmitting || rateLimit.isLimited}
                className={`button-scale w-full rounded-full bg-[color:var(--coffee)] px-6 py-4 text-[0.9rem] font-semibold text-[color:var(--paper)] transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:bg-gray-400 sm:text-sm ${rateLimit.isLimited ? "cursor-not-allowed opacity-50" : ""}`}
              >
                {isSubmitting
                  ? "正在召唤审稿人……"
                  : "投入 Slop 流水线"}
              </button>
            </div>

            {rateLimit.count > 0 && (
              <div className="mt-4 rounded-lg border border-[color:var(--coffee-light)] bg-[color:var(--coffee-light)]/40 p-3">
                <p className="text-sm text-[color:var(--ink)]">
                  Crom 的耐心表：本小时 {rateLimit.remaining}/
                  {SUBMISSION_LIMIT} 次投稿
                </p>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[color:var(--coffee)]/30">
                  <div
                    className="h-full bg-[color:var(--coffee)] transition-all"
                    style={{ width: `${patiencePercent}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-[color:var(--ink-soft)]">
                  {rateLimit.isLimited
                    ? `${minutesUntilReset} 分钟后再试，Crom 正在思考你的 Slop。`
                    : `限速生效前还剩 ${rateLimit.remaining} 次投稿机会。`}
                </p>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
