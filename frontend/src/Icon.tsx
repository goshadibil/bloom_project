import type { SVGProps } from 'react';

const paths = {
  vase: <><path d="M12 7c-4-.3-4.1-3.8-1.3-3.6.5-2 2.1-2 2.6 0 2.8-.2 2.7 3.3-1.3 3.6v3.5" /><path d="M8.5 10.5h7m-6.5 0c0 3-1.1 3.3-2.3 5.5C5 19.3 7 22 12 22s7-2.7 5.3-6c-1.2-2.2-2.3-2.5-2.3-5.5" /></>,
  user: <><circle cx="12" cy="7.5" r="3.5" /><path d="M4.5 21v-1a7.5 7.5 0 0 1 15 0v1" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.3" /><path d="m15.4 15.4 4.6 4.6" /></>,
  palette: <><path d="M21 11.6a2.8 2.8 0 0 1-2.8 2.8h-2.1a1.8 1.8 0 0 0-1.4 3l.2.2a1.9 1.9 0 0 1-1.5 3.1 8.9 8.9 0 1 1 7.6-9.1Z" /><path d="M7.5 11h.1m2.8-3.4h.1m4.2-.1h.1m2.7 3.4h.1" strokeWidth="2.6" /></>,
  chevron: <path d="m6 9 6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  envelope: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 6.7 5.6a2 2 0 0 0 2.6 0L20 7" /></>,
  sparkles: <><path d="M9.5 3 11 8l5 1.5-5 1.5-1.5 5L8 11 3 9.5 8 8l1.5-5ZM17.5 12l1.1 3.4L22 16.5l-3.4 1.1-1.1 3.4-1.1-3.4-3.4-1.1 3.4-1.1 1.1-3.4ZM19 3v4m-2-2h4" /></>,
  trash: <><path d="M4 7h16M9 7V4h6v3m3.5 0-.8 12.1a1 1 0 0 1-1 .9H7.3a1 1 0 0 1-1-.9L5.5 7M10 10v6m4-6v6" /></>,
  logout: <><path d="M10 5H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h5m-1-7h11m-4-4 4 4-4 4" /></>,
};

type IconProps = SVGProps<SVGSVGElement> & { name: keyof typeof paths; size?: number };

export function Icon({ name, size = 20, ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>
      {paths[name]}
    </svg>
  );
}
