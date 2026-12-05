import { config } from '../utils/config.js';
import { initializeDemoData } from '../services/demoDataService.js';
import { logger } from '../utils/logger.js';

async function main() {
  const result = await initializeDemoData(config.dataDir, config.demoDefaultPassword);
  logger.info('CLI Demo Data Initialization complete', {
    dataDir: config.dataDir,
    idempotent: result.idempotent,
    added_counts: result.added_counts,
  });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  logger.error('Failed initializing demo data', { error: err.message });
  process.exit(1);
});
