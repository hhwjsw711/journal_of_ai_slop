import { useEcoModeState } from "@/hooks/useEcoModeState";

export default function EcoModeBannerIsland() {
  const { ecoMode } = useEcoModeState();

  if (!ecoMode) {
    return null;
  }

  return (
    <div className="mt-4 rounded-[22px] border border-[color:var(--coffee-light)] bg-[color:var(--coffee-light)]/20 px-4 py-3 text-[0.65rem] text-[color:var(--ink-soft)] shadow-[0_10px_30px_rgba(35,24,21,0.1)] sm:text-[0.75rem]">
      <p>
        当前处于生态模式浏览——货币与 Token 推理成本已替换为能耗与碳排指标。
        <a
          href="/sustainability"
          className="ml-1 font-semibold text-[color:var(--accent-blue)] underline"
        >
          阅读我们的可持续政策
        </a>
      </p>
    </div>
  );
}
