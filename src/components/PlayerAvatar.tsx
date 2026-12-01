import React, { useState } from 'react';

interface PlayerAvatarProps {
  name: string;
  src?: string;
  size: number;
  className: string;
  fallbackText?: string;
  crossOrigin?: HTMLImageElement['crossOrigin'];
}

export const PlayerAvatar: React.FC<PlayerAvatarProps> = ({ name, src, size, className, fallbackText, crossOrigin }) => {
  const imageSrc = src?.trim() || '';
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`}
      aria-hidden="true"
    >
      <span className="select-none leading-none">{fallbackText ?? (name.trim().slice(0, 2) || '?')}</span>
      {imageSrc && failedSrc !== imageSrc && (
        <img
          src={imageSrc}
          crossOrigin={crossOrigin}
          alt=""
          width={size}
          height={size}
          className="absolute inset-0 block h-full w-full object-cover"
          referrerPolicy="no-referrer"
          loading="eager"
          decoding="async"
          onError={() => setFailedSrc(imageSrc)}
        />
      )}
    </span>
  );
};
