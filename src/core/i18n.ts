import { getSettings, subscribeSettings, updateSettings, type Locale } from './Settings';

export type { Locale };

export function getLocale(): Locale {
  return getSettings().language;
}

export function isEn(): boolean {
  return getLocale() === 'en';
}

export function setLocale(locale: Locale): void {
  updateSettings({ language: locale });
}

export function onLocaleChange(fn: (locale: Locale) => void): () => void {
  return subscribeSettings((next, prev) => {
    if (next.language !== prev.language) fn(next.language);
  });
}

/** 現在の言語に応じて日本語・英語を切り替える軽量ヘルパー */
export function t(ja: string, en: string): string {
  return getLocale() === 'en' ? en : ja;
}

const STAGE_EN: Record<string, { name: string; size: string; tagline: string; description: string }> = {
  random_small: {
    name: 'Compact',
    size: 'Small',
    tagline: 'Houses, diners, motels & small offices · 1-2F',
    description: 'A compact building — usually a family home, sometimes a late-night diner, roadside motel, small downtown building, clubhouse, office, warehouse or clinic. Short sightlines, quick to clear.',
  },
  random_house: {
    name: 'Standard',
    size: 'Medium',
    tagline: 'Mansions, downtown blocks, offices, banks, museums, universities, supermarkets, ferries · up to 3F',
    description: 'A mid-size building with courtyards — a mansion, a brick downtown building on a police-cordoned street, office, bank branch, hospital, diner, data center, motel, art museum, research lab, university lecture hall, clubhouse or warehouse — a single-story supermarket (shelf aisles, checkout lanes, rear loading dock), or a passenger ferry at the pier (guest and crew zones on 2-3 decks, two gangways). Multiple breach points and linked floors.',
  },
  random_embassy: {
    name: 'Large',
    size: 'Large',
    tagline: 'Embassies, downtown blocks, bank HQs, museums, labs, universities, presidential jet, cargo ship, cruise liner, hotel and more',
    description: 'A large facility — embassy, brick downtown building, bank headquarters, hospital, office tower, data center, art museum, research lab, university lecture building or warehouse compound — a hijacked presidential jumbo jet parked on the apron (up to 3 decks, airstair breach), a cargo ship moored at the pier (3 decks, gangway breach, pincer entry from both side decks), a luxury cruise liner (3 decks around a two-story atrium, theater, casino), or a city hotel split into guest floors and a back of house with kitchen and linen rooms (3 floors, front entrance and loading dock).',
  },
};

export function tStageName(id: string, fallback: string): string {
  if (!isEn()) return fallback;
  return STAGE_EN[id]?.name ?? fallback;
}

export function tStageSize(id: string, fallback: string): string {
  if (!isEn()) return fallback;
  if (STAGE_EN[id]?.size) return STAGE_EN[id].size;
  if (fallback === '小') return 'Small';
  if (fallback === '中') return 'Medium';
  if (fallback === '大') return 'Large';
  return fallback;
}

export function tStageTagline(id: string, fallback: string): string {
  if (!isEn()) return fallback;
  return STAGE_EN[id]?.tagline ?? fallback;
}

export function tStageDesc(id: string, fallback: string): string {
  if (!isEn()) return fallback;
  return STAGE_EN[id]?.description ?? fallback;
}

const WEAPON_EN: Record<string, string> = {
  rifle: 'Carbine',
  carbine: 'Carbine',
  smg: 'SMG',
  suppressed_rifle: 'Suppressed Carbine',
  shotgun: 'Tactical Shotgun',
  pistol: 'Sidearm (C.A.R.)',
  suspect_pistol: 'Pistol',
  pepperball: 'Pepperball Gun',
  taser: 'Taser',
  machine_pistol: 'Modded Auto Pistol',
  auto_pistol: 'Modded Auto Pistol',
  suspect_smg: 'Smuggled SMG',
  suspect_shotgun: 'Sawed-off Shotgun',
  suspect_ar: 'Military Assault Rifle',
  flashbang: 'Flashbang',
  teargas: 'CS Gas Canister',
  chemlight: 'Chem Light',
};

export function tWeaponName(id: string, fallback: string): string {
  if (!isEn()) return fallback;
  const modded = fallback.includes('（改）');
  const base = WEAPON_EN[id] ?? fallback.replace('（改）', '');
  return modded ? `${base} (Mod)` : base;
}

const MOTIF_EN: Record<string, { label: string; summaries: [string, string] }> = {
  residence: {
    label: 'Residence',
    summaries: [
      'One hour into a barricade standoff at a suburban residence. Perimeter containment is complete and phone contact is about to begin; clear all rooms and secure the hostages.',
      'A private home is surrounded one hour after the first call. Watch interior sightlines and furniture cover as you clear every room.',
    ],
  },
  japanese_house: {
    label: 'Japanese House',
    summaries: [
      'One hour into a standoff inside a traditional Japanese residence. The block is sealed off; watch narrow doors and clear each room methodically.',
      'One hour in, a wooden house is fully surrounded. Check blind corners around plaster walls and secure all civilians.',
    ],
  },
  hospital: {
    label: 'Clinic / Hospital',
    summaries: [
      'Armed suspects have held this medical facility for an hour. Containment is tight and negotiators are standing by; clear the wards carefully and protect trapped staff and patients.',
      'One hour into a hospital wing standoff, the perimeter is sealed. Watch fluorescent hallway sightlines and avoid collateral damage in tight treatment areas.',
    ],
  },
  clubhouse: {
    label: 'Clubhouse',
    summaries: [
      'One hour into an armed occupation at a private clubhouse. Low lighting and tight alcoves favor ambush; clear every room deliberately.',
      'One hour in, a dimly lit lounge is fully surrounded. Watch bar alcoves and wood-paneled corners on entry.',
    ],
  },
  bank: {
    label: 'Bank Branch',
    summaries: [
      'One hour into a bank standoff. Suspects are entrenched with hostages; breach methodically and secure the lobby and office zones.',
      'Armed suspects have been pinned inside this bank branch for an hour. Expect choke points and stiff resistance behind marble counters.',
    ],
  },
  downtown: {
    label: 'Downtown Building',
    summaries: [
      'One hour into a standoff at the Meridian Trust, a brick building on a downtown street. The block is cordoned off; clear the street-level branch, then the tenants upstairs, floor by floor.',
      'One hour after the first call, an armed crew is holed up in this mixed-use building at night. Watch the shop-window sightlines and ambushes from the top of the stairs as you push up each floor.',
    ],
  },
  office: {
    label: 'Office Suite',
    summaries: [
      'One hour into a corporate office standoff. The perimeter is complete; clear workspaces, meeting rooms, and corridors systematically.',
      'Barricaded intruders have held this office facility for an hour. Watch long hallway sightlines and desk cover while rescuing trapped staff.',
    ],
  },
  warehouse: {
    label: 'Warehouse',
    summaries: [
      'One hour into an industrial warehouse siege. Expect heavy cover behind racks and containers as the suspects hold out inside.',
      'One hour in, a logistics depot is fully surrounded. Clear loading bays and storage zones while watching crossfire lanes.',
    ],
  },
  embassy: {
    label: 'Embassy / Estate',
    summaries: [
      'One hour into an armed occupation of a diplomatic compound. High-value civilians remain inside; breach decisively and protect all embassy staff.',
      'One hour in, the embassy complex is fully surrounded. Coordinate carefully across grand corridors and executive suites.',
    ],
  },
  diner: {
    label: 'Diner / Restaurant',
    summaries: [
      'One hour into a barricade at a late-night diner. Clear the booth seating, then push through the stainless kitchen and walk-in cooler to secure trapped staff and customers.',
      'One hour in, a diner is fully surrounded. High-backed booths cut sightlines and the cramped kitchen hides blind corners; clear each zone deliberately.',
    ],
  },
  datacenter: {
    label: 'Data Center',
    summaries: [
      'Armed suspects have held a suburban data center for an hour on backup power. Tall server rack aisles break up every sightline; clear them one row at a time.',
      'One hour into a data center siege, the perimeter is sealed. Watch the ends of each rack row and the NOC and UPS rooms as you clear zone by zone.',
    ],
  },
  motel: {
    label: 'Motel',
    summaries: [
      'Suspects have been barricaded inside a roadside motel for an hour. Rows of identical guest rooms line the corridors; clear them methodically, one room at a time.',
      'One hour in, a roadside motel is fully surrounded. Watch every door along the guest corridor and the blind corners around the front desk.',
    ],
  },
  museum: {
    label: 'Museum',
    summaries: [
      'Suspects have held a closed museum for an hour. Open galleries dotted with display cases and partition walls lead into dimly lit storage vaults.',
      'One hour in, a museum is fully surrounded. Long gallery sightlines favor the defenders; move cover to cover and clear behind every partition.',
    ],
  },
  biolab: {
    label: 'Research Lab',
    summaries: [
      'Armed suspects have occupied a research laboratory under containment for an hour. Dense lab benches and fume hoods create tight, unpredictable sightlines.',
      'One hour into a lab siege, containment is in place. Expect sudden close-range contact around island benches, the sample store and the plant room.',
    ],
  },
  supermarket: {
    label: 'Supermarket',
    summaries: [
      'Suspects have been holed up in a late-night supermarket for an hour. Cross the open checkout lanes, clear the shelf aisles, then push into the stockroom.',
      'One hour in, a supermarket is fully surrounded. Choose between the front checkouts and the rear loading dock, and watch the end of every aisle.',
    ],
  },
  cargo_ship: {
    label: 'Cargo Ship',
    summaries: [
      'A cargo ferry moored at the pier has been held for an hour. Breach from the gangway onto the cargo deck, then fight up through the cabins to the bridge.',
      'One hour in, a moored cargo ship is sealed off at the pier. Watch long lanes between containers, tight passageways and flanking routes along the side decks.',
    ],
  },
  air_force_one: {
    label: 'Presidential Jet',
    summaries: [
      'One hour into a hijacking standoff aboard the parked presidential jet. Breach via the airstair, clear the narrow cabin compartments, and rescue all passengers.',
      'One hour in, the presidential jumbo jet is surrounded on the apron. Clear each deck compartment carefully and secure every hostage.',
    ],
  },
  university: {
    label: 'University',
    summaries: [
      'One hour into an armed occupation of a university lecture building. The campus perimeter is sealed; clear the lecture halls, faculty offices, library, and student lounge zone by zone.',
      'One hour in, a university hall is fully surrounded. Watch long hallway sightlines and cover inside the lecture rooms and lounges as you rescue students and staff.',
    ],
  },
  ferry: {
    label: 'Passenger Ferry',
    summaries: [
      'A passenger ferry moored at the pier has been held for an hour. Breach via the gangway into the lobby and passenger lounge, then clear the cabins and crew engine spaces.',
      'One hour in, a passenger ferry is sealed off at the pier. Expect open sightlines across the passenger decks and tight corners inside the engine room and crew quarters.',
    ],
  },
  cruise_liner: {
    label: 'Cruise Liner',
    summaries: [
      'One hour into a standoff aboard a moored luxury cruise liner. Watch long sightlines across the atrium, theater lounge, restaurant, and casino, as well as tight crew corridors below.',
      'One hour in, a luxury liner is surrounded at the berth. Push through both the marble-and-crimson guest decks and the steel crew decks to rescue all passengers.',
    ],
  },
  hotel: {
    label: 'Hotel',
    summaries: [
      'One hour into a barricade standoff at a city hotel. Perimeter containment is complete; coordinate entry through the lobby, banquet hall, and guest floors alongside the back-of-house service routes.',
      'One hour in, an upscale hotel is fully surrounded. Watch wide sightlines in the lobby and bar, repeated guest-room doors, and narrow service corridors through the kitchen and linen areas.',
    ],
  },
};

export function tMotifLabel(id: string, fallback: string): string {
  if (!isEn()) return fallback;
  return MOTIF_EN[id]?.label ?? fallback;
}

export function tMotifSummary(id: string | undefined, fallback: string, seed = 0): string {
  if (!isEn()) return fallback;
  if (id && MOTIF_EN[id]) {
    const arr = MOTIF_EN[id].summaries;
    return arr[Math.abs(seed) % arr.length];
  }
  return 'Armed suspects barricaded inside the facility. Neutralize threats, rescue hostages, and secure evidence.';
}

const ORDER_EN: Record<string, string> = {
  follow: 'Fall In',
  hold: 'Hold Position',
  move: 'Move Here',
  overwatch: 'Cover Area',
  stack: 'Stack Up',
  open_clear: 'Open & Clear',
  flash_clear: 'Flash & Clear',
  gas_clear: 'Gas & Clear',
  c2_clear: 'C2 & Clear',
  breach_clear: 'Breach & Clear',
  open_hold: 'Open & Hold',
  restrain: 'Restrain / Secure',
  mirror: 'Mirror Under Door',
  check: 'Check Door',
  disarm: 'Disarm Trap',
  stair_clear: 'Clear Stairs',
  stair_flash_clear: 'Flash & Clear Stairs',
};

export function tOrderLabel(order: string, fallback: string): string {
  if (!isEn()) return fallback;
  return ORDER_EN[order] ?? fallback;
}

export function tElementLabel(el: string, fallback: string): string {
  if (!isEn()) return fallback;
  if (el === 'gold') return 'GOLD (ALL)';
  if (el === 'red') return 'RED';
  if (el === 'blue') return 'BLUE';
  return fallback;
}

const ROE_EN: Record<string, string> = {
  arrest: 'Suspect Arrested',
  civilian: 'Civilian Secured',
  evidence: 'Evidence Collected',
  neutralize: 'Suspect Neutralized',
  unauthorizedForce: 'Unauthorized Use of Force',
  unwarnedForce: 'Unwarned Lethal Force',
  shotSurrendered: 'Shot Surrendered Suspect',
  hitCivilian: 'Civilian Injured',
  killedCivilian: 'Civilian Killed',
  friendlyFire: 'Friendly Fire',
  allyDown: 'Officer Down',
  playerInjury: 'Player Wounded',
  civilianGassed: 'Civilian Gassed',
  swatNeutralized: 'SWAT Officer Neutralized',
  trapHit: 'Booby Trap Hit',
  hostageUnharmed: 'Hostage Unharmed',
  survivalBonus: 'Siege Survival Bonus',
  siegeVictory: 'SWAT Repelled (Siege Victory)',
  hostageKilled: 'Hostage Killed',
};

export function tRoeLabel(key: string, fallback: string): string {
  if (!isEn()) return fallback;
  return ROE_EN[key] ?? fallback;
}

const ROOM_NAME_EN: Record<string, string> = {
  // Common / outdoor
  '屋外ポーチ': 'Front Porch',
  '玄関前アプローチ': 'Front Approach',
  '正面アプローチ': 'Front Approach',
  '正面ロータリー': 'Front Rotary',
  '救急搬入口': 'Ambulance Bay',
  'エントランス前': 'Entrance Plaza',
  '搬入ヤード': 'Loading Yard',
  '門前アプローチ': 'Front Gate Approach',
  '前庭': 'Front Yard',
  '裏庭テラス': 'Back Terrace',
  '前庭中庭': 'Front Courtyard',
  '正面車寄せ': 'Front Driveway',
  '屋上テラス': 'Roof Terrace',
  'ルーフテラス': 'Roof Terrace',
  'テラス': 'Terrace',
  'ヤード': 'Yard',
  '階段': 'Stairs',
  '階段室': 'Stairwell',
  '階段ホール': 'Stair Hall',
  '屋外前庭・アプローチ': 'Front Yard Approach',
  '屋外前庭・私道': 'Front Yard Driveway',
  '中央廊下': 'Central Hallway',
  '中央大廊下': 'Grand Central Hallway',
  '中央長廊下': 'Central Long Corridor',
  '大ダイニング': 'Grand Dining Room',
  'ダイニングキッチン': 'Dining Kitchen',
  '大リビング': 'Grand Living Room',
  '吹き抜けリビング': 'Atrium Living Room',
  'LDK': 'Open Living/Kitchen',
  '主寝室スイート': 'Master Suite',
  '専用浴室': 'Ensuite Bath',
  'ルーフバルコニー': 'Roof Balcony',
  '中庭コート': 'Inner Courtyard',
  '内包中庭': 'Inner Courtyard',
  '中央中庭': 'Central Courtyard',
  'ビルトインガレージ': 'Built-in Garage',
  'ウォークイン収納': 'Walk-in Closet',
  '多目的室': 'Utility Room',
  '大会議・応接広間': 'Grand Conference Hall',
  'ギャラリー回廊': 'Gallery Corridor',
  '地下ワインセラー': 'Basement Wine Cellar',
  '地下機械室': 'Basement Mechanical Room',
  '地下ガレージ・作業庫': 'Basement Garage & Workshop',
  '地下倉庫': 'Basement Storage',
  '地下保管庫': 'Basement Vault',
  'ペントハウス': 'Penthouse Suite',
  'エントランスホール': 'Entrance Hall',
  '西ウイング廊下': 'West Wing Hallway',
  '東ウイング廊下': 'East Wing Hallway',
  '不明な区画': 'Unknown Area',
  // Residence
  '玄関': 'Entryway',
  '玄関ホール': 'Entry Hall',
  '廊下': 'Hallway',
  '2F廊下': '2F Hallway',
  'リビング': 'Living Room',
  'ダイニング': 'Dining Room',
  'キッチン': 'Kitchen',
  '寝室': 'Bedroom',
  '主寝室': 'Master Bedroom',
  '子供部屋': 'Kids Room',
  '書斎': 'Study',
  '浴室': 'Bathroom',
  'トイレ': 'Restroom',
  '洗面所': 'Washroom',
  '脱衣所': 'Dressing Room',
  '納戸': 'Storage Closet',
  '物置': 'Storage Room',
  'ガレージ': 'Garage',
  'ベランダ': 'Balcony',
  '中庭': 'Courtyard',
  // Japanese house
  '土間': 'Genkan',
  '縁側': 'Engawa',
  '居間': 'Living Room',
  '座敷': 'Tatami Room',
  '和室': 'Japanese Room',
  '台所': 'Kitchen',
  '茶の間': 'Tea Room',
  '仏間': 'Altar Room',
  '押入れ': 'Closet',
  'お手洗い': 'Restroom',
  '風呂場': 'Bath',
  '勝手口': 'Service Entrance',
  '物置部屋': 'Storage Room',
  '広縁': 'Wide Veranda',
  '中廊下': 'Central Corridor',
  '離れ': 'Annex Room',
  '客間': 'Guest Room',
  '茶室': 'Tea Room',
  // Hospital
  '受付ロビー': 'Reception Lobby',
  '待合ホール': 'Waiting Hall',
  '病棟廊下': 'Ward Corridor',
  '診察室': 'Exam Room',
  '病室': 'Patient Room',
  'ナースステーション': 'Nurse Station',
  '処置室': 'Treatment Room',
  '薬局': 'Pharmacy',
  '検査室': 'Lab Room',
  'スタッフ控室': 'Staff Lounge',
  '医療倉庫': 'Medical Supply',
  '器材庫': 'Equipment Storage',
  '薬品庫': 'Pharmacy Storage',
  '麻薬保管庫': 'Controlled Drug Vault',
  'リネン庫': 'Linen Closet',
  '配膳室': 'Pantry',
  '東病棟廊下': 'East Ward Corridor',
  '西病棟廊下': 'West Ward Corridor',
  '連絡通路': 'Connecting Corridor',
  '個室病室': 'Private Patient Room',
  '4床病室': '4-Bed Ward',
  '回復室': 'Recovery Room',
  '医局': "Doctors' Office",
  'カンファレンス室': 'Conference Room',
  '面会ラウンジ': 'Visitor Lounge',
  'リハビリ室': 'Rehab Room',
  '避難階段': 'Emergency Stairs',
  'メインホール': 'Main Hall',
  '化粧室': 'Restroom',
  // Clubhouse
  'メインフロア': 'Main Floor',
  'メインラウンジ': 'Main Lounge',
  'ラウンジ': 'Lounge',
  'パウダールーム': 'Powder Room',
  'クラブ廊下': 'Club Corridor',
  '個室': 'Private Room',
  'ワインセラー': 'Wine Cellar',
  '主階段': 'Main Stairs',
  'バーカウンター': 'Bar Area',
  'VIPルーム': 'VIP Room',
  'VIPラウンジ': 'VIP Lounge',
  'バックヤード': 'Backstage',
  'DJブース': 'DJ Booth',
  '控室': 'Green Room',
  '事務所': 'Manager Office',
  '酒庫': 'Liquor Storage',
  '機材室': 'Equipment Room',
  'ラウンジ通路': 'Lounge Passage',
  '奥廊下': 'Back Corridor',
  'シガールーム': 'Cigar Room',
  'カードルーム': 'Card Room',
  '支配人室': "Manager's Office",
  'ビリヤード室': 'Billiards Room',
  // Bank
  '銀行ロビー': 'Bank Lobby',
  '銀行ホール': 'Bank Hall',
  '窓口': 'Teller Counter',
  '後方事務': 'Back Office',
  '役員室': 'Executive Office',
  '窓口ホール': 'Teller Hall',
  '金庫室': 'Vault',
  '金庫前室': 'Vault Vestibule',
  '支店長室': 'Manager Office',
  '応接室': 'Meeting Room',
  '事務室': 'Back Office',
  '警備室': 'Security Room',
  '休憩室': 'Break Room',
  '書類庫': 'Archive Room',
  '書庫': 'Records Room',
  '現金精査室': 'Cash Counting Room',
  '管理人室': 'Caretaker\'s Office',
  '倉庫': 'Storage Room',
  'エレベーターホール': 'Elevator Lobby',
  '共用廊下': 'Common Corridor',
  'テナント事務所': 'Tenant Office',
  '住居': 'Apartment',
  '貸事務所': 'Rental Office',
  '法律事務所': 'Law Office',
  '裏通り': 'Back Alley',
  '表通り': 'Main Street',
  '後方事務室': 'Back Office',
  '通用口': 'Staff Entrance',
  'ATMコーナー': 'ATM Corner',
  '歩道': 'Sidewalk',
  '店舗ロビー': 'Branch Lobby',
  '1階店舗': 'Ground-Floor Shop',
  '内階段': 'Inner Stairwell',
  '行員通路': 'Staff Passage',
  '北側通路': 'North Passage',
  '南側通路': 'South Passage',
  'VIP相談室': 'VIP Consultation Room',
  '融資相談室': 'Loan Office',
  '渉外課': 'Client Relations',
  '為替課': 'Foreign Exchange',
  '貸金庫室': 'Safe Deposit Room',
  '待合コーナー': 'Waiting Area',
  '相談ロビー': 'Consultation Lobby',
  // Office
  'ロビー': 'Lobby',
  'オフィス': 'Open Office',
  'オフィス廊下': 'Office Corridor',
  '執務室': 'Workspace',
  '会議室': 'Conference Room',
  '大会議室': 'Boardroom',
  '社長室': 'Executive Office',
  '洗面': 'Washroom',
  'サーバ室': 'Server Room',
  'サーバールーム': 'Server Room',
  '給湯室': 'Pantry',
  '資料室': 'File Room',
  '資料庫': 'File Archive',
  'ミーティング': 'Meeting Room',
  '非常階段': 'Emergency Stairs',
  '印刷室': 'Copy Room',
  '倉庫室': 'Storage Room',
  '北廊下': 'North Corridor',
  '南廊下': 'South Corridor',
  '部長室': "Director's Office",
  '応接個室': 'Private Meeting Room',
  '営業部': 'Sales Dept.',
  '企画部': 'Planning Dept.',
  '開発室': 'Dev Room',
  '経理部': 'Accounting Dept.',
  '機密書庫': 'Confidential Archive',
  // Warehouse
  '荷捌き場': 'Loading Bay',
  '荷捌き': 'Loading Bay',
  '荷捌きホール': 'Loading Hall',
  'メイン倉庫': 'Main Warehouse',
  '保管庫': 'Storage Bay',
  '保管区画': 'Storage Zone',
  '通路': 'Passage',
  '危険物庫': 'Hazmat Storage',
  '鉄階段': 'Steel Stairs',
  '資材置場': 'Material Yard',
  '管理室': 'Control Room',
  '現場事務所': 'Site Office',
  '作業場': 'Workshop',
  '梱包室': 'Packing Room',
  '機械室': 'Machinery Room',
  '更衣室': 'Locker Room',
  '仕分け区画': 'Sorting Bay',
  '搬入通路': 'Loading Passage',
  '主通路': 'Main Aisle',
  '仮眠室': 'Nap Room',
  '配車室': 'Dispatch Office',
  '検品室': 'Inspection Room',
  '保税倉庫': 'Bonded Warehouse',
  '出荷エリア': 'Shipping Area',
  '仮置き場': 'Staging Area',
  // Diner
  'メインダイニング': 'Main Dining Room',
  '客席フロア': 'Dining Floor',
  '仕込み場': 'Prep Kitchen',
  '洗い場': 'Dish Room',
  '保冷庫': 'Walk-in Cooler',
  '店長室': "Manager's Office",
  '従業員通路': 'Staff Corridor',
  '従業員階段': 'Staff Stairs',
  'テラス席': 'Patio Seating',
  '店前駐車場': 'Front Parking Lot',
  'パントリー': 'Pantry',
  '食材庫': 'Dry Storage',
  '食器室': 'Dish Storage',
  '配膳通路': 'Service Corridor',
  '裏通路': 'Back Passage',
  '事務コーナー': 'Office Alcove',
  '休憩スペース': 'Break Area',
  'ボックス席エリア': 'Booth Area',
  'カウンター席': 'Counter Seating',
  // Data center
  'メインサーバーホール': 'Main Server Hall',
  'サーバー室': 'Server Hall',
  'ラック区画': 'Rack Bay',
  '監視室': 'NOC Room',
  '冷却機械室': 'Cooling Plant',
  '電源室': 'UPS Room',
  'セキュリティ通路': 'Secure Corridor',
  '正面ゲート': 'Front Gate',
  '空調室': 'HVAC Room',
  '蓄電池室': 'Battery Room',
  '搬入前室': 'Staging Vestibule',
  '管理通路': 'Service Corridor',
  'ケーブル通路': 'Cable Corridor',
  '運用制御室': 'Operations Control',
  '当直室': 'Duty Room',
  'ストレージ区画': 'Storage Bay',
  'ネットワーク区画': 'Network Bay',
  'パッチ室': 'Patch Room',
  '検証室': 'Test Lab',
  '非常発電室': 'Generator Room',
  'コロケーション室': 'Colocation Hall',
  'ケージ区画': 'Cage Bay',
  // Motel
  'フロントロビー': 'Front Lobby',
  'ゲストルーム': 'Guest Room',
  '客室廊下': 'Guest Corridor',
  '客室バスルーム': 'Guest Bathroom',
  'リネン室': 'Linen Room',
  'フロント事務室': 'Front Office',
  '中庭駐車場': 'Courtyard Parking',
  'モーテル前駐車場': 'Motel Parking Lot',
  '備品庫': 'Supply Room',
  '客室階段': 'Guest Stairs',
  '共用トイレ': 'Public Restroom',
  'ランドリー室': 'Laundry Room',
  '清掃用具室': 'Janitor Closet',
  '東廊下': 'East Corridor',
  '西廊下': 'West Corridor',
  'ツインルーム': 'Twin Room',
  '角部屋': 'Corner Room',
  'シングルルーム': 'Single Room',
  '会計室': 'Accounting Office',
  '談話コーナー': 'Lounge Corner',
  'ロビーラウンジ': 'Lobby Lounge',
  // Museum
  'メインギャラリー': 'Main Gallery',
  '展示室': 'Gallery',
  '回廊': 'Gallery Walk',
  '学芸員室': "Curator's Office",
  '修復室': 'Conservation Lab',
  '彫刻庭園': 'Sculpture Garden',
  '美術館前広場': 'Museum Plaza',
  '収蔵庫': 'Storage Vault',
  '搬入室': 'Receiving Room',
  '空調機械室': 'HVAC Plant',
  '東回廊': 'East Gallery Walk',
  '西回廊': 'West Gallery Walk',
  '館長室': "Director's Office",
  '資料調査室': 'Research Room',
  '企画室': 'Curatorial Planning',
  '撮影室': 'Photo Studio',
  '特別収蔵庫': 'Special Vault',
  '特別展示室': 'Special Exhibition',
  '常設展示室': 'Permanent Gallery',
  '彫刻室': 'Sculpture Room',
  // Research lab
  'メイン実験ホール': 'Main Lab Hall',
  '実験室': 'Laboratory',
  'クリーンルーム': 'Clean Room',
  '主任研究員室': "Lead Researcher's Office",
  '研究棟廊下': 'Lab Corridor',
  '除染シャワー室': 'Decon Shower',
  '検体保管庫': 'Sample Store',
  '研究所正門': 'Lab Main Gate',
  '滅菌室': 'Sterilization Room',
  '試薬庫': 'Reagent Store',
  '排気設備室': 'Exhaust Plant',
  '隔離通路': 'Containment Corridor',
  '研究員室': 'Researcher Office',
  'データ解析室': 'Data Analysis Room',
  '分析室': 'Analysis Lab',
  '培養室': 'Culture Lab',
  '化学実験室': 'Chemistry Lab',
  '遺伝子解析室': 'Genetics Lab',
  '低温保管庫': 'Cold Storage Vault',
  '前室': 'Anteroom',
  '観察室': 'Observation Room',
  // Supermarket
  '売場': 'Sales Floor',
  'レジ前': 'Checkout Area',
  '風除室': 'Entrance Vestibule',
  'サービスカウンター': 'Service Counter',
  'カート置き場': 'Cart Storage',
  '惣菜コーナー': 'Deli Corner',
  '在庫バックヤード': 'Stockroom',
  '搬入ドック': 'Loading Dock',
  '冷蔵室': 'Cold Room',
  '店長事務所': "Manager's Office",
  '従業員トイレ': 'Staff Restroom',
  '従業員休憩室': 'Staff Break Room',
  '裏手搬入路': 'Rear Service Lane',
  // Cargo ship
  '岸壁': 'Pier',
  '貨物甲板': 'Cargo Deck',
  '船内通路': 'Passageway',
  '船室': 'Crew Cabin',
  '船長室': "Captain's Cabin",
  '乗組員食堂': 'Crew Mess',
  '調理室': 'Galley',
  '船内トイレ': 'Ship Head',
  '機関制御室': 'Engine Control Room',
  '操舵室': 'Wheelhouse',
  '海図室': 'Chart Room',
  '側廊': 'Side Deck',
  '右舷側廊': 'Starboard Side Deck',
  '左舷側廊': 'Port Side Deck',
  '右舷ウィング': 'Starboard Bridge Wing',
  '左舷ウィング': 'Port Bridge Wing',
  '船内階段': 'Ship Stairs',
  'タラップ': 'Gangway',
  '居住区ロビー': 'Accommodation Lobby',
  '居住区通路': 'Accommodation Passage',
  '船用品庫': 'Ship Stores',
  '一等航海士室': "Chief Mate's Cabin",
  '機関長室': "Chief Engineer's Cabin",
  // Embassy
  '大広間': 'Grand Hall',
  'レセプションホール': 'Reception Hall',
  '吹き抜けレセプション': 'Atrium Reception',
  '大レセプションホール': 'Grand Reception Hall',
  '館内大廊下': 'Grand Corridor',
  '大使館前ロータリー': 'Embassy Front Rotary',
  '保安検査ロビー': 'Security Lobby',
  '館内階段コア': 'Stair Core',
  '待合ラウンジ': 'Waiting Lounge',
  'ガラス連絡回廊': 'Glass Link Corridor',
  '大フロア広間': 'Grand Floor Hall',
  '大使執務室': 'Ambassador Office',
  '大使執務スイート': 'Ambassador Suite',
  '秘書控え室': 'Secretary Office',
  '外交会議室': 'Diplomatic Conference Room',
  '警備指令室': 'Security Command',
  '暗号通信室': 'Cipher Comms Room',
  'VIP待機室': 'VIP Waiting Room',
  '機密資料室': 'Classified Archive',
  '公用車ガレージ棟': 'Motor Pool Garage',
  'ルーフテラス回廊': 'Roof Terrace Corridor',
  '地下金庫・保管庫': 'Basement Vault',
  '地下機械・非常電源室': 'Basement Power & Plant',
  '地下公文書庫': 'Basement Archive',
  '機密保管庫': 'Classified Vault',
  '公文書庫': 'Diplomatic Archive',
  '設備管理室': 'Facility Control',
  '公用車庫': 'Motor Pool',
  '連絡回廊': 'Connecting Gallery',
  '公使室': "Minister's Office",
  '参事官室': "Counselor's Office",
  '政務部': 'Political Section',
  '経済部': 'Economic Section',
  '広報文化部': 'Cultural Affairs',
  '総務部': 'General Affairs',
  '査証審査室': 'Visa Review Room',
  '応接広間': 'Reception Parlor',
  '領事窓口': 'Consular Counter',
  '領事窓口フロア': 'Consular Floor',
  '館内階段': 'Grand Stairs',
  '大使室': 'Ambassador Office',
  '執務室A': 'Office A',
  '執務室B': 'Office B',
  '通信室': 'Comms Room',
  '護衛控室': 'Guard Room',
  '食堂': 'Dining Hall',
  '厨房': 'Kitchen',
  '図書室': 'Library',
  '客室': 'Guest Room',
  '屋上': 'Rooftop',
  // Presidential Jet (Air Force One)
  '大統領私室': 'Presidential Stateroom',
  '大統領執務室': 'Presidential Office',
  '専用化粧室': 'Private Lavatory',
  '医務室': 'Medical Suite',
  '前方ギャレー': 'Forward Galley',
  'ギャレー': 'Galley',
  '駐機場': 'Apron',
  '上級スタッフ室': 'Senior Staff Room',
  '首席補佐官室': 'Chief of Staff Office',
  '会議兼食堂': 'Conference / Dining Room',
  '来賓席': 'Guest Cabin',
  'シークレットサービス詰所': 'Secret Service Post',
  '武器保管庫': 'Armory',
  '報道席': 'Press Cabin',
  '後方ギャレー': 'Aft Galley',
  '後部収納庫': 'Aft Stowage',
  '操縦室': 'Cockpit',
  '通信センター': 'Communications Center',
  '乗員休憩室': 'Crew Rest',
  '機上指揮所': 'Airborne Command Room',
  '機内通路': 'Cabin Aisle',
  '機内階段': 'Cabin Stairs',
  '上部デッキ通路': 'Upper Deck Aisle',
  '上部デッキ階段': 'Upper Deck Stairs',
  '上部デッキ階段ホール': 'Upper Stair Landing',
  '下部デッキ階段': 'Lower Deck Stairs',
  '下部デッキ階段口': 'Lower Stair Landing',
  '下部デッキ通路': 'Lower Deck Passage',
  '貨物室': 'Cargo Hold',
  '電子機器室': 'Avionics Bay',
  '手荷物室': 'Baggage Hold',
  '駐機場エプロン': 'Apron',
  '前方タラップ上': 'Forward Airstair Top',
  '後方タラップ上': 'Aft Airstair Top',
  // University
  '教材倉庫': 'Teaching Supply Room',
  '校舎廊下': 'Campus Corridor',
  '東棟廊下': 'East Wing Corridor',
  '西棟廊下': 'West Wing Corridor',
  '研究室': 'Faculty Lab',
  '教授室': "Professor's Office",
  'ゼミ室': 'Seminar Room',
  '講義室': 'Lecture Hall',
  '大講義室': 'Main Lecture Hall',
  '演習室': 'Tutorial Room',
  'キャンパス前庭': 'Campus Forecourt',
  '資料保管庫': 'Archives Vault',
  '学生ラウンジ': 'Student Lounge',
  '講堂ロビー': 'Auditorium Lobby',
  '談話ホール': 'Common Hall',
  '校舎階段': 'Campus Stairs',
  // Passenger Ferry
  '船内化粧室': 'Ship Restroom',
  '機関室': 'Engine Room',
  '客室通路': 'Cabin Corridor',
  '船員室': 'Crew Quarters',
  '売店': 'Ship Shop',
  '客席ラウンジ': 'Passenger Lounge',
  '乗船ロビー': 'Boarding Lobby',
  '船内売店': 'Ship Shop',
  '客船船室': 'Passenger Cabin',
  'VIP船室': 'VIP Cabin',
  '展望ラウンジ': 'Observation Lounge',
  '通信・海図室': 'Chart & Radio Room',
  '前部甲板': 'Fore Deck',
  '客用廊下': 'Guest Corridor',
  '客用階段': 'Guest Stairs',
  '従業員前室': 'Crew Vestibule',
  '従業員乗降口': 'Crew Boarding Deck',
  // Cruise Liner
  '発電機室': 'Generator Room',
  '洗濯室': 'Laundry Room',
  '船員通路': 'Crew Passage',
  '大廊下': 'Grand Corridor',
  'スイート': 'Suite',
  'カジノ': 'Casino',
  'レストラン': 'Restaurant',
  'プロムナード甲板': 'Promenade Deck',
  '吹き抜けの大広間': 'Grand Atrium',
  '劇場ラウンジ': 'Theater Lounge',
  '大広間ホワイエ': 'Atrium Foyer',
  '大広間回廊': 'Atrium Gallery',
  'ブティック': 'Boutique',
  'VIPバー': 'VIP Bar',
  'スイート客室': 'Luxury Suite',
  '大階段': 'Grand Staircase',
  // Hotel
  'スイートルーム': 'Suite Room',
  'バー': 'Bar',
  '搬入口': 'Service Entrance',
  '宴会場': 'Banquet Hall',
  'メインロビー': 'Main Lobby',
  'バーラウンジ': 'Bar Lounge',
  '主階段室': 'Main Stairwell',
  '従業員階段室': 'Staff Stairwell',
  '裏手搬入ヤード': 'Rear Loading Yard',
};

export function tRoomName(name: string): string {
  if (!isEn()) return name;
  if (ROOM_NAME_EN[name]) return ROOM_NAME_EN[name];
  // パターン変換: 渡り廊下 / 2F〇〇 / 〇〇1 など
  let s = name;
  if (s.startsWith('渡り')) {
    const rest = s.slice(2);
    return `Skybridge ${ROOM_NAME_EN[rest] ?? rest}`;
  }
  const floorPrefix = /^(2F|1F|B1)\s*/.exec(s);
  if (floorPrefix) {
    const rest = s.slice(floorPrefix[0].length);
    const numSuffix = /(\d+)$/.exec(rest);
    if (numSuffix) {
      const base = rest.slice(0, -numSuffix[0].length).trim();
      if (ROOM_NAME_EN[base]) return `${floorPrefix[1]} ${ROOM_NAME_EN[base]} ${numSuffix[1]}`;
    }
    if (ROOM_NAME_EN[rest]) return `${floorPrefix[1]} ${ROOM_NAME_EN[rest]}`;
  }
  const numSuffix = /\s*(\d+)$/.exec(s);
  if (numSuffix) {
    const base = s.slice(0, -numSuffix[0].length).trim();
    if (ROOM_NAME_EN[base]) return `${ROOM_NAME_EN[base]} ${numSuffix[1]}`;
  }
  if (s.includes(' ')) {
    const parts = s.split(/\s+/);
    const translated = parts.map((p) => (p === '1F' || p === '2F' || p === 'B1' ? p : tRoomName(p)));
    return translated.join(' ');
  }
  return name;
}
