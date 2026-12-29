import { useState } from 'react';
import { Monitor, Smartphone, Square, X } from 'lucide-react';
import type { VideoFormat } from '../../types/studio';
import { FORMAT_META } from '../../types/studio';

interface CreateProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (payload: { title: string; synopsis: string; format: VideoFormat }) => void;
}

const FORMAT_OPTIONS: { value: VideoFormat; icon: typeof Monitor; desc: string }[] = [
  { value: '16:9', icon: Monitor, desc: 'YouTube, documentários e aulas' },
  { value: '9:16', icon: Smartphone, desc: 'Reels, Shorts e TikTok' },
  { value: '1:1', icon: Square, desc: 'Feed e apresentações quadradas' },
];

export function CreateProjectModal({ open, onClose, onCreate }: CreateProjectModalProps) {
  const [title, setTitle] = useState('');
  const [synopsis, setSynopsis] = useState('');
  const [format, setFormat] = useState<VideoFormat>('16:9');

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onCreate({ title, synopsis, format });
    setTitle('');
    setSynopsis('');
    setFormat('16:9');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-project-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-[#22334F] bg-[#0F1726] shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#1D2B42]">
          <h2 id="create-project-title" className="font-display text-base font-semibold text-slate-100">
            Criar novo projeto de vídeo
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="p-1.5 text-slate-400 hover:text-white rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div>
            <label htmlFor="proj-title" className="block text-xs font-medium text-slate-300 mb-1.5">
              Título do projeto
            </label>
            <input
              id="proj-title"
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: História da Música Eletrônica Brasileira"
              className="w-full rounded-lg border border-[#233552] bg-[#090E18] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>

          <div>
            <label htmlFor="proj-synopsis" className="block text-xs font-medium text-slate-300 mb-1.5">
              Sinopse ou objetivo
            </label>
            <textarea
              id="proj-synopsis"
              rows={3}
              value={synopsis}
              onChange={(e) => setSynopsis(e.target.value)}
              placeholder="Descreva o tom narrativo e o público. A duração será calculada automaticamente pelas cenas."
              className="w-full rounded-lg border border-[#233552] bg-[#090E18] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-300 mb-2">Formato de saída</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {FORMAT_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = format === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setFormat(opt.value)}
                    className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                      active
                        ? 'border-amber-500 bg-amber-500/10 text-slate-100'
                        : 'border-[#22334F] bg-[#0B121F] text-slate-300 hover:border-blue-500/60'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 mb-2 ${active ? 'text-amber-400' : 'text-slate-400'}`}
                      strokeWidth={1.8}
                    />
                    <span className="text-xs font-semibold">
                      {FORMAT_META[opt.value].label} ({opt.value})
                    </span>
                    <span className="mt-0.5 text-[11px] font-mono text-slate-400 tabular-nums">
                      {FORMAT_META[opt.value].dimensions}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#233552] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-[#16233A] hover:text-white transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#090E18] hover:bg-amber-400 transition-colors"
            >
              Criar projeto
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
