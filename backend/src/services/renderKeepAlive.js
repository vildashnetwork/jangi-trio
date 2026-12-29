import cron from 'node-cron';

export function startRenderKeepAlive(externalUrl) {
  if (!externalUrl) {
    console.warn('RENDER_EXTERNAL_URL is not set; Render keep-alive cron is disabled.');
    return;
  }

  const healthUrl = new URL('/api/health', externalUrl);
  cron.schedule('*/10 * * * *', async () => {
    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) {
        console.error(`Render keep-alive health check returned HTTP ${response.status}.`);
      }
    } catch (error) {
      console.error('Render keep-alive health check failed:', error);
    }
  });

  console.log(`Render keep-alive health check scheduled every 10 minutes: ${healthUrl}`);
}
