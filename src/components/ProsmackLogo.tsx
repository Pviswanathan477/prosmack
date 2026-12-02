import React, { useState } from 'react';

export const PROSMACK_LOGO_PATH = '/assets/aistudio/file_00000000271c821181070676ac6d9483_f0ae782a.png';

interface ProsmackLogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const ProsmackLogo: React.FC<ProsmackLogoProps> = ({ className = '', size = 'md' }) => {
  const [failed, setFailed] = useState(false);

  const heightClass =
    size === 'sm' ? 'h-7' : size === 'lg' ? 'h-11 sm:h-12' : 'h-8 sm:h-9';

  if (failed) {
    return (
      <span className={`inline-flex flex-col leading-none select-none ${className}`}>
        <span className="font-display text-2xl font-extrabold tracking-tight text-[#E10613]">
          prosmack
        </span>
        <span className="text-[9px] font-semibold tracking-wide text-neutral-900 text-right">
          Branding Redefined
        </span>
      </span>
    );
  }

  return (
    <img
      src={PROSMACK_LOGO_PATH}
      alt="Prosmack — Branding Redefined"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${heightClass} w-auto object-contain select-none mix-blend-multiply [filter:contrast(1.42)_brightness(1.12)_saturate(1.08)] ${className}`}
    />
  );
};
