import { internalMutation } from "../_generated/server";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";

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

    const drain = async (tableName: string, ids: Id<any>[]) => {
      let deleted = 0;
      for (const id of ids) {
        await ctx.db.delete(tableName, id);
        deleted += 1;
      }
      counts[tableName] = deleted;
    };

    const collectIds = async (
      collect: () => Promise<{ _id: Id<any> }[]>,
    ): Promise<Id<any>[]> => (await collect()).map((row) => row._id);

    // Drop stored sitemap files before deleting the metadata rows.
    for (const row of await ctx.db.query("sitemaps").collect()) {
      try {
        await ctx.storage.delete(row.fileId);
      } catch {
        // Storage entry already gone; continue clearing metadata.
      }
    }

    await drain("sitemaps", await collectIds(() => ctx.db.query("sitemaps").collect()));
    await drain("notificationEvents", await collectIds(() => ctx.db.query("notificationEvents").collect()));
    await drain("publishedEvents", await collectIds(() => ctx.db.query("publishedEvents").collect()));
    await drain("slopTweets", await collectIds(() => ctx.db.query("slopTweets").collect()));
    await drain("slopIdentifiers", await collectIds(() => ctx.db.query("slopIdentifiers").collect()));
    await drain("editorsComments", await collectIds(() => ctx.db.query("editorsComments").collect()));
    await drain("highlightedPapers", await collectIds(() => ctx.db.query("highlightedPapers").collect()));
    await drain("papersQueue", await collectIds(() => ctx.db.query("papersQueue").collect()));
    await drain("papers", await collectIds(() => ctx.db.query("papers").collect()));

    console.info(`[clearContentData] 已清空内容数据：${JSON.stringify(counts)}`);
    return null;
  },
});
