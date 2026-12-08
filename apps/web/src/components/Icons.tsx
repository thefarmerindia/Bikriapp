/** Stroke-based, 24px grid, one consistent style. Never emoji. */
const s = () => ({
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
});

export const IconShop = () => (
  <svg {...s()}>
    <path d="M3 9h18l-1.5 11H4.5z" />
    <path d="M8 9V6a4 4 0 0 1 8 0v3" />
  </svg>
);
export const IconSearch = () => (
  <svg {...s()}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);
export const IconScan = () => (
  <svg {...s()}>
    <path d="M3 5v14M7 5v14M11 5v14M15 5v10M19 5v14" />
  </svg>
);
export const IconPlus = () => (
  <svg {...s()}>
    <path d="M5 12h14M12 5v14" />
  </svg>
);
export const IconMinus = () => (
  <svg {...s()}>
    <path d="M5 12h14" />
  </svg>
);
export const IconTrash = () => (
  <svg {...s()}>
    <path d="M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13" />
  </svg>
);
export const IconCard = () => (
  <svg {...s()}>
    <rect x="2" y="6" width="20" height="13" rx="2.5" />
    <path d="M2 11h20" />
  </svg>
);
export const IconCheck = () => (
  <svg {...s()}>
    <path d="M20 6 9 17l-5-5" />
  </svg>
);
export const IconInfo = () => (
  <svg {...s()}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 16v-5M12 8h.01" />
  </svg>
);
export const IconImage = () => (
  <svg {...s()}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <circle cx="8.5" cy="10" r="1.6" />
    <path d="m4 16 4.5-4.5 3 3L16 10l4 4" />
  </svg>
);
export const IconUpload = () => (
  <svg {...s()}>
    <path d="M12 16V4" />
    <path d="m7.5 8.5 4.5-4.5 4.5 4.5" />
    <path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
  </svg>
);
export const IconDownload = () => (
  <svg {...s()}>
    <path d="M12 4v12" />
    <path d="m7.5 11.5 4.5 4.5 4.5-4.5" />
    <path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
  </svg>
);
export const IconSheet = () => (
  <svg {...s()}>
    <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
    <path d="M3.5 9h17M9 9v11.5" />
  </svg>
);
export const IconAlert = () => (
  <svg {...s()}>
    <path d="M12 4.5 21 19.5H3z" />
    <path d="M12 10v4M12 17h.01" />
  </svg>
);
