import { connect } from './cdp.mjs';
import { command } from './pipe.mjs';
const [url, seconds] = process.argv.slice(2);
const page = await connect({ newTab: true });
try {
  await page.enableDomains('Page');
  await page.send('Page.setLifecycleEventsEnabled', { enabled: true });
  const idle = new Set();
  page.on('Page.lifecycleEvent', (event) => {
    if (event.name === 'networkIdle') idle.add(event.loaderId);
  });
  const { loaderId, errorText } = await page.send('Page.navigate', { url });
  if (errorText) throw Error(errorText);
  const deadline = Date.now() + Number(seconds) * 1000;
  while (!idle.has(loaderId) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 100));
  const { result } = await page.send('Runtime.evaluate', {
    expression:
      '({url:location.href,title:document.title,html:document.documentElement.outerHTML})',
    returnByValue: true,
  });
  console.log(JSON.stringify(result.value));
} finally {
  page.close();
  await command('Target.closeTarget', { targetId: page.target.id });
}
