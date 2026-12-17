/**
 * CLI entry point for `npm run ingest`. Thin wrapper around runIngestion()
 * (scripts/ingest-prices.ts) — adds the env-var presence check, console
 * output, and process.exit. Kept separate from ingest-prices.ts so that
 * module (also imported by app/api/prices/ingest/route.ts's cron GET
 * handler) has no CLI-only process side effects.
 */
import { requireEnv } from './supabase-rest';
import { runIngestion } from './ingest-prices';

requireEnv();

const OPTIONAL_CHAINS = new Set(['victory', 'mahsanei_hashuk']);

async function main() {
  const results = await runIngestion();

  console.log('\n─── Summary ───────────────────────────────────────');
  for (const r of results) {
    console.log(
      `${r.chainId.padEnd(12)} fetched=${r.fetched}  matched=${r.matched}  inserted=${r.inserted}` +
        (r.errorText ? `  ERROR: ${r.errorText}` : '')
    );
  }

  // Victory and Mahsanei Hashuk (laibcatalog.co.il) often can't be reached from
  // GitHub's servers abroad: report them as warnings, not a failed run, so the
  // other chains keep updating nightly without a red run. Any other chain
  // failing still fails the run.
  const failed = results.filter((r) => r.errorText);
  for (const r of failed) {
    const level = OPTIONAL_CHAINS.has(r.chainId) ? 'warning' : 'error';
    if (process.env.GITHUB_ACTIONS) console.log(`::${level}::${r.chainId}: ${r.errorText}`);
  }
  const hardFailed = failed.filter((r) => !OPTIONAL_CHAINS.has(r.chainId));
  process.exit(hardFailed.length > 0 ? 1 : 0);
}

main();
