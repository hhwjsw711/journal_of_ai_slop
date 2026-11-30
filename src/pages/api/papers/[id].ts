import type { APIRoute } from "astro";
import { resolveConvexSiteOrigin } from "@/lib/papersApi";

export const prerender = false;

const buildConvexUrl = (id: string) => {
  const origin = resolveConvexSiteOrigin();
  if (!origin) {
    throw new Error(
      "缺少 Convex site 源，请设置 PUBLIC_CONVEX_SITE_URL 或 CONVEX_SITE_URL。",
    );
  }

  return new URL(`/api/papers/${id}`, origin);
};

export const GET: APIRoute = async ({ params }) => {
  try {
    const id = params.id;
    if (!id) {
      return new Response(JSON.stringify({ error: "必须提供论文编号" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const target = buildConvexUrl(id);
    const response = await fetch(target, {
      headers: {
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });

    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("content-type") ?? "application/json",
        "Cache-Control":
          response.headers.get("cache-control") ??
          "public, max-age=0, s-maxage=300, stale-while-revalidate=1800",
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "无法连接论文 API";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
