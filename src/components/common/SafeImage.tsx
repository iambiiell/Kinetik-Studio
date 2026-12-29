import { useEffect, useState } from 'react';
import { Film } from 'lucide-react';

interface SafeImageProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

export function SafeImage({ src, alt, className = '', fallbackLabel }: SafeImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0F1B30] via-[#13223D] to-[#1A1A22] text-slate-400 select-none ${className}`}
        role="img"
        aria-label={alt}
      >
        <Film className="h-6 w-6 text-amber-400/70 mb-1.5" strokeWidth={1.6} />
        {fallbackLabel && (
          <span className="text-[11px] font-medium text-slate-300/80 px-2 text-center truncate max-w-full">
            {fallbackLabel}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
