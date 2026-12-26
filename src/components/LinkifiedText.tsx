import React from 'react';
import { MessageCircle } from 'lucide-react';
import { parseLinkSegments } from '../utils/linkUtils';

interface LinkifiedTextProps {
  text: string;
  variant?: 'default' | 'onPrimary' | 'onDark';
}

export function LinkifiedText({ text, variant = 'default' }: LinkifiedTextProps) {
  if (!text) return null;
  const segments = parseLinkSegments(text);
  if (segments.length === 0) return <>{text}</>;

  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.type !== 'link' || !seg.href) {
          return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
        }

        const isWa = Boolean(seg.isWhatsapp);
        let className =
          'underline underline-offset-2 break-all transition-colors font-medium';
        if (variant === 'onPrimary') {
          className += isWa
            ? ' text-emerald-100 hover:text-white font-semibold'
            : ' text-white hover:text-blue-100';
        } else if (variant === 'onDark') {
          className += isWa
            ? ' text-[#4ADE80] hover:text-[#86EFAC] font-semibold'
            : ' text-[#60A5FA] hover:text-[#93C5FD]';
        } else {
          className += isWa
            ? ' text-[#15803D] hover:text-[#166534] font-semibold'
            : ' text-[#1877F2] hover:text-[#1455B8]';
        }

        return (
          <a
            key={idx}
            href={seg.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={(e) => e.stopPropagation()}
            className={className}
            title={isWa ? 'Open WhatsApp link' : seg.href}
          >
            {isWa && (
              <MessageCircle
                className="w-3.5 h-3.5 inline-block mr-1 -mt-0.5 shrink-0"
                aria-hidden="true"
              />
            )}
            {seg.value}
          </a>
        );
      })}
    </>
  );
}
