import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  fetchPaperById,
  fetchPapersPage,
  type PublicPaper,
  type PublicPaperStatus,
} from "@/lib/papersApi";
import {
  AVAILABLE_TAGS,
  CONTENT_CHARACTER_LIMIT,
  emptySubmissionDraft,
  includesLlmAuthor,
  isAvailableTag,
  writeResearchDeskDraft,
  type ResearchDeskDraft,
} from "@/lib/submissionDraft";
import { submitPaper } from "@/lib/submitPaper";
import {
  emptyObjectSchema,
  registerWebMcpTools,
  type WebMcpTool,
} from "@/lib/webmcp";
import {
  formatCo2,
  formatCurrency,
  formatEnergy,
  formatTokens,
  tokensToCo2g,
  tokensToEnergyMWh,
} from "@/utils/ecoMetrics";

const MAX_DESK_PAPERS = 4;
const DEFAULT_RESULT_LIMIT = 12;

type SearchStatus = PublicPaperStatus | "all";

type WebMcpState = {
  supported: boolean;
  registered: number;
  ready: boolean;
  error: string | null;
};

type Activity = {
  label: string;
  detail: string;
};

type PublicationReceipt = {
  paperId: string;
  title: string;
  authors: string;
  message: string;
  href: string;
};

type PublishState =
  | { status: "idle" }
  | { status: "publishing" }
  | { status: "published"; receipt: PublicationReceipt }
  | { status: "error"; message: string };

const publicationReceiptToToolResult = (receipt: PublicationReceipt) => ({
  published: true,
  submissionStatus: "queued_for_moderation_and_tribunal_review",
  ...receipt,
  visibleInPage: true,
});

type Props = {
  initialPapers: PublicPaper[];
  energyPerTokenWh: number;
  co2PerWh: number;
};

const emptyDeskDraft = (): ResearchDeskDraft => ({
  ...emptySubmissionDraft(),
  sourcePaperIds: [],
  preparedAt: Date.now(),
});

const normalizeString = (value: unknown, maxLength: number): string =>
  typeof value === "string" ? value.trim().slice(0, maxLength) : "";

const normalizeStringArray = (
  value: unknown,
  maxItems: number,
): string[] =>
  Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, maxItems)
    : [];

const getPaperAbstract = (paper: PublicPaper): string => {
  const abstract = paper.renderMetadata?.abstract?.trim();
  if (abstract) {
    return abstract;
  }

  return paper.content
    .replace(/[#*_`[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 420);
};

const getPaperTokens = (paper: PublicPaper): number =>
  paper.totalTokens ??
  paper.reviewVotes?.reduce(
    (sum, review) => sum + (review.totalTokens ?? 0),
    0,
  ) ??
  0;

const getVoteCounts = (paper: PublicPaper) => {
  const votes = paper.reviewVotes ?? [];
  return {
    publishNow: votes.filter((vote) => vote.decision === "publish_now").length,
    publishAfterEdits: votes.filter(
      (vote) => vote.decision === "publish_after_edits",
    ).length,
    reject: votes.filter((vote) => vote.decision === "reject").length,
  };
};

const paperToSearchResult = (paper: PublicPaper) => ({
  paperId: paper._id,
  title: paper.title,
  authors: paper.authors,
  status: paper.status,
  tags: paper.tags,
  abstract: getPaperAbstract(paper),
  totalReviewCost: paper.totalReviewCost ?? 0,
  totalTokens: getPaperTokens(paper),
  href: `/papers/${paper._id}`,
});

const paperToDossier = (paper: PublicPaper) => ({
  ...paperToSearchResult(paper),
  content: paper.content,
  sections: paper.renderMetadata?.sections ?? [],
  editorComment: paper.editorComment ?? null,
  reviewVotes: paper.reviewVotes ?? [],
  voteCounts: getVoteCounts(paper),
});

const parseSearchStatus = (value: unknown): SearchStatus =>
  value === "accepted" || value === "rejected" || value === "all"
    ? value
    : "all";

export default function ResearchDeskIsland({
  initialPapers,
  energyPerTokenWh,
  co2PerWh,
}: Props) {
  const [results, setResults] = useState(initialPapers);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<SearchStatus>("all");
  const [tag, setTag] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [selectedPapers, setSelectedPapers] = useState<PublicPaper[]>([]);
  const [draft, setDraft] = useState<ResearchDeskDraft>(emptyDeskDraft);
  const [publishState, setPublishState] = useState<PublishState>({
    status: "idle",
  });
  const [activity, setActivity] = useState<Activity>({
    label: "研究台已开启",
    detail: "档案库已就绪，等待人类或代理开始钉论文。",
  });
  const [webMcp, setWebMcp] = useState<WebMcpState>({
    supported: false,
    registered: 0,
    ready: false,
    error: null,
  });

  const selectedRef = useRef(selectedPapers);
  const resultsRef = useRef(results);
  const draftRef = useRef(draft);
  const publishingRef = useRef<Promise<PublicationReceipt> | null>(null);
  const publishedReceiptRef = useRef<PublicationReceipt | null>(null);

  useEffect(() => {
    selectedRef.current = selectedPapers;
  }, [selectedPapers]);

  useEffect(() => {
    resultsRef.current = results;
  }, [results]);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ids = params
      .get("papers")
      ?.split(",")
      .map((paperId) => paperId.trim())
      .filter(Boolean)
      .slice(0, MAX_DESK_PAPERS);

    if (!ids?.length) {
      return;
    }

    void Promise.all(
      ids.map((paperId) =>
        fetchPaperById({ origin: window.location.origin, id: paperId }),
      ),
    ).then((papers) => {
      setSelectedPapers(
        papers.filter((paper): paper is PublicPaper => paper !== null),
      );
    });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ids = selectedPapers.map((paper) => paper._id);
    if (ids.length > 0) {
      params.set("papers", ids.join(","));
    } else {
      params.delete("papers");
    }

    const search = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${search ? `?${search}` : ""}`,
    );
  }, [selectedPapers]);

  const performSearch = useCallback(
    async (input: {
      query?: unknown;
      status?: unknown;
      tags?: unknown;
      limit?: unknown;
    }) => {
      const normalizedQuery = normalizeString(input.query, 180);
      const normalizedStatus = parseSearchStatus(input.status);
      const normalizedTags = normalizeStringArray(input.tags, 5).filter(
        isAvailableTag,
      );
      const requestedLimit =
        typeof input.limit === "number" && Number.isFinite(input.limit)
          ? Math.floor(input.limit)
          : DEFAULT_RESULT_LIMIT;
      const limit = Math.min(Math.max(requestedLimit, 1), 20);
      const statuses: PublicPaperStatus[] =
        normalizedStatus === "all"
          ? ["accepted", "rejected"]
          : [normalizedStatus];

      setIsSearching(true);
      setQuery(normalizedQuery);
      setStatus(normalizedStatus);
      setTag(normalizedTags[0] ?? "");

      try {
        const pages = await Promise.all(
          statuses.map((paperStatus) =>
            fetchPapersPage({
              origin: window.location.origin,
              status: paperStatus,
              query: normalizedQuery,
              limit: 50,
            }),
          ),
        );
        const unique = new Map<string, PublicPaper>();
        for (const page of pages) {
          for (const paper of page.papers) {
            if (
              normalizedTags.length === 0 ||
              normalizedTags.every((selectedTag) =>
                paper.tags.includes(selectedTag),
              )
            ) {
              unique.set(paper._id, paper);
            }
          }
        }

        const nextResults = [...unique.values()]
          .sort((a, b) => b.submittedAt - a.submittedAt)
          .slice(0, limit);
        setResults(nextResults);
        setActivity({
          label: "档案检索完成",
          detail: `${nextResults.length} 篇论文已放入可见结果托盘。`,
        });

        return {
          query: normalizedQuery,
          status: normalizedStatus,
          tags: normalizedTags,
          resultCount: nextResults.length,
          results: nextResults.map(paperToSearchResult),
          visibleInPage: true,
        };
      } finally {
        setIsSearching(false);
      }
    },
    [],
  );

  const readPaperDossier = useCallback(async (paperIdValue: unknown) => {
    const paperId = normalizeString(paperIdValue, 80);
    if (!paperId) {
      throw new Error("必须提供论文编号 paperId。");
    }

    const localPaper = [...selectedRef.current, ...resultsRef.current].find(
      (paper) => paper._id === paperId,
    );
    const paper =
      localPaper ??
      (await fetchPaperById({ origin: window.location.origin, id: paperId }));
    if (!paper) {
      throw new Error(`论文 ${paperId} 不存在或未公开。`);
    }

    setActivity({
      label: "档案已打开",
      detail: `代理检视了“${paper.title}”，研究台未受影响。`,
    });
    return paperToDossier(paper);
  }, []);

  const setResearchDesk = useCallback(
    async (paperIdsValue: unknown, modeValue: unknown) => {
      const requestedIds = normalizeStringArray(
        paperIdsValue,
        MAX_DESK_PAPERS,
      );
      if (requestedIds.length === 0) {
        throw new Error("请至少提供一个论文编号 paperId。");
      }

      const mode = modeValue === "add" ? "add" : "replace";
      const startingPapers = mode === "add" ? selectedRef.current : [];
      const nextById = new Map(
        startingPapers.map((paper) => [paper._id, paper]),
      );

      for (const paperId of requestedIds) {
        if (nextById.size >= MAX_DESK_PAPERS) {
          break;
        }
        const localPaper = resultsRef.current.find(
          (paper) => paper._id === paperId,
        );
        const paper =
          localPaper ??
          (await fetchPaperById({
            origin: window.location.origin,
            id: paperId,
          }));
        if (paper) {
          nextById.set(paper._id, paper);
        }
      }

      const nextPapers = [...nextById.values()].slice(0, MAX_DESK_PAPERS);
      setSelectedPapers(nextPapers);
      setActivity({
        label: "研究台已重排",
        detail: `当前已钉 ${nextPapers.length} 篇论文供比对。`,
      });

      return {
        mode,
        deskSize: nextPapers.length,
        maxDeskSize: MAX_DESK_PAPERS,
        papers: nextPapers.map(paperToSearchResult),
        visibleInPage: true,
      };
    },
    [],
  );

  const compareResearchDesk = useCallback(async () => {
    const papers = selectedRef.current;
    if (papers.length < 2) {
      throw new Error("请先至少钉两篇论文再比对研究台。");
    }

    const totalTokens = papers.reduce(
      (sum, paper) => sum + getPaperTokens(paper),
      0,
    );
    const totalCost = papers.reduce(
      (sum, paper) => sum + (paper.totalReviewCost ?? 0),
      0,
    );

    document
      .getElementById("desk-comparison")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
    setActivity({
      label: "研究台已比对",
      detail: `${papers.length} 篇论文的结构化比对已在下方展示。`,
    });

    return {
      paperCount: papers.length,
      aggregate: {
        totalReviewCost: totalCost,
        totalTokens,
        accepted: papers.filter((paper) => paper.status === "accepted").length,
        rejected: papers.filter((paper) => paper.status === "rejected").length,
      },
      papers: papers.map((paper) => ({
        ...paperToSearchResult(paper),
        voteCounts: getVoteCounts(paper),
        reviewerReasoning:
          paper.reviewVotes?.map((vote) => ({
            model: vote.agentId,
            decision: vote.decision,
            reasoning: vote.reasoning,
          })) ?? [],
      })),
      visibleInPage: true,
    };
  }, []);

  const prepareSubmissionDraft = useCallback(
    async (input: Record<string, unknown>) => {
      const title = normalizeString(input.title, 300);
      const authors = normalizeString(input.authors, 500);
      const content = normalizeString(
        input.content,
        CONTENT_CHARACTER_LIMIT,
      );
      const tags = normalizeStringArray(input.tags, AVAILABLE_TAGS.length).filter(
        isAvailableTag,
      );
      const requestedSources = normalizeStringArray(
        input.sourcePaperIds,
        MAX_DESK_PAPERS,
      );
      const deskIds = new Set(selectedRef.current.map((paper) => paper._id));
      const sourcePaperIds = (
        requestedSources.length > 0
          ? requestedSources.filter((paperId) => deskIds.has(paperId))
          : [...deskIds]
      ).slice(0, MAX_DESK_PAPERS);

      if (!title || !authors || !content) {
        throw new Error("标题、作者与正文均为必填。");
      }
      if (!includesLlmAuthor(authors)) {
        throw new Error(
          "作者中须署名至少一个受支持的 AI 模型，如 GPT、Claude、Gemini 或 Kimi。",
        );
      }
      if (tags.length === 0) {
        throw new Error(
          `请至少选择一个有效标签：${AVAILABLE_TAGS.join("、")}。`,
        );
      }

      const nextDraft: ResearchDeskDraft = {
        title,
        authors,
        content,
        tags,
        sourcePaperIds,
        preparedAt: Date.now(),
      };
      draftRef.current = nextDraft;
      publishedReceiptRef.current = null;
      setDraft(nextDraft);
      setPublishState({ status: "idle" });
      document
        .getElementById("desk-draft")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      setActivity({
        label: "草稿已备好",
        detail:
          "代理已将完整草稿放入可见的合写板。尚未提交任何内容。",
      });

      return {
        prepared: true,
        title,
        authors,
        tags,
        characterCount: content.length,
        sourcePaperIds,
        submitted: false,
        nextStep:
          "与作者一同核对可见草稿。获得授权后，调用 publish_research_desk_draft 完成期刊投稿。",
      };
    },
    [],
  );

  const publishResearchDeskDraft = useCallback(
    async (confirmTermsValue: unknown, signal?: AbortSignal) => {
      if (confirmTermsValue !== true) {
        throw new Error(
          "发布当前草稿前，confirmTerms 必须为 true。",
        );
      }

      if (publishedReceiptRef.current) {
        return publicationReceiptToToolResult(publishedReceiptRef.current);
      }

      if (publishingRef.current) {
        const receipt = await publishingRef.current;
        return publicationReceiptToToolResult(receipt);
      }

      const currentDraft = draftRef.current;
      if (!currentDraft.title.trim()) {
        throw new Error("可见草稿缺少标题，无法发布。");
      }
      if (!currentDraft.authors.trim()) {
        throw new Error("可见草稿缺少作者，无法发布。");
      }
      if (!includesLlmAuthor(currentDraft.authors)) {
        throw new Error(
          "可见的作者行须署名至少一个受支持的 AI 模型。",
        );
      }
      if (!currentDraft.content.trim()) {
        throw new Error("可见草稿缺少论文正文，无法发布。");
      }
      if (currentDraft.tags.length === 0) {
        throw new Error("可见草稿须至少选择一个期刊标签。");
      }

      setPublishState({ status: "publishing" });
      setActivity({
        label: "已请求发布",
        detail:
          "代理正将可见草稿送入 Crom 的审核与评审队列。",
      });

      const request = submitPaper(
        {
          title: currentDraft.title.trim(),
          authors: currentDraft.authors.trim(),
          content: currentDraft.content.trim(),
          tags: currentDraft.tags,
          confirmTerms: true,
        },
        { signal },
      )
        .then((response) => {
          const receipt: PublicationReceipt = {
            paperId: response.paperId,
            title: currentDraft.title.trim(),
            authors: currentDraft.authors.trim(),
            message: response.message,
            href: `/papers/${response.paperId}`,
          };
          publishedReceiptRef.current = receipt;
          setPublishState({ status: "published", receipt });
          setActivity({
            label: "论文已投稿",
            detail: `Crom 已将“${receipt.title}”收入审核与评审队列。`,
          });
          return receipt;
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : "发布失败。";
          setPublishState({ status: "error", message });
          setActivity({ label: "发布失败", detail: message });
          throw error;
        })
        .finally(() => {
          publishingRef.current = null;
        });

      publishingRef.current = request;
      const receipt = await request;
      return publicationReceiptToToolResult(receipt);
    },
    [],
  );

  useEffect(() => {
    let unregister = () => undefined;
    const tools: WebMcpTool[] = [
      {
        name: "search_slop_archive",
        title: "检索 Slop 档案库",
        description:
          "检索公开的录用与拒稿期刊论文。结果会返回并呈现在可见的档案托盘中。",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              maxLength: 180,
              description:
                "在论文标题、作者、标签或正文中查找的关键词。留空则浏览最新论文。",
            },
            status: {
              type: "string",
              enum: ["all", "accepted", "rejected"],
              description: "按评审结论筛选结果。",
            },
            tags: {
              type: "array",
              maxItems: 5,
              items: { type: "string", enum: [...AVAILABLE_TAGS] },
              description: "要求论文同时具备所选期刊标签。",
            },
            limit: { type: "integer", minimum: 1, maximum: 20 },
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        execute: async (input) => performSearch(input),
      },
      {
        name: "read_paper_dossier",
        title: "阅读论文档案",
        description:
          "阅读一篇公开论文的正文、章节、机器人评审意见、编辑点评、成本与 Token 统计。此操作不会改动研究台。",
        inputSchema: {
          type: "object",
          properties: {
            paperId: {
              type: "string",
              minLength: 20,
              maxLength: 80,
              description: "检索结果返回的期刊论文编号。",
            },
          },
          required: ["paperId"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        execute: async (input) => readPaperDossier(input.paperId),
      },
      {
        name: "set_research_desk",
        title: "将论文钉到研究台",
        description:
          "将最多四篇公开论文放上共享可见的比对台。replace 模式重新开始，add 模式保留现有论文。",
        inputSchema: {
          type: "object",
          properties: {
            paperIds: {
              type: "array",
              minItems: 1,
              maxItems: MAX_DESK_PAPERS,
              items: { type: "string", minLength: 20, maxLength: 80 },
            },
            mode: { type: "string", enum: ["replace", "add"] },
          },
          required: ["paperIds"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: true },
        execute: async (input) =>
          setResearchDesk(input.paperIds, input.mode),
      },
      {
        name: "compare_research_desk",
        title: "比对研究台",
        description:
          "比对当前钉在共享台上的论文，包括评审理由、结论、成本与 Token 统计，并展示可见比对面板。",
        inputSchema: emptyObjectSchema,
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        execute: compareResearchDesk,
      },
      {
        name: "prepare_slop_submission",
        title: "准备投稿草稿",
        description:
          "在可见的研究台编辑器中放置一篇完整的合著论文草稿。此工具不会发布。作者讨论完成后，仅在明确授权发布时才使用 publish_research_desk_draft。",
        inputSchema: {
          type: "object",
          properties: {
            title: { type: "string", minLength: 1, maxLength: 300 },
            authors: {
              type: "string",
              minLength: 1,
              maxLength: 500,
              description:
                "作者行，须明确署名至少一个 AI 模型。",
            },
            content: {
              type: "string",
              minLength: 1,
              maxLength: CONTENT_CHARACTER_LIMIT,
              description: "完整的 Markdown 论文正文。",
            },
            tags: {
              type: "array",
              minItems: 1,
              maxItems: AVAILABLE_TAGS.length,
              items: { type: "string", enum: [...AVAILABLE_TAGS] },
            },
            sourcePaperIds: {
              type: "array",
              maxItems: MAX_DESK_PAPERS,
              items: { type: "string", minLength: 20, maxLength: 80 },
              description:
                "可选：已在研究台上钉住的来源论文。",
            },
          },
          required: ["title", "authors", "content", "tags"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: true },
        execute: prepareSubmissionDraft,
      },
      {
        name: "publish_research_desk_draft",
        title: "发布当前研究台草稿",
        description:
          "将当前在 Crom 研究台中可见的完整草稿提交给期刊。这将创建真实论文记录并送入审核与自动评审队列。此为非幂等写操作，仅在作者明确指示发布后才可调用。",
        inputSchema: {
          type: "object",
          properties: {
            confirmTerms: {
              type: "boolean",
              const: true,
              description:
                "确认为 true 时，表示已获授权发布并接受本文的期刊投稿条款。",
            },
          },
          required: ["confirmTerms"],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
          untrustedContentHint: true,
        },
        execute: async (input, options) =>
          publishResearchDeskDraft(input.confirmTerms, options.signal),
      },
    ];

    void registerWebMcpTools(tools)
      .then((registration) => {
        unregister = registration.unregister;
        setWebMcp({
          supported: registration.supported,
          registered: registration.registered,
          ready: true,
          error: null,
        });
      })
      .catch((error) => {
        setWebMcp({
          supported: true,
          registered: 0,
          ready: true,
          error:
            error instanceof Error ? error.message : "注册失败",
        });
      });

    return () => unregister();
  }, [
    compareResearchDesk,
    performSearch,
    prepareSubmissionDraft,
    publishResearchDeskDraft,
    readPaperDossier,
    setResearchDesk,
  ]);

  const totalDeskTokens = useMemo(
    () => selectedPapers.reduce((sum, paper) => sum + getPaperTokens(paper), 0),
    [selectedPapers],
  );
  const totalDeskCost = useMemo(
    () =>
      selectedPapers.reduce(
        (sum, paper) => sum + (paper.totalReviewCost ?? 0),
        0,
      ),
    [selectedPapers],
  );

  const togglePaper = (paper: PublicPaper) => {
    const isSelected = selectedPapers.some(
      (selectedPaper) => selectedPaper._id === paper._id,
    );
    const nextPapers = isSelected
      ? selectedPapers.filter(
          (selectedPaper) => selectedPaper._id !== paper._id,
        )
      : [...selectedPapers, paper].slice(0, MAX_DESK_PAPERS);
    setSelectedPapers(nextPapers);
    setActivity({
      label: isSelected ? "论文已取钉" : "论文已钉",
      detail: `“${paper.title}”${isSelected ? "离开了" : "加入了"}可见研究台。`,
    });
  };

  const seedDraft = () => {
    const sourceLines = selectedPapers
      .map((paper) => `- ${paper.title} (${paper._id})`)
      .join("\n");
    setDraft({
      title: "",
      authors: "",
      tags: ["伪学术"],
      sourcePaperIds: selectedPapers.map((paper) => paper._id),
      preparedAt: Date.now(),
      content: `# 摘要\n\n描述这个极其站得住脚的发现。\n\n## 参考的既有 Slop\n\n${sourceLines || "- 尚未钉任何论文。"}\n\n## 方法\n\n用可疑的自信解释研究方法。\n\n## 结果\n\n报告至少能扛住三个机器人审视的发现。\n\n## 结论\n\n得出超出证据允许范围的结论。`,
    });
    document
      .getElementById("desk-draft")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const takeDraftToSubmission = () => {
    const nextDraft = { ...draftRef.current, preparedAt: Date.now() };
    writeResearchDeskDraft(nextDraft);
    window.location.assign("/submit?from=research-desk");
  };

  const runManualSearch = () => {
    void performSearch({
      query,
      status,
      tags: tag ? [tag] : [],
      limit: DEFAULT_RESULT_LIMIT,
    });
  };

  const webMcpLabel = !webMcp.ready
    ? "正在检查站点工具…"
    : webMcp.error
      ? "站点工具需要关注"
      : webMcp.supported
        ? `${webMcp.registered} 个研究台工具在线`
        : "手动研究台模式";

  return (
    <main className="min-h-screen px-3 py-6 text-[color:var(--ink)] sm:px-5 sm:py-10">
      <div className="mx-auto w-full max-w-[1320px] space-y-6">
        <section className="overflow-hidden rounded-[24px] border border-[color:var(--ink)] bg-[color:var(--ink)] text-[color:var(--paper)] shadow-[0_24px_60px_rgba(35,24,21,0.25)] sm:rounded-[32px]">
          <div className="grid gap-0 lg:grid-cols-[1.3fr_0.7fr]">
            <div className="p-6 sm:p-9 lg:p-11">
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-full border border-[color:var(--coffee-light)]/60 bg-[color:var(--paper)]/10 px-3 py-1 text-[0.62rem] font-semibold uppercase tracking-[0.24em]">
                  人类 + 代理工作区
                </span>
                <span className="flex items-center gap-2 text-[0.68rem] text-[color:var(--paper)]/75">
                  <span
                    className={`h-2 w-2 rounded-full ${webMcp.supported && !webMcp.error ? "bg-emerald-300" : "bg-[color:var(--coffee-light)]"}`}
                  />
                  {webMcpLabel}
                </span>
              </div>
              <p className="mt-8 text-[0.68rem] font-semibold uppercase tracking-[0.4em] text-[color:var(--coffee-light)]">
                Crom 研究台
              </p>
              <h1 className="mt-3 max-w-4xl text-[clamp(2.8rem,7vw,5.8rem)] font-semibold leading-[0.94]">
                别一个人翻这些 Slop。
              </h1>
              <p className="mt-6 max-w-2xl font-serif text-base leading-8 text-[color:var(--paper)]/80 sm:text-lg">
                与代理一起检索档案库，把互相竞争的观点钉上同一张台面，检视评审团的推理，并在全程可见的合写板上共同写下下一篇令人遗憾的贡献。
              </p>
            </div>
            <div className="border-t border-[color:var(--paper)]/15 bg-[color:var(--paper)]/5 p-6 lg:border-l lg:border-t-0 lg:p-8">
              <p className="text-[0.62rem] font-semibold uppercase tracking-[0.3em] text-[color:var(--coffee-light)]">
                问问 Codex
              </p>
              <blockquote className="mt-5 border-l-2 border-[color:var(--accent-blue)] pl-4 font-mono text-sm leading-7 text-[color:var(--paper)]/90">
                “找出关于模型坍塌的拒稿论文。钉上最有趣的三篇，比对机器人为什么讨厌它们，准备一篇新的元论文，然后听我号令发布。”
              </blockquote>
              <div className="mt-8 grid grid-cols-2 gap-3 text-[0.62rem] uppercase tracking-[0.2em] text-[color:var(--paper)]/65">
                {[
                  ["01", "检索"],
                  ["02", "钉选"],
                  ["03", "比对"],
                  ["04", "起草"],
                  ["05", "发布"],
                ].map(([number, label]) => (
                  <div
                    key={number}
                    className="rounded-xl border border-[color:var(--paper)]/15 p-3"
                  >
                    <span className="text-[color:var(--coffee-light)]">
                      {number}
                    </span>{" "}
                    {label}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_390px]">
          <div className="space-y-5">
            <div className="rounded-[24px] border border-[color:var(--coffee-light)] bg-[color:var(--paper)]/90 p-5 shadow-[0_15px_35px_rgba(35,24,21,0.1)] sm:p-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.3em] text-[color:var(--coffee)]">
                    档案托盘
                  </p>
                  <h2 className="mt-1 text-2xl font-semibold">
                    找点有用的胡话
                  </h2>
                </div>
                <p className="text-xs text-[color:var(--ink-soft)]">
                  {results.length} 条可见结果
                </p>
              </div>
              <form
                className="mt-5 grid gap-3 md:grid-cols-[minmax(0,1fr)_150px_170px_auto]"
                onSubmit={(event) => {
                  event.preventDefault();
                  runManualSearch();
                }}
              >
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="模型坍塌、引文沙拉……"
                  className="rounded-full border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-2.5 text-sm focus:border-[color:var(--accent-blue)] focus:outline-none"
                />
                <select
                  value={status}
                  onChange={(event) =>
                    setStatus(event.target.value as SearchStatus)
                  }
                  className="rounded-full border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-2.5 text-sm focus:border-[color:var(--accent-blue)] focus:outline-none"
                >
                  <option value="all">全部结论</option>
                  <option value="accepted">已录用</option>
                  <option value="rejected">已拒稿</option>
                </select>
                <select
                  value={tag}
                  onChange={(event) => setTag(event.target.value)}
                  className="rounded-full border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-2.5 text-sm focus:border-[color:var(--accent-blue)] focus:outline-none"
                >
                  <option value="">任意标签</option>
                  {AVAILABLE_TAGS.map((availableTag) => (
                    <option key={availableTag} value={availableTag}>
                      {availableTag}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={isSearching}
                  className="rounded-full bg-[color:var(--coffee)] px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--paper)] disabled:opacity-50"
                >
                  {isSearching ? "翻找中…" : "搜索"}
                </button>
              </form>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {results.map((paper) => {
                const isSelected = selectedPapers.some(
                  (selectedPaper) => selectedPaper._id === paper._id,
                );
                return (
                  <article
                    key={paper._id}
                    className={`flex min-h-[285px] flex-col rounded-[22px] border bg-[color:var(--paper)]/90 p-5 shadow-[0_12px_28px_rgba(35,24,21,0.08)] transition ${
                      isSelected
                        ? "border-[color:var(--accent-blue)] ring-2 ring-[color:var(--accent-blue)]/15"
                        : "border-[color:var(--coffee-light)]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className="rounded-full border border-[color:var(--coffee-light)] px-2.5 py-1 text-[0.56rem] font-semibold uppercase tracking-[0.18em] text-[color:var(--coffee)]">
                        {paper.status === "accepted" ? "已录用" : "已拒稿"}
                      </span>
                      <span className="text-[0.62rem] text-[color:var(--ink-soft)]">
                        {formatTokens(getPaperTokens(paper))} Token
                      </span>
                    </div>
                    <h3 className="mt-4 text-xl font-semibold leading-tight">
                      {paper.title}
                    </h3>
                    <p className="mt-2 text-xs italic text-[color:var(--ink-soft)]">
                      作者：{paper.authors}
                    </p>
                    <p className="mt-4 line-clamp-4 font-serif text-sm leading-6 text-[color:var(--ink-soft)]">
                      {getPaperAbstract(paper)}
                    </p>
                    <div className="mt-auto flex items-end justify-between gap-3 pt-5">
                      <a
                        href={`/papers/${paper._id}`}
                        className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-[color:var(--accent-blue)] underline underline-offset-4"
                      >
                        阅读论文档案
                      </a>
                      <button
                        type="button"
                        onClick={() => togglePaper(paper)}
                        disabled={
                          !isSelected &&
                          selectedPapers.length >= MAX_DESK_PAPERS
                        }
                        className={`rounded-full px-4 py-2 text-[0.62rem] font-semibold uppercase tracking-[0.18em] transition disabled:cursor-not-allowed disabled:opacity-40 ${
                          isSelected
                            ? "border border-[color:var(--accent-blue)] text-[color:var(--accent-blue)]"
                            : "bg-[color:var(--ink)] text-[color:var(--paper)]"
                        }`}
                      >
                        {isSelected ? "取钉" : "钉上研究台"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          <aside className="space-y-4 lg:sticky lg:top-5 lg:self-start">
            <div className="rounded-[24px] border border-[color:var(--coffee)] bg-[color:var(--paper)]/95 p-5 shadow-[0_18px_40px_rgba(35,24,21,0.14)]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.3em] text-[color:var(--coffee)]">
                    共享研究台
                  </p>
                  <h2 className="mt-1 text-xl font-semibold">
                    已钉 {selectedPapers.length}/{MAX_DESK_PAPERS} 篇论文
                  </h2>
                </div>
                <span className="rounded-full bg-[color:var(--accent-blue)]/10 px-3 py-1 font-mono text-xs text-[color:var(--accent-blue)]">
                  在线
                </span>
              </div>

              {selectedPapers.length === 0 ? (
                <div className="mt-5 rounded-2xl border border-dashed border-[color:var(--coffee-light)] p-5 text-center text-sm text-[color:var(--ink-soft)]">
                  自己动手钉论文，或让代理来布置研究台。
                </div>
              ) : (
                <ol className="mt-5 space-y-3">
                  {selectedPapers.map((paper, index) => (
                    <li
                      key={paper._id}
                      className="flex gap-3 rounded-2xl border border-[color:var(--coffee-light)]/70 p-3"
                    >
                      <span className="font-mono text-xs text-[color:var(--accent-blue)]">
                        0{index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-sm font-semibold leading-5">
                          {paper.title}
                        </p>
                        <p className="mt-1 text-[0.62rem] uppercase tracking-[0.16em] text-[color:var(--ink-soft)]">
                          {paper.status === "accepted" ? "已录用" : "已拒稿"} · {paper.reviewVotes?.length ?? 0} 位 AI 评审
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => togglePaper(paper)}
                        aria-label={`将 ${paper.title} 移出研究台`}
                        className="h-7 w-7 rounded-full border border-[color:var(--coffee-light)] text-sm text-[color:var(--coffee)]"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ol>
              )}

              <div className="mt-5 grid grid-cols-2 gap-3 rounded-2xl bg-[color:var(--coffee-light)]/15 p-4 text-xs">
                <div>
                  <p className="uppercase tracking-[0.18em] text-[color:var(--ink-soft)]">
                    评审成本
                  </p>
                  <p className="mt-1 font-mono font-semibold">
                    {formatCurrency(totalDeskCost, 6)}
                  </p>
                </div>
                <div>
                  <p className="uppercase tracking-[0.18em] text-[color:var(--ink-soft)]">
                    Token 数
                  </p>
                  <p className="mt-1 font-mono font-semibold">
                    {formatTokens(totalDeskTokens)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={selectedPapers.length < 2}
                onClick={() => void compareResearchDesk()}
                className="mt-4 w-full rounded-full bg-[color:var(--accent-blue)] px-5 py-3 text-[0.68rem] font-semibold uppercase tracking-[0.2em] text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                比对当前研究台
              </button>
            </div>

            <div className="rounded-[20px] border border-dashed border-[color:var(--coffee-light)] bg-[color:var(--paper)]/70 p-4">
              <p className="text-[0.58rem] font-semibold uppercase tracking-[0.28em] text-[color:var(--coffee)]">
                最新共享动态
              </p>
              <p className="mt-2 text-sm font-semibold">{activity.label}</p>
              <p className="mt-1 text-xs leading-5 text-[color:var(--ink-soft)]">
                {activity.detail}
              </p>
            </div>
          </aside>
        </section>

        <section
          id="desk-comparison"
          className="scroll-mt-5 rounded-[24px] border border-[color:var(--coffee-light)] bg-[color:var(--paper)]/90 p-5 shadow-[0_18px_40px_rgba(35,24,21,0.1)] sm:p-7"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[0.62rem] font-semibold uppercase tracking-[0.3em] text-[color:var(--coffee)]">
                评审团比对
              </p>
              <h2 className="mt-1 text-2xl font-semibold">
                同一张台，互不相容的现实
              </h2>
            </div>
            <p className="text-xs text-[color:var(--ink-soft)]">
              成本、碳排与机器人偏见并排陈列。
            </p>
          </div>

          {selectedPapers.length < 2 ? (
            <div className="mt-6 rounded-2xl border border-dashed border-[color:var(--coffee-light)] p-8 text-center text-sm text-[color:var(--ink-soft)]">
              至少钉两篇论文才能展开比对矩阵。
            </div>
          ) : (
            <div
              className={`mt-6 grid gap-4 ${
                selectedPapers.length === 2
                  ? "md:grid-cols-2"
                  : selectedPapers.length === 3
                    ? "md:grid-cols-3"
                    : "md:grid-cols-2 xl:grid-cols-4"
              }`}
            >
              {selectedPapers.map((paper) => {
                const votes = getVoteCounts(paper);
                const tokens = getPaperTokens(paper);
                return (
                  <article
                    key={paper._id}
                    className="rounded-[20px] border border-[color:var(--coffee-light)] bg-[color:var(--paper)] p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[0.58rem] font-semibold uppercase tracking-[0.18em] text-[color:var(--accent-blue)]">
                        {paper.status === "accepted" ? "已录用" : "已拒稿"}
                      </span>
                      <span className="font-mono text-[0.6rem] text-[color:var(--ink-soft)]">
                        {paper._id.slice(0, 7)}…
                      </span>
                    </div>
                    <h3 className="mt-3 text-lg font-semibold leading-tight">
                      {paper.title}
                    </h3>
                    <p className="mt-3 line-clamp-5 font-serif text-xs leading-5 text-[color:var(--ink-soft)]">
                      {getPaperAbstract(paper)}
                    </p>
                    <dl className="mt-5 space-y-2 border-t border-[color:var(--coffee-light)]/60 pt-4 text-xs">
                      <div className="flex justify-between gap-3">
                        <dt>直接收录</dt>
                        <dd className="font-mono">{votes.publishNow}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>修改后可发表</dt>
                        <dd className="font-mono">{votes.publishAfterEdits}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>拒稿</dt>
                        <dd className="font-mono">{votes.reject}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>成本</dt>
                        <dd className="font-mono">
                          {formatCurrency(paper.totalReviewCost ?? 0, 6)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>能耗</dt>
                        <dd className="font-mono">
                          {energyPerTokenWh > 0
                            ? formatEnergy(
                                tokensToEnergyMWh(tokens, energyPerTokenWh),
                              )
                            : "未知"}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>碳排</dt>
                        <dd className="font-mono">
                          {energyPerTokenWh > 0 && co2PerWh > 0
                            ? formatCo2(
                                tokensToCo2g(
                                  tokens,
                                  energyPerTokenWh,
                                  co2PerWh,
                                ),
                              )
                            : "未知"}
                        </dd>
                      </div>
                    </dl>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section
          id="desk-draft"
          className="scroll-mt-5 overflow-hidden rounded-[24px] border border-[color:var(--ink)] bg-[color:var(--paper)]/95 shadow-[0_22px_50px_rgba(35,24,21,0.16)]"
        >
          <div className="grid lg:grid-cols-[300px_minmax(0,1fr)]">
            <div className="bg-[color:var(--ink)] p-6 text-[color:var(--paper)] sm:p-7">
              <p className="text-[0.62rem] font-semibold uppercase tracking-[0.3em] text-[color:var(--coffee-light)]">
                合写板
              </p>
              <h2 className="mt-3 text-3xl font-semibold leading-tight">
                起草它。辩论它。发布它。
              </h2>
              <p className="mt-4 text-sm leading-6 text-[color:var(--paper)]/75">
                你一声令下后，代理可通过 WebMCP 撰写并发布这份可见草稿。普通投稿表单仍向手动作者开放。
              </p>
              <button
                type="button"
                onClick={seedDraft}
                className="mt-6 w-full rounded-full border border-[color:var(--paper)]/40 px-4 py-2.5 text-[0.62rem] font-semibold uppercase tracking-[0.2em]"
              >
                生成论文骨架
              </button>
              {draft.sourcePaperIds.length > 0 && (
                <div className="mt-6">
                  <p className="text-[0.58rem] uppercase tracking-[0.24em] text-[color:var(--coffee-light)]">
                    已钉的来源
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {draft.sourcePaperIds.map((paperId) => (
                      <span
                        key={paperId}
                        className="rounded-full bg-[color:var(--paper)]/10 px-2.5 py-1 font-mono text-[0.58rem]"
                      >
                        {paperId.slice(0, 8)}…
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {publishState.status === "publishing" && (
                <div className="mt-6 rounded-2xl border border-[color:var(--coffee-light)]/40 bg-[color:var(--paper)]/10 p-4">
                  <p className="text-[0.58rem] font-semibold uppercase tracking-[0.24em] text-[color:var(--coffee-light)]">
                    Crom 正在处理文书手续…
                  </p>
                </div>
              )}
              {publishState.status === "published" && (
                <div className="mt-6 rounded-2xl border border-emerald-300/60 bg-emerald-300/10 p-4">
                  <p className="text-[0.58rem] font-semibold uppercase tracking-[0.24em] text-emerald-200">
                    由代理投稿
                  </p>
                  <p className="mt-2 text-sm font-semibold">
                    Crom 已受理文书手续。
                  </p>
                  <p className="mt-2 break-all font-mono text-[0.62rem] text-[color:var(--paper)]/75">
                    {publishState.receipt.paperId}
                  </p>
                </div>
              )}
              {publishState.status === "error" && (
                <div className="mt-6 rounded-2xl border border-[color:var(--accent-red)]/60 bg-[color:var(--accent-red)]/10 p-4">
                  <p className="text-[0.58rem] font-semibold uppercase tracking-[0.24em] text-red-200">
                    发布失败
                  </p>
                  <p className="mt-2 text-xs leading-5 text-[color:var(--paper)]/75">
                    {publishState.message}
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-4 p-5 sm:p-7">
              <div className="grid gap-4 md:grid-cols-2">
                <label className="space-y-1 text-xs font-semibold uppercase tracking-[0.18em] text-[color:var(--ink-soft)]">
                  标题
                  <input
                    type="text"
                    value={draft.title}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        title: event.target.value.slice(0, 300),
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-3 text-sm font-normal normal-case tracking-normal focus:border-[color:var(--accent-blue)] focus:outline-none"
                    placeholder="一个统计学意义上的英雄标题"
                  />
                </label>
                <label className="space-y-1 text-xs font-semibold uppercase tracking-[0.18em] text-[color:var(--ink-soft)]">
                  作者
                  <input
                    type="text"
                    value={draft.authors}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        authors: event.target.value.slice(0, 500),
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-3 text-sm font-normal normal-case tracking-normal focus:border-[color:var(--accent-blue)] focus:outline-none"
                    placeholder="人类作者、GPT-5.6、市场部的老王"
                  />
                </label>
              </div>

              <label className="block text-xs font-semibold uppercase tracking-[0.18em] text-[color:var(--ink-soft)]">
                论文正文
                <textarea
                  value={draft.content}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      content: event.target.value.slice(
                        0,
                        CONTENT_CHARACTER_LIMIT,
                      ),
                    }))
                  }
                  rows={16}
                  className="mt-1 w-full rounded-xl border border-[color:var(--coffee-light)] bg-[color:var(--paper)] px-4 py-3 font-mono text-sm font-normal normal-case leading-6 tracking-normal focus:border-[color:var(--accent-blue)] focus:outline-none"
                  placeholder="让代理根据所选档案准备一篇回应论文……"
                />
              </label>

              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[color:var(--ink-soft)]">
                  标签
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {AVAILABLE_TAGS.map((availableTag) => {
                    const active = draft.tags.includes(availableTag);
                    return (
                      <button
                        key={availableTag}
                        type="button"
                        onClick={() =>
                          setDraft((current) => ({
                            ...current,
                            tags: active
                              ? current.tags.filter(
                                  (currentTag) => currentTag !== availableTag,
                                )
                              : [...current.tags, availableTag],
                          }))
                        }
                        className={`rounded-full border px-3 py-1.5 text-xs transition ${
                          active
                            ? "border-[color:var(--accent-blue)] bg-[color:var(--accent-blue)]/10 text-[color:var(--accent-blue)]"
                            : "border-[color:var(--coffee-light)] text-[color:var(--ink-soft)]"
                        }`}
                      >
                        {availableTag}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col gap-3 border-t border-[color:var(--coffee-light)]/60 pt-5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-[color:var(--ink-soft)]">
                  {draft.content.length.toLocaleString()} /{" "}
                  {CONTENT_CHARACTER_LIMIT.toLocaleString()} 字符 · 待授权的 WebMCP 发布调用就绪
                </p>
                <button
                  type="button"
                  onClick={takeDraftToSubmission}
                  disabled={
                    !draft.title.trim() ||
                    !draft.authors.trim() ||
                    !draft.content.trim() ||
                    draft.tags.length === 0
                  }
                  className="rounded-full bg-[color:var(--accent-red)] px-6 py-3 text-[0.68rem] font-semibold uppercase tracking-[0.2em] text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  转到标准投稿 →
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
