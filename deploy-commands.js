import { REST, Routes } from 'discord.js';
import { data as karaokeData } from './commands/karaoke.js';
import { data as utauData }    from './commands/utau.js';
import 'dotenv/config';

const rest = new REST().setToken(process.env.DISCORD_TOKEN);

await rest.put(
  Routes.applicationCommands(process.env.CLIENT_ID),
  { body: [karaokeData.toJSON(), utauData.toJSON()] },
);

console.log('✅ グローバルスラッシュコマンド登録完了 (反映まで最大1時間)');
