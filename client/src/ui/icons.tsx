import type { ReactNode } from "react";

/* Line icons (moved verbatim from App.tsx, Pass 1). */
export function Ic({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      className="ic"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
export const IconBook = (
  <Ic>
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
  </Ic>
);
export const IconSearch = (
  <Ic>
    <circle cx="11" cy="11" r="7" />
    <path d="m21 21-4.3-4.3" />
  </Ic>
);
export const IconSync = (
  <Ic size={19}>
    <path d="M21 12a9 9 0 1 1-2.6-6.4" />
    <path d="M21 3v6h-6" />
  </Ic>
);
export const IconCheck = (
  <Ic>
    <path d="M20 6 9 17l-5-5" />
  </Ic>
);
export const IconHelp = (
  <Ic>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" />
    <path d="M12 17h.01" />
  </Ic>
);
export const IconRefresh = (
  <Ic>
    <path d="M21 12a9 9 0 1 1-2.6-6.4" />
    <path d="M21 3v6h-6" />
  </Ic>
);
export const IconFlag = (
  <Ic size={16}>
    <path d="M4 22V4c4-2 8 2 12 0v10c-4 2-8-2-12 0" />
  </Ic>
);
export const IconFile = (
  <Ic>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
    <path d="M14 2v6h6" />
    <path d="M9 13h6M9 17h6" />
  </Ic>
);
export const IconChev = (
  <svg
    className="ic chev"
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m6 9 6 6 6-6" />
  </svg>
);
export const IconExt = (
  <Ic size={15}>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
  </Ic>
);
export const IconArrow = (
  <Ic size={16}>
    <path d="M5 12h14" />
    <path d="m13 6 6 6-6 6" />
  </Ic>
);
export const IconX = (
  <Ic size={18}>
    <path d="M18 6 6 18M6 6l12 12" />
  </Ic>
);
export const IconKey = (
  <Ic size={19}>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="m11 12 9.5-9.5" />
    <path d="M15.5 7.5 19 11" />
  </Ic>
);
export const IconLink = (
  <Ic size={15}>
    <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
    <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
  </Ic>
);
export const IconInbox = (
  <Ic>
    <path d="M22 12h-6l-2 3h-4l-2-3H2" />
    <path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1Z" />
  </Ic>
);
export const IconPlus = (
  <Ic size={16}>
    <path d="M12 5v14M5 12h14" />
  </Ic>
);
export const IconComment = (
  <Ic size={15}>
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
  </Ic>
);
export const IconShield = (
  <Ic size={15}>
    <path d="M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10Z" />
  </Ic>
);
export const IconClock = (
  <Ic size={15}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Ic>
);
export const IconBack = (
  <Ic size={20}>
    <path d="m15 18-6-6 6-6" />
  </Ic>
);
export const IconGear = (
  <Ic size={20}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.9-2.9l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.9-2.9l.1.1a1.7 1.7 0 0 0 1.9.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.9 2.9l-.1.1a1.7 1.7 0 0 0-.3 1.9v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1Z" />
  </Ic>
);
export const IconEdit = (
  <Ic size={16}>
    <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
  </Ic>
);
export const IconPause = (
  <Ic size={16}>
    <path d="M9 5v14M15 5v14" />
  </Ic>
);
export const IconPlay = (
  <Ic size={16}>
    <path d="m7 4 13 8-13 8Z" />
  </Ic>
);

export const IconFolder = (
  <Ic>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
  </Ic>
);
export const IconFolderPlus = (
  <Ic size={15}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    <path d="M12 10.5v5M9.5 13h5" />
  </Ic>
);
export const IconFilePlus = (
  <Ic size={15}>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
    <path d="M14 2v6h6" />
    <path d="M12 11.5v5M9.5 14h5" />
  </Ic>
);
export const IconImage = (
  <Ic size={16}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <circle cx="8.5" cy="10" r="1.5" />
    <path d="m21 15-4.5-4.5L6 21" />
  </Ic>
);
export const IconDots = (
  <Ic size={18}>
    <circle cx="5" cy="12" r="1" fill="currentColor" />
    <circle cx="12" cy="12" r="1" fill="currentColor" />
    <circle cx="19" cy="12" r="1" fill="currentColor" />
  </Ic>
);
export const IconPin = (
  <Ic size={15}>
    <path d="M12 21v-7" />
    <path d="M9 3h6l-1 7 3 3H7l3-3Z" />
  </Ic>
);

export const IconPanelLeft = (
  <Ic>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
  </Ic>
);
export const IconPanelRight = (
  <Ic>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M15 4v16" />
  </Ic>
);
export const IconBasket = (
  <Ic>
    <path d="m5 8 4-5M19 8l-4-5" />
    <path d="M3 8h18l-1.5 11a2 2 0 0 1-2 1.7h-11A2 2 0 0 1 4.5 19Z" />
    <path d="M9 12v5M15 12v5" />
  </Ic>
);
export const IconFocus = (
  <Ic>
    <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
  </Ic>
);
export const IconDrawer = (
  <Ic>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </Ic>
);
