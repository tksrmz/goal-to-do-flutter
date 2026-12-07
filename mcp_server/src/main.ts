import { loadConfig } from './config.ts';
import { FirebaseSession } from './data/session.ts';
import { createApp } from './http.ts';
import { todayIn } from './tools.ts';

const config = loadConfig();
const session = new FirebaseSession(config);
const app = createApp(config.apiKeys, {
  store: () => session.repository(),
  today: todayIn(config.timeZone),
});
app.listen(config.port, () => {
  console.log(JSON.stringify({ message: 'listening', port: config.port }));
});
process.on('SIGTERM', () => app.close());
