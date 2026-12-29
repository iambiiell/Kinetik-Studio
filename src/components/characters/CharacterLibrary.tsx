import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  Mic,
  Pencil,
  Plus,
  Scissors,
  Trash2,
  Upload,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react';
import { getOrCreateDemoAudioUrl, trimAudioToWav } from '../../services/audio/sampleAudio';
import {
  generateCharacterFromText,
  hasStructuredCharacterLabels,
  parseCharacterTextLocally,
} from '../../services/characters/characterGenerator';
import type { Character, ReferenceAngle } from '../../types/studio';
import { ANGLE_LABELS } from '../../types/studio';
import { SafeImage } from '../common/SafeImage';

interface CharacterLibraryProps {
  characters: Character[];
  onCreateCharacter: (
    payload?: Partial<Omit<Character, 'id' | 'createdAt' | 'updatedAt'>>
  ) => Character;
  onUpdateCharacter: (
    characterId: string,
    patch: Partial<Omit<Character, 'id' | 'createdAt'>>
  ) => void;
  onDeleteCharacter: (characterId: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  isRestoringDemo?: boolean;
  pendingSyncIds?: string[];
  onResendCharacter?: (characterId: string) => void;
}

const ANGLES: ReferenceAngle[] = ['frontal', 'perfil', 'tres_quartos'];

const PROMPT_SUGGESTIONS = [
  'Detetive brasileiro de 52 anos, sobretudo bege, olhar cansado, voz grave e rouca em clima noir.',
  'Apresentadora jovem de tecnologia, estilo minimalista, óculos finos, voz clara e acolhedora.',
  'Chef de cozinha nordestino, avental de linho azul-marinho, sorriso sereno, sotaque suave.',
];

export function CharacterLibrary({
  characters,
  onCreateCharacter,
  onUpdateCharacter,
  onDeleteCharacter,
  onNotify,
  isRestoringDemo = false,
  pendingSyncIds = [],
  onResendCharacter,
}: CharacterLibraryProps) {
  const [selectedId, setSelectedId] = useState<string | null>(characters[0]?.id ?? null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Estado do ajuste por texto para o personagem selecionado
  const adjustTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [adjustPrompt, setAdjustPrompt] = useState('');
  const [isAdjusting, setIsAdjusting] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  // Estado do modal de criação rápida por texto
  const [createPromptOpen, setCreatePromptOpen] = useState(false);
  const [createPrompt, setCreatePrompt] = useState('');
  const [isCreatingFromText, setIsCreatingFromText] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Estado da edição e remoção do áudio de referência
  const [editingAudio, setEditingAudio] = useState(false);
  const [confirmRemoveAudio, setConfirmRemoveAudio] = useState(false);
  const [draftAudioName, setDraftAudioName] = useState('');
  const [draftTrimStart, setDraftTrimStart] = useState(0);
  const [draftTrimEnd, setDraftTrimEnd] = useState(4.2);
  const [draftGain, setDraftGain] = useState(100);
  const [isProcessingAudio, setIsProcessingAudio] = useState(false);

  useEffect(() => {
    if (!selectedId && characters.length > 0) {
      setSelectedId(characters[0].id);
    } else if (selectedId && !characters.some((c) => c.id === selectedId)) {
      setSelectedId(characters[0]?.id ?? null);
    }
  }, [characters, selectedId]);

  const selected = useMemo(
    () => characters.find((c) => c.id === selectedId) ?? null,
    [characters, selectedId]
  );

  // Sincroniza rascunho de edição ao trocar de personagem
  useEffect(() => {
    setEditingAudio(false);
    setConfirmRemoveAudio(false);
    if (selected?.voice.fileName) {
      setDraftAudioName(selected.voice.fileName);
      setDraftTrimStart(selected.voice.trimStartSec ?? 0);
      setDraftTrimEnd(selected.voice.trimEndSec ?? selected.voice.durationSec ?? 4.2);
      setDraftGain(selected.voice.gainPercent ?? 100);
    }
  }, [selected?.id, selected?.voice.fileName, selected?.voice.durationSec]);

  // URL reproduzível de áudio para personagens de exemplo (ou upload real do usuário)
  const playableAudioUrl = useMemo(() => {
    if (!selected) return '';
    if (selected.voice.audioUrl) return selected.voice.audioUrl;
    if (selected.voice.fileName) {
      const freq = selected.id === 'char-rafael' ? 196 : 262;
      return getOrCreateDemoAudioUrl(`voice-ref-${selected.id}`, freq, 4.2);
    }
    return '';
  }, [selected]);

  const handleImageUpload = (angle: ReferenceAngle, file: File | undefined) => {
    if (!selected || !file) return;
    if (!file.type.startsWith('image/')) {
      onNotify('Envie um arquivo de imagem válido (JPG, PNG ou WebP).', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      const filtered = selected.images.filter((img) => img.angle !== angle);
      onUpdateCharacter(selected.id, {
        images: [
          ...filtered,
          {
            id:
              typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
                    const r = (Math.random() * 16) | 0;
                    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
                  }),
            angle,
            url: dataUrl,
            fileName: file.name,
          },
        ],
      });
      onNotify(`Imagem (${ANGLE_LABELS[angle]}) salva para ${selected.name}.`, 'success');
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveImage = (angle: ReferenceAngle) => {
    if (!selected) return;
    onUpdateCharacter(selected.id, {
      images: selected.images.filter((img) => img.angle !== angle),
    });
  };

  const handleAudioUpload = (file: File | undefined) => {
    if (!selected || !file) return;
    const okExt = /\.(wav|mp3|m4a|ogg)$/i.test(file.name);
    if (!file.type.startsWith('audio/') && !okExt) {
      onNotify('Envie um arquivo de áudio .wav ou .mp3.', 'error');
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    onUpdateCharacter(selected.id, {
      voice: {
        ...selected.voice,
        fileName: file.name,
        audioUrl: objectUrl,
        durationSec: undefined,
        trimStartSec: 0,
        trimEndSec: undefined,
        gainPercent: 100,
      },
    });
    setConfirmRemoveAudio(false);
    setEditingAudio(false);
    onNotify(`Amostra vocal "${file.name}" carregada para clonagem.`, 'success');
  };

  const handleOpenAudioEditor = () => {
    if (!selected) return;
    const dur = selected.voice.durationSec ?? 4.2;
    setDraftAudioName(selected.voice.fileName || 'referencia_voz.wav');
    setDraftTrimStart(selected.voice.trimStartSec ?? 0);
    setDraftTrimEnd(selected.voice.trimEndSec ?? dur);
    setDraftGain(selected.voice.gainPercent ?? 100);
    setConfirmRemoveAudio(false);
    setEditingAudio((prev) => !prev);
  };

  const handleSaveAudioEdit = async () => {
    if (!selected || !playableAudioUrl) return;
    const totalDur = selected.voice.durationSec ?? draftTrimEnd;
    const cleanName = draftAudioName.trim() || selected.voice.fileName || 'referencia_voz.wav';
    const needsAudioProcess =
      draftTrimStart > 0.05 ||
      draftTrimEnd < totalDur - 0.05 ||
      Math.abs(draftGain - 100) >= 1;

    setIsProcessingAudio(true);
    try {
      if (needsAudioProcess) {
        const result = await trimAudioToWav(
          playableAudioUrl,
          draftTrimStart,
          draftTrimEnd,
          draftGain
        );
        const wavName = cleanName.replace(/\.[^.]+$/, '') + '.wav';
        onUpdateCharacter(selected.id, {
          voice: {
            ...selected.voice,
            fileName: wavName,
            audioUrl: result.url,
            durationSec: result.durationSec,
            trimStartSec: 0,
            trimEndSec: result.durationSec,
            gainPercent: 100,
          },
        });
        onNotify(`Áudio editado (${result.durationSec.toFixed(1)}s) e salvo no personagem.`, 'success');
      } else {
        onUpdateCharacter(selected.id, {
          voice: {
            ...selected.voice,
            fileName: cleanName,
          },
        });
        onNotify('Nome do áudio atualizado.', 'success');
      }
      setEditingAudio(false);
    } catch {
      onNotify('Não foi possível processar o corte deste arquivo de áudio.', 'error');
    } finally {
      setIsProcessingAudio(false);
    }
  };

  const handleRemoveAudio = () => {
    if (!selected) return;
    onUpdateCharacter(selected.id, {
      voice: {
        ...selected.voice,
        fileName: undefined,
        audioUrl: undefined,
        durationSec: undefined,
        trimStartSec: undefined,
        trimEndSec: undefined,
        gainPercent: undefined,
      },
    });
    setEditingAudio(false);
    setConfirmRemoveAudio(false);
    onNotify('Áudio de referência removido do personagem.', 'info');
  };

  const handleAdd = () => {
    const created = onCreateCharacter();
    setSelectedId(created.id);
    setConfirmDelete(false);
    setAdjustError(null);
  };

  const applyParsedFieldsToSelected = (rawText: string) => {
    if (!selected) return false;
    const text = rawText.trim();
    if (!text) return false;
    const generated = parseCharacterTextLocally(text, 'adjust', {
      name: selected.name,
      role: selected.role,
      physicalDescription: selected.physicalDescription,
      stylePrompt: selected.stylePrompt,
      negativePrompt: selected.negativePrompt,
      voiceId: selected.voice.voiceId,
      voiceNotes: selected.voice.notes || '',
    });
    onUpdateCharacter(selected.id, {
      name: generated.name,
      role: generated.role,
      physicalDescription: generated.physicalDescription,
      stylePrompt: generated.stylePrompt,
      negativePrompt: generated.negativePrompt,
      voice: {
        ...selected.voice,
        voiceId: generated.voiceId,
        notes: generated.voiceNotes,
      },
    });
    setAdjustError(null);
    onNotify(`Campos de "${generated.name}" preenchidos automaticamente.`, 'success');
    return true;
  };

  const handleAdjustFromText = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selected) return;
    const rawValue = adjustTextareaRef.current?.value ?? adjustPrompt;
    const prompt = rawValue.trim();
    if (!prompt) {
      setAdjustError('Descreva o personagem ou o ajuste desejado.');
      return;
    }

    setIsAdjusting(true);
    setAdjustError(null);
    try {
      const generated = await generateCharacterFromText({
        prompt,
        text: prompt,
        mode: 'adjust',
        currentCharacter: {
          name: selected.name,
          role: selected.role,
          physicalDescription: selected.physicalDescription,
          stylePrompt: selected.stylePrompt,
          negativePrompt: selected.negativePrompt,
          voiceId: selected.voice.voiceId,
          voiceNotes: selected.voice.notes || '',
        },
      });

      onUpdateCharacter(selected.id, {
        name: generated.name,
        role: generated.role,
        physicalDescription: generated.physicalDescription,
        stylePrompt: generated.stylePrompt,
        negativePrompt: generated.negativePrompt,
        voice: {
          ...selected.voice,
          voiceId: generated.voiceId,
          notes: generated.voiceNotes,
        },
      });
      setAdjustPrompt('');
      onNotify(
        generated.usedLocalFallback
          ? `Campos de "${generated.name}" preenchidos automaticamente.`
          : `Campos de "${generated.name}" atualizados a partir do texto.`,
        'success'
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao ajustar personagem a partir do texto.';
      setAdjustError(message);
    } finally {
      setIsAdjusting(false);
    }
  };

  const handleCreateFromText = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = createPrompt.trim();
    if (!prompt) {
      setCreateError('Descreva como você imagina o personagem.');
      return;
    }

    setIsCreatingFromText(true);
    setCreateError(null);
    try {
      const generated = await generateCharacterFromText({
        prompt,
        text: prompt,
        mode: 'create',
      });
      const created = onCreateCharacter({
        name: generated.name,
        role: generated.role,
        physicalDescription: generated.physicalDescription,
        stylePrompt: generated.stylePrompt,
        negativePrompt: generated.negativePrompt,
        voice: {
          voiceId: generated.voiceId,
          notes: generated.voiceNotes,
        },
      });
      setSelectedId(created.id);
      setCreatePrompt('');
      setCreatePromptOpen(false);
      setConfirmDelete(false);
      onNotify(
        generated.usedLocalFallback
          ? `Personagem "${created.name}" criado pelo parser local (API indisponível).`
          : `Personagem "${created.name}" criado e preenchido automaticamente.`,
        'success'
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao criar personagem a partir do texto.';
      setCreateError(message);
    } finally {
      setIsCreatingFromText(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#1A273D] pb-5">
        <div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-100">
            Biblioteca de personagens
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Centralize referências visuais (frontal, perfil e 3/4) e amostras de voz ou descreva o
            personagem em texto para preencher os campos automaticamente.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setCreatePromptOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#090E18] hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>Criar por texto</span>
          </button>

          <button
            type="button"
            onClick={handleAdd}
            className="inline-flex items-center gap-2 rounded-lg border border-[#243757] bg-[#121D31] px-4 py-2 text-xs font-semibold text-slate-100 hover:border-blue-500 hover:bg-[#172640] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>Novo manual</span>
          </button>
        </div>
      </div>

      {characters.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-[#1F2E47] bg-[#0F1726] py-16 text-center px-6">
          <UserPlus className="h-8 w-8 text-blue-400 mb-3" strokeWidth={1.6} />
          <h3 className="font-display text-base font-semibold text-slate-100">
            Nenhum personagem cadastrado
          </h3>
          <p className="mt-1 text-sm text-slate-400 max-w-sm">
            Adicione um personagem com fotos de base e amostra de voz para reutilizá-lo em todas as
            cenas.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setCreatePromptOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#090E18] hover:bg-amber-400 transition-colors"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>Criar por texto</span>
            </button>
            <button
              type="button"
              onClick={handleAdd}
              className="rounded-lg border border-[#243757] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[#16233A] transition-colors"
            >
              Cadastrar manualmente
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Lista lateral de personagens */}
          <div className="lg:col-span-4 space-y-2">
            {characters.map((char) => {
              const isSelected = char.id === selected?.id;
              const front = char.images.find((i) => i.angle === 'frontal') ?? char.images[0];
              return (
                <button
                  key={char.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(char.id);
                    setConfirmDelete(false);
                  }}
                  className={`flex w-full items-center gap-3.5 rounded-xl border p-3 text-left transition-colors ${
                    isSelected
                      ? 'border-amber-500/70 bg-[#141F33]'
                      : 'border-[#1F2E47] bg-[#0F1726] hover:border-blue-500/50'
                  }`}
                >
                  <SafeImage
                    src={front?.url}
                    alt={char.name}
                    fallbackLabel={char.name.slice(0, 2).toUpperCase()}
                    className="h-14 w-14 rounded-lg object-cover object-top shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-sm font-semibold text-slate-100 truncate">
                      {char.name}
                    </div>
                    <div className="text-xs text-slate-400 truncate mt-0.5">
                      {char.role || 'Personagem'}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                      <span>{char.images.length}/3 ângulos</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate font-mono">
                        {char.voice.voiceId || 'sem voice_id'}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Ficha completa do personagem selecionado */}
          {selected && (
            <div className="lg:col-span-8 rounded-xl border border-[#1F2E47] bg-[#0F1726] p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-[#1A273D] pb-5">
                <div className="min-w-0">
                  <h3 className="font-display text-xl font-semibold text-slate-100">
                    {selected.name}
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{selected.role || 'Defina o papel narrativo deste personagem'}</span>
                    {pendingSyncIds.includes(selected.id) && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-400">
                        <span aria-hidden="true">·</span>
                        <span>Pendente de sync</span>
                        {onResendCharacter && (
                          <button
                            type="button"
                            onClick={() => onResendCharacter(selected.id)}
                            className="underline underline-offset-2 hover:text-amber-300 transition-colors"
                          >
                            Reenviar
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                </div>

                {confirmDelete ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isRestoringDemo}
                      onClick={() => {
                        onDeleteCharacter(selected.id);
                        setConfirmDelete(false);
                      }}
                      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-45 transition-colors"
                    >
                      {isRestoringDemo ? 'Sincronizando...' : 'Confirmar exclusão'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:text-white"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isRestoringDemo}
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#233552] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-rose-400 hover:border-rose-500/40 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                  >
                    {isRestoringDemo ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    <span>{isRestoringDemo ? 'Sincronizando...' : 'Excluir'}</span>
                  </button>
                )}
              </div>

              {/* Assistente de preenchimento e ajuste por texto */}
              <form
                onSubmit={handleAdjustFromText}
                className="rounded-lg border border-[#233552] bg-[#0B121F] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                    <Wand2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <span>Descrever ou ajustar por texto</span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Preenche todos os campos automaticamente
                  </span>
                </div>

                <textarea
                  ref={adjustTextareaRef}
                  rows={3}
                  value={adjustPrompt}
                  onChange={(e) => {
                    setAdjustPrompt(e.target.value);
                    if (adjustError) setAdjustError(null);
                  }}
                  onPaste={(e) => {
                    const pasted = e.clipboardData?.getData('text') || '';
                    if (pasted && hasStructuredCharacterLabels(pasted)) {
                      window.setTimeout(() => {
                        applyParsedFieldsToSelected(pasted);
                      }, 0);
                    }
                  }}
                  placeholder="Cole um bloco (com rótulos como Nome:, Função: ou sem rótulo iniciando pelo nome) para preencher na hora..."
                  className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none"
                />

                {adjustError && (
                  <p className="text-xs text-rose-400" role="alert">
                    {adjustError}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    <button
                      type="button"
                      onClick={() =>
                        setAdjustPrompt(
                          'Adicione óculos minimalistas, iluminação mais dramática em azul e âmbar e voz mais pausada.'
                        )
                      }
                      className="hover:text-amber-400 transition-colors underline underline-offset-2"
                    >
                      Refinar estilo
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAdjustPrompt(
                          'Rejuvenesça 10 anos, troque o figurino para camisa social clara e deixe a voz mais leve e dinâmica.'
                        )
                      }
                      className="hover:text-amber-400 transition-colors underline underline-offset-2"
                    >
                      Rejuvenescer
                    </button>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isAdjusting}
                      onClick={() => {
                        const rawValue = adjustTextareaRef.current?.value ?? adjustPrompt;
                        if (!rawValue.trim()) {
                          setAdjustError('Cole ou digite o texto do personagem antes de separar os campos.');
                          return;
                        }
                        if (applyParsedFieldsToSelected(rawValue)) {
                          setAdjustPrompt('');
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#2A3F63] bg-[#121D31] px-3 py-2 text-xs font-medium text-slate-200 hover:border-amber-500/70 hover:text-white disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>Separar campos</span>
                    </button>

                    <button
                      type="submit"
                      disabled={isAdjusting || !adjustPrompt.trim()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                    >
                      {isAdjusting ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Ajustando...</span>
                        </>
                      ) : (
                        <>
                          <Wand2 className="h-3.5 w-3.5" />
                          <span>Aplicar ajustes</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>

              {/* Identidade & Prompts fixos */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="char-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Nome do personagem
                  </label>
                  <input
                    id="char-name"
                    type="text"
                    value={selected.name}
                    onChange={(e) => onUpdateCharacter(selected.id, { name: e.target.value })}
                    className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-sm text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label htmlFor="char-role" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Função / papel na narrativa
                  </label>
                  <input
                    id="char-role"
                    type="text"
                    value={selected.role}
                    onChange={(e) => onUpdateCharacter(selected.id, { role: e.target.value })}
                    className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-sm text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <label htmlFor="char-physical" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Descrição física fixa
                  </label>
                  <textarea
                    id="char-physical"
                    rows={3}
                    value={selected.physicalDescription}
                    onChange={(e) =>
                      onUpdateCharacter(selected.id, { physicalDescription: e.target.value })
                    }
                    placeholder="Idade aparente, traços faciais, cor e corte de cabelo, porte físico..."
                    className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none"
                  />
                </div>

                <div>
                  <label htmlFor="char-style" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Prompt de estilo e vestimenta
                  </label>
                  <textarea
                    id="char-style"
                    rows={2}
                    value={selected.stylePrompt}
                    onChange={(e) => onUpdateCharacter(selected.id, { stylePrompt: e.target.value })}
                    placeholder="Roupas características, paleta, lente e atmosfera visual..."
                    className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none"
                  />
                </div>

                <div>
                  <label htmlFor="char-negative" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Negative prompt padrão
                  </label>
                  <input
                    id="char-negative"
                    type="text"
                    value={selected.negativePrompt}
                    onChange={(e) =>
                      onUpdateCharacter(selected.id, { negativePrompt: e.target.value })
                    }
                    placeholder="sem texto na tela, sem marca d'água, sem legendas embutidas"
                    className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
              </div>

              {/* Upload de imagens de base por ângulo */}
              <div className="pt-2 border-t border-[#1A273D]">
                <h4 className="text-sm font-semibold text-slate-100 mb-1">
                  Imagens de base (consistência visual)
                </h4>
                <p className="text-xs text-slate-400 mb-4">
                  Envie referências frontal, perfil e 3/4. Elas são enviadas ao adapter de vídeo em
                  todas as cenas com este personagem.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {ANGLES.map((angle) => {
                    const existing = selected.images.find((i) => i.angle === angle);
                    const inputId = `upload-${selected.id}-${angle}`;
                    return (
                      <div key={angle} className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-300">{ANGLE_LABELS[angle]}</span>
                          {existing && (
                            <button
                              type="button"
                              onClick={() => handleRemoveImage(angle)}
                              aria-label={`Remover imagem ${ANGLE_LABELS[angle]}`}
                              className="text-slate-500 hover:text-rose-400 transition-colors"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        <label
                          htmlFor={inputId}
                          className="group relative flex aspect-square cursor-pointer flex-col items-center justify-center overflow-hidden rounded-lg border border-dashed border-[#2A3F63] bg-[#090E18] hover:border-amber-500/70 transition-colors"
                        >
                          {existing ? (
                            <>
                              <SafeImage
                                src={existing.url}
                                alt={`${selected.name} - ${ANGLE_LABELS[angle]}`}
                                fallbackLabel={ANGLE_LABELS[angle]}
                                className="h-full w-full object-cover object-top"
                              />
                              <div className="absolute inset-0 flex items-center justify-center bg-[#090E18]/65 opacity-0 group-hover:opacity-100 transition-opacity text-xs font-medium text-amber-300">
                                Trocar foto
                              </div>
                            </>
                          ) : (
                            <div className="flex flex-col items-center px-3 text-center">
                              <Upload className="h-5 w-5 text-slate-500 group-hover:text-amber-400 transition-colors mb-2" />
                              <span className="text-xs text-slate-400">Enviar {ANGLE_LABELS[angle]}</span>
                              <span className="text-[11px] text-slate-600 mt-0.5">JPG ou PNG</span>
                            </div>
                          )}
                          <input
                            id={inputId}
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={(e) => {
                              handleImageUpload(angle, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Clonagem de voz */}
              <div className="pt-4 border-t border-[#1A273D] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                      <Mic className="h-4 w-4 text-amber-400" strokeWidth={1.8} />
                      <span>Referência de voz para clonagem</span>
                    </h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Envie uma gravação limpa (.wav ou .mp3) e vincule o identificador do seu
                      provedor TTS.
                    </p>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#243757] bg-[#121D31] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-amber-500/70 hover:text-white transition-colors whitespace-nowrap shrink-0">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{playableAudioUrl ? 'Substituir áudio' : 'Enviar .wav / .mp3'}</span>
                    <input
                      type="file"
                      accept=".wav,.mp3,audio/*"
                      className="sr-only"
                      onChange={(e) => {
                        handleAudioUpload(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="char-voice-id"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      voice_id do provedor
                    </label>
                    <input
                      id="char-voice-id"
                      type="text"
                      value={selected.voice.voiceId}
                      onChange={(e) =>
                        onUpdateCharacter(selected.id, {
                          voice: { ...selected.voice, voiceId: e.target.value },
                        })
                      }
                      placeholder="ex.: v_helena_br_doc_01"
                      className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 font-mono text-xs text-amber-300 placeholder:text-slate-600 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="char-voice-notes"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Notas de direção vocal
                    </label>
                    <input
                      id="char-voice-notes"
                      type="text"
                      value={selected.voice.notes || ''}
                      onChange={(e) =>
                        onUpdateCharacter(selected.id, {
                          voice: { ...selected.voice, notes: e.target.value },
                        })
                      }
                      placeholder="Tom calmo, pausado, sotaque neutro..."
                      className="w-full rounded-lg border border-[#22334F] bg-[#090E18] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <div className="rounded-lg border border-[#1E2E47] bg-[#090E18] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate font-mono text-slate-200">
                        {selected.voice.fileName || 'Nenhuma amostra de áudio enviada'}
                      </span>
                      {selected.voice.durationSec !== undefined && (
                        <span className="text-slate-500 tabular-nums shrink-0">
                          · {selected.voice.durationSec.toFixed(1)}s
                        </span>
                      )}
                    </div>

                    {playableAudioUrl && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={handleOpenAudioEditor}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            editingAudio
                              ? 'bg-[#1D2D4A] text-amber-400'
                              : 'text-slate-300 hover:bg-[#16233A] hover:text-white'
                          }`}
                        >
                          <Pencil className="h-3 w-3" />
                          <span>Editar</span>
                        </button>

                        <a
                          href={playableAudioUrl}
                          download={selected.voice.fileName || 'referencia_voz.wav'}
                          title="Baixar áudio atual"
                          aria-label="Baixar áudio atual"
                          className="p-1.5 text-slate-400 hover:text-white hover:bg-[#16233A] rounded-md transition-colors"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>

                        {confirmRemoveAudio ? (
                          <div className="flex items-center gap-1 pl-1">
                            <button
                              type="button"
                              onClick={handleRemoveAudio}
                              className="rounded-md bg-rose-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-rose-500 transition-colors"
                            >
                              Remover
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveAudio(false)}
                              className="rounded-md px-1.5 py-1 text-[11px] text-slate-400 hover:text-white"
                            >
                              Não
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmRemoveAudio(true);
                              setEditingAudio(false);
                            }}
                            title="Remover áudio"
                            aria-label="Remover áudio"
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-400 hover:text-rose-400 hover:bg-[#16233A] transition-colors"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Remover</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {playableAudioUrl ? (
                    <>
                      <audio
                        controls
                        src={playableAudioUrl}
                        onLoadedMetadata={(e) => {
                          const dur = e.currentTarget.duration;
                          if (Number.isFinite(dur) && dur > 0 && !selected.voice.durationSec) {
                            const rounded = Number(dur.toFixed(1));
                            onUpdateCharacter(selected.id, {
                              voice: {
                                ...selected.voice,
                                durationSec: rounded,
                                trimEndSec: rounded,
                              },
                            });
                            setDraftTrimEnd(rounded);
                          }
                        }}
                        className="w-full h-9"
                        preload="metadata"
                      >
                        Seu navegador não suporta reprodução de áudio.
                      </audio>

                      {editingAudio && (
                        <div className="pt-3 border-t border-[#1B2A42] space-y-3.5">
                          <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                            <Scissors className="h-3.5 w-3.5 text-amber-400" />
                            <span>Editar nome, recorte e volume</span>
                          </div>

                          <div>
                            <label
                              htmlFor="edit-audio-name"
                              className="block text-[11px] font-medium text-slate-400 mb-1"
                            >
                              Nome do arquivo
                            </label>
                            <input
                              id="edit-audio-name"
                              type="text"
                              value={draftAudioName}
                              onChange={(e) => setDraftAudioName(e.target.value)}
                              className="w-full rounded-lg border border-[#22334F] bg-[#0F1726] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <div className="flex items-center justify-between text-[11px] mb-1">
                                <span className="text-slate-400">Início</span>
                                <span className="font-mono text-slate-200 tabular-nums">
                                  {draftTrimStart.toFixed(1)}s
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0}
                                max={Math.max(0.2, (selected.voice.durationSec ?? 4.2) - 0.2)}
                                step={0.1}
                                value={draftTrimStart}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  setDraftTrimStart(val);
                                  if (val >= draftTrimEnd - 0.2) {
                                    setDraftTrimEnd(
                                      Math.min(selected.voice.durationSec ?? 4.2, val + 0.2)
                                    );
                                  }
                                }}
                                className="w-full accent-amber-500"
                              />
                            </div>

                            <div>
                              <div className="flex items-center justify-between text-[11px] mb-1">
                                <span className="text-slate-400">Fim</span>
                                <span className="font-mono text-slate-200 tabular-nums">
                                  {draftTrimEnd.toFixed(1)}s
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0.2}
                                max={Math.max(0.4, selected.voice.durationSec ?? 4.2)}
                                step={0.1}
                                value={draftTrimEnd}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  setDraftTrimEnd(Math.max(draftTrimStart + 0.2, val));
                                }}
                                className="w-full accent-amber-500"
                              />
                            </div>

                            <div>
                              <div className="flex items-center justify-between text-[11px] mb-1">
                                <span className="text-slate-400">Volume</span>
                                <span className="font-mono text-slate-200 tabular-nums">
                                  {draftGain}%
                                </span>
                              </div>
                              <input
                                type="range"
                                min={25}
                                max={200}
                                step={5}
                                value={draftGain}
                                onChange={(e) => setDraftGain(Number(e.target.value))}
                                className="w-full accent-blue-500"
                              />
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] text-slate-500 tabular-nums">
                              Duração final:{' '}
                              {Math.max(0.2, draftTrimEnd - draftTrimStart).toFixed(1)}s
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingAudio(false)}
                                className="rounded-md px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-white"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                disabled={isProcessingAudio}
                                onClick={handleSaveAudioEdit}
                                className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-[11px] font-semibold text-[#090E18] hover:bg-amber-400 disabled:opacity-50 transition-colors"
                              >
                                {isProcessingAudio ? (
                                  <>
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                    <span>Aplicando...</span>
                                  </>
                                ) : (
                                  <>
                                    <Check className="h-3 w-3" />
                                    <span>Aplicar edição</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Nenhuma amostra ativa. Envie um arquivo .wav ou .mp3 para ouvir, editar e usar
                      na clonagem de voz.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal: Criar personagem por texto */}
      {createPromptOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-char-text-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-[#22334F] bg-[#0F1726] shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#1D2B42]">
              <h3
                id="create-char-text-title"
                className="font-display text-base font-semibold text-slate-100"
              >
                Criar personagem a partir de texto
              </h3>
              <button
                type="button"
                onClick={() => setCreatePromptOpen(false)}
                aria-label="Fechar janela"
                className="p-1.5 text-slate-400 hover:text-white rounded-md"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateFromText} className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="new-char-text-prompt"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Como você imagina o personagem?
                </label>
                <textarea
                  id="new-char-text-prompt"
                  rows={4}
                  autoFocus
                  value={createPrompt}
                  onChange={(e) => {
                    setCreatePrompt(e.target.value);
                    if (createError) setCreateError(null);
                  }}
                  placeholder="Descreva idade, aparência, vestimenta, atmosfera cinematográfica e como a voz deve soar..."
                  className="w-full rounded-lg border border-[#233552] bg-[#090E18] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500">Sugestões rápidas</div>
                <div className="flex flex-col gap-1.5">
                  {PROMPT_SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => {
                        setCreatePrompt(suggestion);
                        setCreateError(null);
                      }}
                      className="rounded-lg border border-[#1E2E47] bg-[#0B121F] px-3 py-2 text-left text-xs text-slate-300 hover:border-blue-500/60 hover:text-white transition-colors"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>

              {createError && (
                <p className="text-xs text-rose-400" role="alert">
                  {createError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setCreatePromptOpen(false)}
                  className="rounded-lg border border-[#233552] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-[#16233A] hover:text-white transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreatingFromText || !createPrompt.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#090E18] hover:bg-amber-400 disabled:opacity-50 transition-colors"
                >
                  {isCreatingFromText ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Gerando personagem...</span>
                    </>
                  ) : (
                    <>
                      <Wand2 className="h-3.5 w-3.5" />
                      <span>Gerar e preencher</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
