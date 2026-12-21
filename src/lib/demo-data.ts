import type { KDriveCategory, KDriveFileItem } from "./kdrive-api";

function svgArt(bg1: string, bg2: string, orb1: string, orb2: string, accentShape = ""): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 560" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
      <radialGradient id="o1" cx="72%" cy="28%" r="55%">
        <stop offset="0%" stop-color="${orb1}" stop-opacity="0.82"/>
        <stop offset="100%" stop-color="${orb1}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="o2" cx="24%" cy="78%" r="58%">
        <stop offset="0%" stop-color="${orb2}" stop-opacity="0.62"/>
        <stop offset="100%" stop-color="${orb2}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="640" height="560" fill="url(#g)"/>
    <rect width="640" height="560" fill="url(#o1)"/>
    <rect width="640" height="560" fill="url(#o2)"/>
    ${accentShape}
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const mountainSilhouette = `<path d="M0 420 L150 265 L270 355 L435 190 L640 375 L640 560 L0 560 Z" fill="#05070c" fill-opacity="0.62"/><path d="M0 470 L210 330 L390 430 L560 310 L640 390 L640 560 L0 560 Z" fill="#020307" fill-opacity="0.78"/>`;
const cityGlow = `<rect x="70" y="250" width="52" height="310" rx="4" fill="#07070c" opacity="0.75"/><rect x="148" y="185" width="76" height="375" rx="4" fill="#050509" opacity="0.82"/><rect x="255" y="230" width="64" height="330" rx="4" fill="#09070d" opacity="0.74"/><rect x="355" y="150" width="90" height="410" rx="4" fill="#06050a" opacity="0.84"/><rect x="478" y="220" width="74" height="340" rx="4" fill="#08070c" opacity="0.76"/>`;
const waveHorizon = `<path d="M0 320 Q160 270 320 320 T640 310 L640 560 L0 560 Z" fill="#03121c" fill-opacity="0.68"/><path d="M0 395 Q190 355 380 400 T640 385 L640 560 L0 560 Z" fill="#020911" fill-opacity="0.82"/>`;
const sunDisc = `<circle cx="320" cy="215" r="78" fill="#fde047" fill-opacity="0.22"/><circle cx="320" cy="215" r="46" fill="#fef08a" fill-opacity="0.35"/>`;

export const DEMO_CATEGORIES: KDriveCategory[] = [
  { id: 101, name: "Cinéma", color: "#60A5FA", user_uses: 4 },
  { id: 102, name: "Voyages", color: "#A78BFA", user_uses: 5 },
  { id: 103, name: "Perso", color: "#34D399", user_uses: 3 },
  { id: 104, name: "Documents", color: "#FBBF24", user_uses: 2 },
];

export const DEMO_ROOT_ITEMS: KDriveFileItem[] = [
  {
    id: 1001,
    name: "Films & Séries",
    type: "dir",
    size: 45_956_145_152,
    color: "#60A5FA",
    is_favorite: true,
    parent_id: 1,
    categories: [{ id: 101, name: "Cinéma", color: "#60A5FA" }],
  },
  {
    id: 1002,
    name: "Photos Voyages",
    type: "dir",
    size: 12_240_656_793,
    color: "#A78BFA",
    is_favorite: false,
    parent_id: 1,
    categories: [{ id: 102, name: "Voyages", color: "#A78BFA" }],
  },
  {
    id: 2001,
    name: "Alpes_Drone.mov",
    type: "file",
    extension_type: "video",
    mime_type: "video/quicktime",
    size: 2_576_980_377,
    duration: 2290,
    is_favorite: true,
    parent_id: 1,
    last_modified_at: 1766200000,
    categories: [{ id: 101, name: "Cinéma", color: "#60A5FA" }, { id: 102, name: "Voyages", color: "#A78BFA" }],
    demoThumb: svgArt("#0b1120", "#09090b", "#60a5fa", "#f472b6", mountainSilhouette),
  },
  {
    id: 2002,
    name: "Tokyo_Night.mp4",
    type: "file",
    extension_type: "video",
    mime_type: "video/mp4",
    size: 1_027_604_480,
    duration: 862,
    is_favorite: false,
    parent_id: 1,
    last_modified_at: 1766180000,
    categories: [{ id: 102, name: "Voyages", color: "#A78BFA" }],
    demoThumb: svgArt("#1c1008", "#09090b", "#fb923c", "#ef4444", cityGlow),
  },
  {
    id: 2003,
    name: "Crêtes_Dorées.heic",
    type: "file",
    extension_type: "image",
    mime_type: "image/heic",
    size: 8_808_038,
    is_favorite: true,
    parent_id: 1,
    last_modified_at: 1766150000,
    categories: [{ id: 102, name: "Voyages", color: "#A78BFA" }],
    demoThumb: svgArt("#1e293b", "#0f172a", "#facc15", "#38bdf8", `${sunDisc}${mountainSilhouette}`),
  },
  {
    id: 2004,
    name: "Kyoto_Dusk.heic",
    type: "file",
    extension_type: "image",
    mime_type: "image/heic",
    size: 12_687_769,
    is_favorite: false,
    parent_id: 1,
    last_modified_at: 1766120000,
    categories: [{ id: 102, name: "Voyages", color: "#A78BFA" }],
    demoThumb: svgArt("#18102b", "#09090b", "#a78bfa", "#ec4899", cityGlow),
  },
  {
    id: 2005,
    name: "Ocean_Deep.mp4",
    type: "file",
    extension_type: "video",
    mime_type: "video/mp4",
    size: 3_328_599_654,
    duration: 3064,
    is_favorite: true,
    parent_id: 1,
    last_modified_at: 1766090000,
    categories: [{ id: 101, name: "Cinéma", color: "#60A5FA" }],
    demoThumb: svgArt("#061b18", "#07090d", "#34d399", "#0ea5e9", waveHorizon),
  },
  {
    id: 2006,
    name: "Fjord_Matin.jpg",
    type: "file",
    extension_type: "image",
    mime_type: "image/jpeg",
    size: 7_235_174,
    is_favorite: true,
    parent_id: 1,
    last_modified_at: 1766060000,
    categories: [{ id: 103, name: "Perso", color: "#34D399" }],
    demoThumb: svgArt("#082f49", "#020617", "#38bdf8", "#818cf8", waveHorizon),
  },
  {
    id: 2007,
    name: "Atelier_Lumière.png",
    type: "file",
    extension_type: "image",
    mime_type: "image/png",
    size: 5_557_452,
    is_favorite: false,
    parent_id: 1,
    last_modified_at: 1766020000,
    categories: [{ id: 103, name: "Perso", color: "#34D399" }],
    demoThumb: svgArt("#2e1021", "#09090b", "#fb7185", "#f59e0b", sunDisc),
  },
  {
    id: 2008,
    name: "Contrat_Studio.pdf",
    type: "file",
    extension_type: "pdf",
    mime_type: "application/pdf",
    size: 4_404_019,
    is_favorite: false,
    parent_id: 1,
    last_modified_at: 1765980000,
    categories: [{ id: 104, name: "Documents", color: "#FBBF24" }],
  },
];

export const DEMO_SUBFOLDERS: Record<number, KDriveFileItem[]> = {
  1001: [
    {
      id: 3001,
      name: "Horizon_Nord.mp4",
      type: "file",
      extension_type: "video",
      mime_type: "video/mp4",
      size: 4_187_593_113,
      duration: 5412,
      is_favorite: true,
      parent_id: 1001,
      categories: [{ id: 101, name: "Cinéma", color: "#60A5FA" }],
      demoThumb: svgArt("#0c1426", "#05070c", "#38bdf8", "#6366f1", mountainSilhouette),
    },
    {
      id: 3002,
      name: "Désert_Rouge.mov",
      type: "file",
      extension_type: "video",
      mime_type: "video/quicktime",
      size: 1_932_735_283,
      duration: 1645,
      is_favorite: false,
      parent_id: 1001,
      categories: [{ id: 101, name: "Cinéma", color: "#60A5FA" }],
      demoThumb: svgArt("#24110b", "#09090b", "#f97316", "#f43f5e", sunDisc),
    },
  ],
  1002: [
    {
      id: 3003,
      name: "Islande_Brume.heic",
      type: "file",
      extension_type: "image",
      mime_type: "image/heic",
      size: 9_646_899,
      is_favorite: true,
      parent_id: 1002,
      categories: [{ id: 102, name: "Voyages", color: "#A78BFA" }],
      demoThumb: svgArt("#0f172a", "#020617", "#94a3b8", "#38bdf8", mountainSilhouette),
    },
    {
      id: 3004,
      name: "Lisbonne_Soir.heic",
      type: "file",
      extension_type: "image",
      mime_type: "image/heic",
      size: 6_396_313,
      is_favorite: false,
      parent_id: 1002,
      categories: [{ id: 102, name: "Voyages", color: "#A78BFA" }],
      demoThumb: svgArt("#2a1610", "#09090b", "#fbbf24", "#fb7185", cityGlow),
    },
  ],
};

export function getAllDemoFiles(): KDriveFileItem[] {
  return [
    ...DEMO_ROOT_ITEMS,
    ...Object.values(DEMO_SUBFOLDERS).flat(),
  ];
}
