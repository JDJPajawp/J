import {
  SlashCommandBuilder,
  ChannelType,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ComponentType,
} from 'discord.js';
import {
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  entersState,
} from '@discordjs/voice';
import { unlink } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { connectToChannel, downloadAudio } from './karaoke.js';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// スラッシュコマンド定義
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export const data = new SlashCommandBuilder()
  .setName('utau')
  .setDescription('曲を検索してリストから選んでカラオケ再生')
  .addStringOption(opt =>
    opt
      .setName('query')
      .setDescription('曲名やアーティスト名')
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
// 検索 (yt-dlp, ダウンロードなし)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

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

function ytdlpBaseArgs() {
  const args = ['--js-runtimes', 'nodejs'];
  const cookiePath = writeCookieFile();
  if (cookiePath) args.push('--cookies', cookiePath);
  return args;
}

function searchTracks(query) {
  return new Promise((resolve, reject) => {
    const args = [
      ...ytdlpBaseArgs(),
      `ytsearch5:${query}`,
      '--no-playlist',
      '--dump-json',
      '--no-download',
      '--flat-playlist',
    ];

    const proc = spawn('yt-dlp', args);
    let buf = '';
    let errBuf = '';

    proc.stdout.on('data', d => (buf += d.toString()));
    proc.stderr.on('data', d => (errBuf += d.toString()));
    proc.on('close', code => {
      if (code !== 0) return reject(new Error(`yt-dlp search failed:\n${errBuf}`));

      const tracks = buf
        .split('\n')
        .filter(Boolean)
        .map(line => {
          try {
            const j = JSON.parse(line);
            const secs = j.duration ?? 0;
            const duration = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
            return {
              id: j.id,
              title: (j.title ?? 'Unknown').slice(0, 90),
              channel: (j.channel ?? j.uploader ?? '不明').slice(0, 40),
              duration,
              url: j.webpage_url ?? `https://www.youtube.com/watch?v=${j.id}`,
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      resolve(tracks);
    });
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// コマンドハンドラ
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export async function execute(interaction) {
  await interaction.deferReply();

  const optChannel = interaction.options.getChannel('channel');
  const vcChannel = optChannel ?? interaction.member?.voice?.channel;

  if (!vcChannel) {
    return interaction.editReply('❌ VCを指定するか、ボイスチャンネルに入ってください。');
  }

  const perms = vcChannel.permissionsFor(interaction.guild.members.me);
  if (!perms.has('Connect') || !perms.has('Speak')) {
    return interaction.editReply(`❌ <#${vcChannel.id}> への接続/発言権限がありません。`);
  }

  const query = interaction.options.getString('query');

  await interaction.editReply({
    embeds: [
      new EmbedBuilder()
        .setColor(0xf5a623)
        .setDescription(`🔍 **"${query}"** を検索中...`),
    ],
  });

  // ① 検索
  let tracks;
  try {
    tracks = await searchTracks(query);
  } catch (err) {
    return interaction.editReply(`❌ 検索失敗: \`${err.message}\``);
  }

  if (tracks.length === 0) {
    return interaction.editReply('❌ 曲が見つかりませんでした。');
  }

  // ② SelectMenu表示
  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId('utau_select')
    .setPlaceholder('曲を選んでください')
    .addOptions(
      tracks.map((t, i) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(`${i + 1}. ${t.title}`)
          .setDescription(`${t.channel} · ${t.duration}`)
          .setValue(t.url)
      )
    );

  await interaction.editReply({
    embeds: [
      new EmbedBuilder()
        .setColor(0xf5a623)
        .setTitle(`🎵 "${query}" の検索結果`)
        .setDescription('再生する曲を選んでください (30秒でタイムアウト)'),
    ],
    components: [new ActionRowBuilder().addComponents(selectMenu)],
  });

  // ③ 選択待機
  const reply = await interaction.fetchReply();
  let selection;

  try {
    selection = await reply.awaitMessageComponent({
      componentType: ComponentType.StringSelect,
      filter: i => i.user.id === interaction.user.id,
      time: 30_000,
    });
  } catch {
    await interaction.editReply({
      embeds: [new EmbedBuilder().setColor(0xe74c3c).setDescription('⏱ タイムアウトしました。')],
      components: [],
    });
    return;
  }

  const selectedUrl   = selection.values[0];
  const selectedTrack = tracks.find(t => t.url === selectedUrl);

  await selection.update({
    embeds: [
      new EmbedBuilder()
        .setColor(0xf5a623)
        .setDescription(`⏬ **${selectedTrack.title}** をダウンロード中...`),
    ],
    components: [],
  });

  // ④ VC接続 + ダウンロード + 再生
  try {
    const [conn, { filePath, title }] = await Promise.all([
      connectToChannel(vcChannel, interaction.client),
      downloadAudio(selectedUrl, '/tmp'),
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
      components: [],
    });

    player.on(AudioPlayerStatus.Idle, () => unlink(filePath, () => {}));

  } catch (err) {
    console.error(err);
    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xe74c3c)
          .setDescription(`❌ 再生エラー: \`${err.message}\``),
      ],
      components: [],
    });
  }
}
