import { AlertCircle, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import type { RenderStatus } from '../../types/studio';
import { STATUS_LABELS } from '../../types/studio';

interface StatusLabelProps {
  status: RenderStatus;
  compact?: boolean;
}

const STATUS_STYLES: Record<RenderStatus, string> = {
  pendente: 'text-slate-400',
  gerando: 'text-amber-400',
  pronto: 'text-blue-400',
  erro: 'text-rose-400',
};

export function StatusLabel({ status, compact = false }: StatusLabelProps) {
  const colorClass = STATUS_STYLES[status];

  const icon =
    status === 'pronto' ? (
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
    ) : status === 'gerando' ? (
      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={2} />
    ) : status === 'erro' ? (
      <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
    ) : (
      <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
    );

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${compact ? 'text-[11px]' : 'text-xs'} ${colorClass}`}
    >
      {icon}
      <span>{STATUS_LABELS[status]}</span>
    </span>
  );
}
