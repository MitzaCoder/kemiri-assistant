import { command, newPage, targets } from './pipe.mjs';
const args = process.argv.slice(2).filter((arg) => arg !== '--headless');
if (!args.length) {
  await targets();
  console.log('The private chat browser is ready.');
} else if (args.length === 1 && args[0] === 'stop') {
  await command('Browser.close');
} else if (args.length === 2 && args[0] === '--url') {
  await newPage(args[1]);
} else {
  throw Error(
    'The chat browser is headless with a fixed profile and no port. Use --url URL or stop.'
  );
}
