import { config } from '../utils/config.js';
import { resetDemoData } from '../services/demoDataService.js';
import { logger } from '../utils/logger.js';

async function main() {
  const result = await resetDemoData(config.dataDir);
  logger.info('CLI Demo Data Safe Reset complete', {
    dataDir: config.dataDir,
    removed: result.removed,
    retained: result.retained,
  });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  logger.error('Failed resetting demo data', { error: err.message });
  process.exit(1);
});
