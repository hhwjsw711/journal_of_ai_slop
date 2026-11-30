import { useEffect } from "react";
import {
  emptyObjectSchema,
  registerWebMcpTools,
  type WebMcpTool,
} from "@/lib/webmcp";

export default function WebMcpGatewayIsland() {
  useEffect(() => {
    let unregister = () => undefined;

    const tools: WebMcpTool[] = [
      {
        name: "get_journal_page_context",
        title: "检视当前期刊页面",
        description:
          "读取当前 The Journal of AI Slop 页面的标题、路由与可见论文编号。此操作不会改动页面。",
        inputSchema: emptyObjectSchema,
        annotations: { readOnlyHint: true },
        execute: async () => {
          const match = window.location.pathname.match(/^\/papers\/([^/]+)$/);
          return {
            title: document.title,
            route: window.location.pathname,
            paperId: match?.[1] ?? null,
            researchDeskOpen: window.location.pathname === "/desk",
          };
        },
      },
      {
        name: "open_croms_research_desk",
        title: "打开 Crom 研究台",
        description:
          "导航到共享的期刊研究台，可检索、比对论文并准备可见的投稿草稿。",
        inputSchema: emptyObjectSchema,
        annotations: { readOnlyHint: false },
        execute: async () => {
          if (window.location.pathname === "/desk") {
            return { opened: true, route: "/desk", alreadyOpen: true };
          }

          window.location.assign("/desk");
          return null;
        },
      },
    ];

    void registerWebMcpTools(tools)
      .then((registration) => {
        unregister = registration.unregister;
      })
      .catch((error) => {
        console.warn("无法注册期刊网关工具", error);
      });

    return () => unregister();
  }, []);

  return null;
}
