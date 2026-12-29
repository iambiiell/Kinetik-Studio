import { formatSrtTimestamp } from '../../data/demoData';
import type { VideoProject } from '../../types/studio';
import { QUALITY_PRESETS } from '../../types/studio';

/**
 * Quebra um texto longo em até 2 linhas equilibradas para exibição limpa em SRT.
 */
function wrapSubtitleLines(text: string, maxChars = 44): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if ((current + ' ' + word).trim().length <= maxChars) {
      current = (current + ' ' + word).trim();
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.join('\n');
}

/**
 * Gera conteúdo de legenda .srt cronometrado automaticamente a partir das cenas.
 */
export function buildSrtContent(project: VideoProject): string {
  const ordered = [...project.scenes].sort((a, b) => a.order - b.order);
  let cursorSec = 0;
  const blocks: string[] = [];

  ordered.forEach((scene, index) => {
    const start = cursorSec;
    const end = cursorSec + scene.durationSec;
    cursorSec = end;
    const text = scene.dialogue.trim() || `[Cena ${index + 1}: ${scene.title}]`;
    blocks.push(
      `${index + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${wrapSubtitleLines(text)}`
    );
  });

  return blocks.join('\n\n') + '\n';
}

/**
 * Gera o comando FFmpeg documentado que:
 * 1. Normaliza resolução, FPS, proporção (letterbox/pad limpo) e SAR de cada cena.
 * 2. Concatena cenas sem limite de duração usando concat demuxer.
 * 3. Opcionalmente mistura trilha sonora com volume ajustado e ducking.
 * 4. Opcionalmente embute legenda .srt (burn-in) ou mantém como trilha sidecar.
 * 5. Exporta MP4 H.264/AAC otimizado para streaming web com `+faststart`.
 */
export function buildFfmpegCommand(project: VideoProject): string {
  const { exportSettings } = project;
  const [width, height] = exportSettings.resolution.split('x');
  const slug = project.title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  const safeSlug = slug || 'kinetik_export';
  const quality = QUALITY_PRESETS[exportSettings.quality];
  const ordered = [...project.scenes].sort((a, b) => a.order - b.order);

  const lines: string[] = [
    `#!/usr/bin/env bash`,
    `# Pipeline de Exportação FFmpeg — Kinetik Studio`,
    `# Projeto: ${project.title} (${project.format} · ${exportSettings.resolution} · ${exportSettings.fps} fps)`,
    `# Cenas: ${ordered.length} | Sem limite fixo de duração`,
    `set -euo pipefail`,
    ``,
    `mkdir -p ./tmp_norm ./out`,
    `: > ./tmp_norm/concat_list.txt`,
    ``,
    `# 1. Normaliza cada cena (vídeo + áudio da fala clonada)`,
  ];

  ordered.forEach((scene, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    const videoIn = `./clips/scene_${num}_video.mp4`;
    const audioIn = `./audio/scene_${num}_voice.wav`;
    const outNorm = `./tmp_norm/scene_${num}_norm.mp4`;
    const fadeOutStart = Math.max(0, scene.durationSec - 0.35).toFixed(2);
    const transitionFilter =
      scene.transition === 'fade'
        ? `,fade=t=in:st=0:d=0.35,fade=t=out:st=${fadeOutStart}:d=0.35`
        : '';

    lines.push(
      `ffmpeg -y -i "${videoIn}" -i "${audioIn}" \\`,
      `  -t ${scene.durationSec} \\`,
      `  -vf "scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#090E18,fps=${exportSettings.fps},setsar=1${transitionFilter}" \\`,
      `  -c:v libx264 -preset medium -crf ${quality.crf} -pix_fmt yuv420p \\`,
      `  -c:a aac -b:a 192k -ar 48000 -ac 2 \\`,
      `  -shortest "${outNorm}"`,
      `echo "file 'scene_${num}_norm.mp4'" >> ./tmp_norm/concat_list.txt`,
      ``
    );
  });

  const finalOut = `./out/${safeSlug}_${exportSettings.resolution}_${exportSettings.fps}fps.mp4`;
  lines.push(`# 2. Concatena todas as cenas normalizadas`);
  lines.push(
    `ffmpeg -y -f concat -safe 0 -i ./tmp_norm/concat_list.txt -c copy ./tmp_norm/master_concat.mp4`,
    ``
  );

  const hasMusic = exportSettings.soundtrack.enabled;
  const volFactor = (exportSettings.soundtrack.volume / 100).toFixed(2);
  const srtFile = exportSettings.customSrtFileName || `./out/${safeSlug}.srt`;
  const burnSubs =
    exportSettings.includeSubtitles && exportSettings.subtitleMode === 'burn_in';

  lines.push(`# 3. Mixagem final + MP4 H.264/AAC com +faststart`);

  if (hasMusic) {
    const vfArg = burnSubs ? ` -vf "subtitles='${srtFile}':force_style='FontName=Arial,FontSize=20,PrimaryColour=&H00F5F7FA&'"` : '';
    const audioGraph = exportSettings.soundtrack.duckingUnderVoice
      ? `[1:a]volume=${volFactor}[bg];[0:a]aresample=48000,asplit=2[voice_sc][voice_mix];[bg][voice_sc]sidechaincompress=threshold=0.05:ratio=6:attack=150:release=450[bg_duck];[voice_mix][bg_duck]amix=inputs=2:duration=first:dropout_transition=2[aout]`
      : `[1:a]volume=${volFactor}[bg];[0:a]aresample=48000[voice];[voice][bg]amix=inputs=2:duration=first:dropout_transition=2[aout]`;
    lines.push(
      `ffmpeg -y -i ./tmp_norm/master_concat.mp4 -stream_loop -1 -i "./audio/${exportSettings.soundtrack.fileName || 'trilha_fundo.wav'}" \\`,
      `  -filter_complex "${audioGraph}" \\`,
      `  -map 0:v -map "[aout]"${vfArg} \\`,
      `  -c:v libx264 -preset slow -b:v ${exportSettings.bitrateMbps}M -maxrate ${Math.round(exportSettings.bitrateMbps * 1.35)}M -bufsize ${exportSettings.bitrateMbps * 2}M -pix_fmt yuv420p \\`,
      `  -c:a aac -b:a 192k -ar 48000 \\`,
      `  ${exportSettings.fastStart ? '-movflags +faststart ' : ''}-shortest "${finalOut}"`
    );
  } else {
    const vfArg = burnSubs
      ? `-vf "subtitles='${srtFile}':force_style='FontName=Arial,FontSize=20,PrimaryColour=&H00F5F7FA&'" `
      : '';
    lines.push(
      `ffmpeg -y -i ./tmp_norm/master_concat.mp4 \\`,
      `  ${vfArg}-c:v libx264 -preset slow -b:v ${exportSettings.bitrateMbps}M -pix_fmt yuv420p \\`,
      `  -c:a aac -b:a 192k -ar 48000 \\`,
      `  ${exportSettings.fastStart ? '-movflags +faststart ' : ''}"${finalOut}"`
    );
  }

  return lines.join('\n');
}

export function buildExportManifest(project: VideoProject) {
  const ordered = [...project.scenes].sort((a, b) => a.order - b.order);
  const totalDurationSec = ordered.reduce((acc, s) => acc + s.durationSec, 0);
  return {
    schema: 'kinetik-studio-export/v1',
    exportedAt: new Date().toISOString(),
    project: {
      id: project.id,
      title: project.title,
      format: project.format,
      totalScenes: ordered.length,
      totalDurationSec,
    },
    output: {
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      resolution: project.exportSettings.resolution,
      fps: project.exportSettings.fps,
      quality: project.exportSettings.quality,
      bitrateMbps: project.exportSettings.bitrateMbps,
      fastStart: project.exportSettings.fastStart,
      includeSubtitles: project.exportSettings.includeSubtitles,
      subtitleMode: project.exportSettings.subtitleMode,
      soundtrack: {
        enabled: project.exportSettings.soundtrack.enabled,
        fileName: project.exportSettings.soundtrack.fileName,
        volume: project.exportSettings.soundtrack.volume,
        duckingUnderVoice: project.exportSettings.soundtrack.duckingUnderVoice,
      },
    },
    scenes: ordered.map((s) => ({
      order: s.order + 1,
      id: s.id,
      shotCode: s.shotCode,
      timeRange: s.timeRange,
      title: s.title,
      durationSec: s.durationSec,
      framing: s.framing,
      transition: s.transition,
      characterIds: s.characterIds,
      cameraAction: s.cameraAction,
      audioSfxMusic: s.audioSfxMusic,
      hasDialogue: s.hasDialogue,
      promptDirection: s.promptDirection,
      dialogueText: s.hasDialogue ? (s.dialogueText || s.dialogue) : '',
      visualPrompt: s.visualPrompt,
      status: s.assets.overallStatus,
    })),
  };
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
