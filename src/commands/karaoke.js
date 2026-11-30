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
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
} from '@discordjs/voice';
import { writeFileSync, unlink } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// スラッシュコマンド定義
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export const data = new SlashCommandBuilder()
  .setName('karaoke')
  .setDescription('曲を検索してリストから選んでVCで再生')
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

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Cookie & yt-dlp 共通設定
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

let _cookiePath = null;

function getCookiePath() {
  if (_cookiePath) return _cookiePath;
  const cookies = process.env.YOUTUBE_COOKIES;
  if (!cookies) return null;
  try {
    const p = '/tmp/yt-cookies.txt';
    writeFileSync(p, cookies, 'utf8');
    _cookiePath = p;
    return p;
  } catch {
    return null;
  }
}

function ytdlpBaseArgs() {
  const args = [
    '--js-runtimes', 'nodejs',
    '--extractor-args', 'youtube:player_client=tv_embedded,web',
  ];
  const cookiePath = getCookiePath();
  if (cookiePath) args.push('--cookies', cookiePath);
  return args;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// VC接続
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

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

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 検索 (ダウンロードなし)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function searchTracks(query) {
  return new Promise((resolve, reject) => {
    // URLが来たらそのまま1件、文字列なら5件検索
    const isUrl = query.startsWith('http');
    const target = isUrl ? query : `ytsearch5:${query}`;

    const args = [
      ...ytdlpBaseArgs(),
      target,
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
      if (code !== 0) return reject(new Error(errBuf.slice(-500)));

      const tracks = buf
        .split('\n')
        .filter(Boolean)
        .map(line => {
          try {
            const j = JSON.parse(line);
            const secs = j.duration ?? 0;
            const mm = String(Math.floor(secs / 60)).padStart(2, '0');
            const ss = String(secs % 60).padStart(2, '0');
            return {
              title:   (j.title ?? 'Unknown').slice(0, 90),
              channel: (j.channel ?? j.uploader ?? '不明').slice(0, 40),
              duration: `${mm}:${ss}`,
              url: j.webpage_url ?? `https://www.youtube.com/watch?v=${j.id}`,
            };
          } catch { return null; }
        })
        .filter(Boolean);

      resolve(tracks);
    });
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ダウンロード
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function downloadAudio(url, outDir) {
  return new Promise((resolve, reject) => {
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
      url,
    ];

    const proc = spawn('yt-dlp', args);
    const lines = [];
    let errBuf = '';

    proc.stdout.on('data', d =>
      lines.push(...d.toString().trim().split('\n').filter(Boolean))
    );
    proc.stderr.on('data', d => (errBuf += d.toString()));
    proc.on('close', code => {
      if (code !== 0) return reject(new Error(`yt-dlp failed:\n${errBuf.slice(-500)}`));
      resolve({ filePath: lines[0].trim(), title: lines[1]?.trim() ?? 'Unknown' });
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

  if (!tracks.length) {
    return interaction.editReply('❌ 曲が見つかりませんでした。');
  }

  // URL直打ちで1件だけ返ってきた場合はSelectMenu省略
  if (tracks.length === 1) {
    return playTrack(interaction, vcChannel, tracks[0]);
  }

  // ② SelectMenu表示
  const menu = new StringSelectMenuBuilder()
    .setCustomId('karaoke_select')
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
    components: [new ActionRowBuilder().addComponents(menu)],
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

  await playTrack(interaction, vcChannel, selectedTrack);
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 再生共通処理
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function playTrack(interaction, vcChannel, track) {
  try {
    const [conn, { filePath, title }] = await Promise.all([
      connectToChannel(vcChannel, interaction.client),
      downloadAudio(track.url, '/tmp'),
    ]);

    const player = createAudioPlayer();
    const resource = createAudioResource(filePath);
    conn.subscribe(player);
    player.play(resource);

    await entersState(player, AudioPlayerStatus.Playing, 15_000);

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
