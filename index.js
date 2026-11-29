import { Client, GatewayIntentBits } from 'discord.js';
import { execute as karaokeExecute } from './commands/karaoke.js';
import { execute as utauExecute } from './commands/utau.js';
import 'dotenv/config';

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

client.once('ready', () => {
  console.log(`🥔 Karaoke Bot ready — ${client.user.tag}`);
});

client.login(process.env.DISCORD_TOKEN);
