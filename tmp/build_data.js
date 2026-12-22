const fs = require('fs');
const html = fs.readFileSync('public/buku_menu_digital_amoeba.html', 'utf8');
const startIdx = html.indexOf('const RAW_CATEGORIES');
const endIdx = html.indexOf('const MENU_CATEGORIES =');
const rawCode = html.slice(startIdx, endIdx);

eval(rawCode);

const evaluatedCats = RAW_CATEGORIES.map(grp => ({
  category: grp.category,
  items: grp.items.map(([id, name, price, imageUrl]) => ({
    id,
    name,
    price,
    imageUrl,
    category: grp.category,
    description: `Hidangan resmi D'AMOEBA Resto & Coffee (${grp.category}) — ${name}, disajikan segar hangat/dingin sesuai pesanan.`
  }))
}));

const tsContent = `export interface AmoebaMenuItem {
  id: string;
  name: string;
  price: number;
  imageUrl: string;
  category: string;
  description: string;
}

export interface AmoebaCategoryGroup {
  category: string;
  items: AmoebaMenuItem[];
}

export interface GallerySlide {
  id: string;
  tag: string;
  title: string;
  src: string;
}

export const GALLERY_SLIDES: GallerySlide[] = [
  {
    id: 'suasana-1',
    tag: "Gedung D'AMOEBA",
    title: "Suasana D'AMOEBA - Tampak Depan Malam Hari",
    src: '/assets/aistudio/Screenshot_20261212-130102_Maps_a76a37e2.jpg',
  },
  {
    id: 'suasana-2',
    tag: 'Outdoor Balkon',
    title: "Suasana D'AMOEBA - Area Outdoor Balkon Lantai 2",
    src: '/assets/aistudio/Screenshot_20261212-130136_Maps_325766ba.jpg',
  },
  {
    id: 'suasana-3',
    tag: 'Suasana Makan Malam',
    title: "Suasana D'AMOEBA - Makan Malam Hangat & Ramai Bersama Keluarga",
    src: '/assets/aistudio/Screenshot_20261212-130202_Maps_6d003863.jpg',
  },
  {
    id: 'suasana-4',
    tag: 'Live Music Malam',
    title: "Suasana D'AMOEBA - Panggung Live Music Entertainment",
    src: '/assets/aistudio/Screenshot_20261212-130211_Maps_107d40cb.jpg',
  },
  {
    id: 'suasana-5',
    tag: "D'amoeba Entertainment",
    title: "Suasana D'AMOEBA - Penampilan Live Band Malam Hari",
    src: '/assets/aistudio/Screenshot_20261212-125828_Maps_9a331868.jpg',
  },
  {
    id: 'suasana-6',
    tag: 'Indoor AC Nyaman',
    title: "Suasana D'AMOEBA - Ruang Indoor Ber-AC Sofa Nyaman",
    src: '/assets/aistudio/Screenshot_20261212-130127_Maps_10282ce9.jpg',
  },
];

export const AMOEBA_MENU_CATEGORIES: AmoebaCategoryGroup[] = ${JSON.stringify(evaluatedCats, null, 2)};
`;

fs.writeFileSync('src/data/amoebaMenuData.ts', tsContent);
console.log('Successfully generated src/data/amoebaMenuData.ts with', evaluatedCats.length, 'categories');
