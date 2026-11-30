import { internalMutation } from "../_generated/server";
import { v } from "convex/values";

/**
 * One-off cleanup: deletes all paper/content data so the journal restarts with
 * a clean archive (e.g. after the zh-CN localization changed the tag values).
 *
 * Clears: papers, papersQueue, highlightedPapers, editorsComments,
 * slopIdentifiers, slopTweets, publishedEvents, notificationEvents, sitemaps.
 *
 * Keeps: environmentalImpactValues (Eco-mode config with defaults),
 * carbonLedgerSnapshots and carbonOffsets (financial audit trail of real
 * offset purchases — they are standalone records, not paper children).
 *
 * Run with: npx convex run migrations/clear_content_data:clearContentData
 */
export const clearContentData = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const counts: Record<string, number> = {};

    // Drop stored sitemap files before deleting the metadata rows.
    for (const row of await ctx.db.query("sitemaps").collect()) {
      try {
        await ctx.storage.delete(row.fileId);
      } catch {
        // Storage entry already gone; continue clearing metadata.
      }
    }

    const tables = [
      "sitemaps",
      "notificationEvents",
      "publishedEvents",
      "slopTweets",
      "slopIdentifiers",
      "editorsComments",
      "highlightedPapers",
      "papersQueue",
      "papers",
    ] as const;

    for (const table of tables) {
      let deleted = 0;
      for (const row of await ctx.db.query(table).collect()) {
        await ctx.db.delete(table, row._id);
        deleted += 1;
      }
      counts[table] = deleted;
    }

    console.info(`[clearContentData] 已清空内容数据：${JSON.stringify(counts)}`);
    return null;
  },
});
