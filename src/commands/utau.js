// /utau は /karaoke と完全に同じ機能になったため
// karaoke.js の execute をそのまま再エクスポートする

import { SlashCommandBuilder, ChannelType } from 'discord.js';
import { execute as karaokeExecute } from './karaoke.js';

export const data = new SlashCommandBuilder()
  .setName('utau')
  .setDescription('曲を検索してリストから選んでVCで再生 (/karaokeと同じ)')
  .addStringOption(opt =>
    opt
      .setName('query')
      .setDescription('曲名やYouTubeのURL')
      .setRequired(true)
  )
  .addChannelOption(opt =>
    opt
      .setName('channel')
      .setDescription('接続するVC (省略で自分のVC)')
      .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
      .setRequired(false)
  );

export async function execute(interaction) {
  await karaokeExecute(interaction);
}
