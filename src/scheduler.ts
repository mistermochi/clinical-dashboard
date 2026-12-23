/** Weekly surveillance scheduler using node-cron.
 * Runs every Monday at 1:00 AM when DATABASE_PATH is set (production mode). */
import cron from "node-cron";
import type { DbLike } from "./db-shim";
import { runSurveillance } from "./surveillance";

let scheduledTask: cron.ScheduledTask | null = null;

/** Start the weekly surveillance cron job.
 * Cron expression: "0 1 * * 1" = Monday 1:00 AM */
export function startScheduler(db: DbLike): void {
  if (scheduledTask) {
    console.log("[scheduler] Surveillance scheduler already running");
    return;
  }

  // Monday 1:00 AM
  const cronExpression = "0 1 * * 1";

  scheduledTask = cron.schedule(
    cronExpression,
    async () => {
      console.log("[scheduler] Starting weekly surveillance run...");
      try {
        const result = await runSurveillance(db);
        console.log(
          `[scheduler] Surveillance completed: checked=${result.checked}, added=${result.added}, errors=${result.errors.length}`,
        );
        if (result.errors.length > 0) {
          console.error("[scheduler] Surveillance errors:", result.errors);
        }
      } catch (err) {
        console.error("[scheduler] Surveillance failed:", err);
      }
    },
    {
      scheduled: true,
      timezone: "UTC",
    },
  );

  console.log(`[scheduler] Surveillance cron job scheduled: "${cronExpression}" (UTC)`);
}

/** Stop the surveillance cron job (used for graceful shutdown). */
export function stopScheduler(): void {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
    console.log("[scheduler] Surveillance scheduler stopped");
  }
}