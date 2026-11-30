import {
  SlashCommandBuilder,
  ChannelType,
  EmbedBuilder,
} from 'discord.js';
import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
} from '@discordjs/voice';
import { unlink } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// スラッシュコマンド定義
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export const data = new SlashCommandBuilder()
  .setName('karaoke')
  .setDescription('URLまたは曲名を直接指定してVCで流す')
  .addStringOption(opt =>
    opt
      .setName('url')
      .setDescription('YouTubeのURLまたは曲名')
      .setRequired(true)
  )
  .addChannelOption(opt =>
    opt
      .setName('channel')
      .setDescription('接続するVC (省略で自分のVC)')
      .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
      .setRequired(false)
  );

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ヘルパー
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function resolveVoiceChannel(interaction) {
  const optChannel = interaction.options.getChannel('channel');
  if (optChannel) return optChannel;
  return interaction.member?.voice?.channel ?? null;
}

export async function connectToChannel(channel, client) {
  if (!client.__voiceConnections) client.__voiceConnections = new Map();
  const existing = client.__voiceConnections.get(channel.guild.id);

  if (existing) {
    if (existing.joinConfig.channelId !== channel.id) {
      existing.rejoin({ channelId: channel.id });
    }
    return existing;
  }

  const conn = joinVoiceChannel({
    channelId: channel.id,
    guildId: channel.guild.id,
    adapterCreator: channel.guild.voiceAdapterCreator,
    selfDeaf: true,
  });

  await entersState(conn, VoiceConnectionStatus.Ready, 10_000);
  client.__voiceConnections.set(channel.guild.id, conn);
  conn.on(VoiceConnectionStatus.Destroyed, () => {
    client.__voiceConnections.delete(channel.guild.id);
  });

  return conn;
}

// Cookieファイルを一時書き出し (環境変数から)
function writeCookieFile() {
  const cookies = process.env.YOUTUBE_COOKIES;
  if (!cookies) return null;
  const cookiePath = '/tmp/yt-cookies.txt';
  import('node:fs').then(({ writeFileSync }) => {
    writeFileSync(cookiePath, cookies, 'utf8');
  }).catch(() => {});
  return cookiePath;
}

// 共通のyt-dlp追加引数
function ytdlpBaseArgs() {
  const args = ['--js-runtimes', 'nodejs'];
  const cookiePath = writeCookieFile();
  if (cookiePath) args.push('--cookies', cookiePath);
  return args;
}

export function downloadAudio(query, outDir) {
  return new Promise((resolve, reject) => {
    const target = query.startsWith('http') ? query : `ytsearch1:${query}`;
    const outTemplate = join(outDir, '%(id)s.%(ext)s');

    const args = [
      ...ytdlpBaseArgs(),
      '--no-playlist',
      '--extract-audio',
      '--audio-format', 'wav',
      '--audio-quality', '0',
      '--print', 'after_move:filepath',
      '--print', 'title',
      '-o', outTemplate,
      target,
    ];

    const proc = spawn('yt-dlp', args);
    const lines = [];
    let errBuf = '';

    proc.stdout.on('data', d =>
      lines.push(...d.toString().trim().split('\n').filter(Boolean))
    );
    proc.stderr.on('data', d => (errBuf += d.toString()));
    proc.on('close', code => {
      if (code !== 0) return reject(new Error(`yt-dlp failed:\n${errBuf}`));
      resolve({ filePath: lines[0].trim(), title: lines[1]?.trim() ?? 'Unknown' });
    });
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// コマンドハンドラ
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export async function execute(interaction) {
  await interaction.deferReply();

  const vcChannel = resolveVoiceChannel(interaction);
  if (!vcChannel) {
    return interaction.editReply('❌ VCを指定するか、ボイスチャンネルに入ってください。');
  }

  const perms = vcChannel.permissionsFor(interaction.guild.members.me);
  if (!perms.has('Connect') || !perms.has('Speak')) {
    return interaction.editReply(`❌ <#${vcChannel.id}> への接続/発言権限がありません。`);
  }

  const query = interaction.options.getString('url');

  await interaction.editReply({
    embeds: [
      new EmbedBuilder()
        .setColor(0xf5a623)
        .setDescription(`🥔 <#${vcChannel.id}> に接続中... \`${query}\` を準備しています`),
    ],
  });

  try {
    const [conn, { filePath, title }] = await Promise.all([
      connectToChannel(vcChannel, interaction.client),
      downloadAudio(query, '/tmp'),
    ]);

    const player = createAudioPlayer();
    const resource = createAudioResource(filePath);
    conn.subscribe(player);
    player.play(resource);

    await entersState(player, AudioPlayerStatus.Playing, 10_000);

    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x2ecc71)
          .setTitle('🎤 再生中')
          .addFields(
            { name: '曲', value: title, inline: true },
            { name: 'チャンネル', value: `<#${vcChannel.id}>`, inline: true },
          ),
      ],
    });

    player.on(AudioPlayerStatus.Idle, () => unlink(filePath, () => {}));

  } catch (err) {
    console.error(err);
    await interaction.editReply(`❌ エラー: \`${err.message}\``);
  }
}
