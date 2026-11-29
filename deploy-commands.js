import { REST, Routes } from 'discord.js';
import { data as karaokeData } from './commands/karaoke.js';
import { data as utauData }    from './commands/utau.js';
import 'dotenv/config';

const rest = new REST().setToken(process.env.DISCORD_TOKEN);

await rest.put(
  Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
  { body: [karaokeData.toJSON(), utauData.toJSON()] },
);

console.log('✅ スラッシュコマンド登録完了');
