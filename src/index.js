import { Client, GatewayIntentBits, REST, Routes } from 'discord.js';
import { execute as karaokeExecute, data as karaokeData } from './commands/karaoke.js';
import { execute as utauExecute, data as utauData } from './commands/utau.js';
import { createServer } from 'node:http';
import 'dotenv/config';

// Render Web Service用ダミーHTTPサーバー
const PORT = process.env.PORT || 3000;
createServer((_, res) => res.end('ok')).listen(PORT, () => {
  console.log(`🥔 HTTP listening on port ${PORT}`);
});

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  try {
    if (interaction.commandName === 'karaoke') await karaokeExecute(interaction);
    if (interaction.commandName === 'utau')    await utauExecute(interaction);
  } catch (err) {
    console.error(err);
    const msg = { content: `❌ 予期しないエラー: \`${err.message}\``, ephemeral: true };
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(msg).catch(() => {});
    } else {
      await interaction.reply(msg).catch(() => {});
    }
  }
});

client.once('ready', async () => {
  console.log(`🥔 Karaoke Bot ready — ${client.user.tag}`);

  // 起動時に自動でスラッシュコマンド登録
  try {
    const rest = new REST().setToken(process.env.DISCORD_TOKEN);
    await rest.put(
      Routes.applicationCommands(process.env.CLIENT_ID),
      { body: [karaokeData.toJSON(), utauData.toJSON()] },
    );
    console.log('✅ スラッシュコマンド登録完了');
  } catch (err) {
    console.error('❌ コマンド登録失敗:', err);
  }
});

client.login(process.env.DISCORD_TOKEN);
