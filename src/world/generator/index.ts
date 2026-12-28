import type { DoorDef, GeneratedMapRaw, GeneratorTemplate, MotifId, RoomDef } from '../../core/types';
import { dressWithMotif } from '../Motif';
import { applyMotifScenes } from '../MotifScenes';
import { generateAircraft } from './AircraftGenerator';
import { generateHouse } from './HouseGenerator';
import { generateModularMap } from './ModularGenerator';
import { generateSupermarket } from './SupermarketGenerator';
import { generateDowntown } from './DowntownGenerator';
import { generateCargoShip } from './CargoShipGenerator';
import { generatePassengerShip } from './PassengerShipGenerator';
import { generateHotel } from './HotelGenerator';
import { normalizeSeed } from './Rng';

export { normalizeSeed, randomSeed } from './Rng';
export type { GeneratedMapRaw } from '../../core/types';
export { FallbackInfeasibleError, verifyFallbackFeasibility } from './ModularGenerator';
export { pickStageVariant } from './StageVariant';

function isDoorExterior(d: DoorDef, rooms: readonly RoomDef[], outdoorIds: readonly string[]): boolean {
  if (/exterior/i.test(d.id)) return true;
  const dy = d.y ?? 0;
  let indoorTouches = 0;
  let outdoorTouches = 0;
  const tol = 0.45;
  for (const r of rooms) {
    if (Math.abs((r.floorY ?? 0) - dy) > 0.6) continue;
    const x0 = r.x - r.width / 2;
    const x1 = r.x + r.width / 2;
    const z0 = r.z - r.depth / 2;
    const z1 = r.z + r.depth / 2;
    if (d.x < x0 - tol || d.x > x1 + tol || d.z < z0 - tol || d.z > z1 + tol) continue;
    const minEdge = Math.min(Math.abs(d.x - x0), Math.abs(d.x - x1), Math.abs(d.z - z0), Math.abs(d.z - z1));
    if (minEdge > tol) continue;
    if (r.outdoor) outdoorTouches++;
    else indoorTouches++;
  }
  if (indoorTouches > 0 && (outdoorTouches > 0 || indoorTouches === 1)) return true;
  return outdoorIds.some((oid) => d.id.includes(`_${oid}`));
}

function countExteriorEntries(map: GeneratedMapRaw): number {
  const outdoorIds = map.rooms.filter((r) => r.outdoor).map((r) => r.id);
  let count = 0;
  for (const d of map.doors) {
    if (isDoorExterior(d, map.rooms, outdoorIds)) count++;
  }
  return count;
}

function buildReconciledSummary(map: GeneratedMapRaw): string {
  const rooms = map.rooms;
  const indoorRooms = rooms.filter((r) => !r.outdoor);
  const exteriorCount = countExteriorEntries(map);
  const multiEntry = exteriorCount >= 2;
  const variant = normalizeSeed(map.seed ?? 0) % 2;
  const hasRoom = (re: RegExp): boolean => rooms.some((r) => re.test(r.name));
  const hasId = (re: RegExp): boolean => rooms.some((r) => re.test(r.id));
  const joinZones = (zones: (string | false)[]): string => {
    const valid = zones.filter((z): z is string => Boolean(z));
    return valid.length > 0 ? valid.join('・') : '各区画';
  };

  if (map.motif === 'air_force_one') {
    const hasUpperDeck = indoorRooms.some((r) => (r.floorY ?? 0) > 4.5);
    const hasLowerDeck = indoorRooms.some((r) => (r.floorY ?? 0) < 1.5);
    const hasCockpit = hasId(/cockpit/i) || hasRoom(/操縦室/);
    const hasCargoHold = hasId(/cargo_hold/i) || hasRoom(/貨物室/);
    const hasExecOffice = hasId(/president_office/i) || hasRoom(/大統領執務室/);
    const pressCabins = rooms.filter((r) => /press_cabin/i.test(r.id) || r.name.includes('報道席'));
    const hasPressHostage = pressCabins.some((r) =>
      map.entities.some(
        (e) =>
          e.type === 'civilian' &&
          Math.abs((e.y ?? 0) - (r.floorY ?? 0)) < 0.8 &&
          Math.abs(e.x - r.x) <= r.width / 2 + 0.2 &&
          Math.abs(e.z - r.z) <= r.depth / 2 + 0.2,
      ),
    );
    const deckSummary =
      hasUpperDeck && hasLowerDeck
        ? '上部・下部デッキを備える3層構造'
        : hasUpperDeck
          ? 'メイン・上部デッキの2層構造'
          : hasLowerDeck
            ? 'メイン・下部デッキの2層構造'
            : 'メインデッキ単層';
    const entryClause = multiEntry
      ? `${exteriorCount}箇所のタラップ・ハッチから突入ルートを見極め`
      : '前方タラップの単一突入口から機内へ踏み込み';
    if (variant === 0) {
      return `駐機場でのハイジャック立てこもりから約1時間が経過した大統領専用機（${deckSummary}）。駐機場の封鎖は完了した。${entryClause}、狭い機内通路と${hasExecOffice ? '大統領執務室' : '各区画'}を順にクリアリングして搭乗者を救出せよ。`;
    }
    const upperClause = hasUpperDeck && hasCockpit ? '上部デッキの操縦室' : '前方の指揮区画';
    const lowerClause = hasLowerDeck && hasCargoHold ? 'や下部デッキの貨物室' : hasLowerDeck ? 'や下部デッキ' : '';
    const hostageClause = hasPressHostage ? '報道席の人質をはじめとする' : '';
    return `通報から約1時間、駐機場ごと包囲された大統領専用機（${deckSummary}）。${upperClause}${lowerClause}にも警戒しつつ、${hostageClause}機内の人質を全員確保せよ。`;
  }

  if (map.motif === 'supermarket') {
    const hasCold = hasRoom(/冷蔵室/);
    const hasOffice = hasRoom(/店長事務所/);
    const freezers = map.covers.filter((c) => c.prop === 'freezer_case').length;
    const lanes = map.covers.filter((c) => c.prop === 'checkout_lane').length;
    const backZones = joinZones([hasRoom(/搬入ドック/) && '搬入ドック', hasCold && '冷蔵室', hasOffice && '店長事務所', hasRoom(/在庫/) && '在庫バックヤード']);
    const laneClause = lanes > 0 ? `${lanes}列のレジ` : 'レジ帯';
    if (variant === 0) {
      return `深夜のスーパーマーケットで立てこもりが始まってから約1時間が経過した。駐車場側と裏口の包囲は完了し、まもなく電話交渉に入る。正面からは${laneClause}前の開けた射線、裏手の搬入口からは${backZones}を抜ける静かな接近になる。${exteriorCount}方向の突入路を見極め、陳列棚の通路を一本ずつ制圧せよ。`;
    }
    const freezerClause = freezers > 0 ? '横断通路の冷凍ケースと' : '';
    return `通報から約1時間、包囲が完了したスーパーマーケット事案。背の高い陳列棚が平行に並ぶ売場では${freezerClause}棚の列端が死角になる。正面の風除室か裏手の搬入ドックから踏み込み、売場から${backZones}まで確実にクリアリングせよ。`;
  }

  if (map.motif === 'cargo_ship') {
    const containers = map.covers.filter((c) => c.prop === 'container' && (c.y ?? 0) > 0.5).length;
    const cabins = indoorRooms.filter((r) => /船室|船長室/.test(r.name)).length;
    const bridgeZones = joinZones([hasRoom(/操舵室/) && '操舵室', hasRoom(/海図室/) && '海図室', hasRoom(/通信室/) && '通信室']);
    const cargoClause = containers > 0 ? `コンテナ${containers}基が並ぶ貨物甲板` : '貨物甲板';
    if (variant === 0) {
      return `岸壁に係留された貨物船で立てこもりが始まってから約1時間が経過した。岸壁の封鎖は完了し、まもなく電話交渉に入る。タラップから${cargoClause}へ上がり、甲板階の水密扉か両舷の外階段から居住区の側廊へ回り込んで挟撃せよ。最上層の${bridgeZones}まで3層の船内を順にクリアリングすること。`;
    }
    const cabinClause = cabins > 0 ? `${cabins}室の船室が並ぶ` : '';
    return `通報から約1時間、包囲が完了した貨物船事案。${cabinClause}居住区の中央通路は狭く、水密扉の向こうは死角が多い。両舷の側廊から同時に踏み込み、船内階段を上がって${bridgeZones}を制圧し、乗組員を全員確保せよ。`;
  }

  if (map.motif === 'ferry') {
    const guestZones = joinZones([
      hasRoom(/ロビー/) && 'ロビー',
      hasRoom(/客席ラウンジ/) && '客席ラウンジ',
      hasRoom(/売店/) && '売店',
      hasRoom(/船室/) && '船室',
    ]);
    const crewZones = joinZones([
      hasRoom(/機関室/) && '機関室',
      hasRoom(/機関制御室/) && '機関制御室',
      hasRoom(/厨房/) && '厨房',
      hasRoom(/船員室/) && '船員室',
    ]);
    if (variant === 0) {
      return `岸壁に接岸中の客船で立てこもりが始まってから約1時間が経過した。埠頭の封鎖は完了し、まもなく電話交渉に入る。タラップから${guestZones}へ踏み込み、関係者立入禁止の扉の奥にある${crewZones}まで順にクリアリングして乗客と乗組員を確保せよ。`;
    }
    return `通報から約1時間、包囲が完了した客船事案。見通しの良い${guestZones}と、鋼板と配管が入り組む${crewZones}で交戦距離が大きく変わる。客用と従業員用の双方の階段を押さえつつ、全デッキを制圧せよ。`;
  }

  if (map.motif === 'cruise_liner') {
    const guestZones = joinZones([
      hasRoom(/吹き抜けの大広間/) && '吹き抜けの大広間',
      hasRoom(/劇場ラウンジ/) && '劇場ラウンジ',
      hasRoom(/レストラン/) && 'レストラン',
      hasRoom(/カジノ/) && 'カジノ',
      hasRoom(/スイート/) && 'スイート',
    ]);
    const crewZones = joinZones([
      hasRoom(/機関室/) && '機関室',
      hasRoom(/発電機室/) && '発電機室',
      hasRoom(/洗濯室/) && '洗濯室',
      hasRoom(/厨房/) && '厨房',
      hasRoom(/船員通路/) && '船員通路',
    ]);
    if (variant === 0) {
      return `埠頭に係留中の豪華客船が占拠されてから約1時間が経過した。岸壁の包囲は完了し、まもなく電話交渉に入る。${guestZones}の広い射線と上階からの撃ち下ろしに警戒しつつ、裏手の${crewZones}まで制圧して乗客を全員救出せよ。`;
    }
    return `通報から約1時間、包囲が完了した豪華客船事案。大理石と深紅の絨毯が広がる${guestZones}から、鋼板で仕切られた${crewZones}まで3層にわたり区画が連なる。表と裏の動線を見極め、確実に制圧せよ。`;
  }

  if (map.motif === 'hotel') {
    const guestZones = joinZones([
      hasRoom(/ロビー/) && 'ロビー',
      hasRoom(/宴会場/) && '宴会場',
      hasRoom(/バー/) && 'バー',
      hasRoom(/客室|スイートルーム/) && '客室階',
    ]);
    const backZones = joinZones([
      hasRoom(/厨房/) && '厨房',
      hasRoom(/リネン室/) && 'リネン室',
      hasRoom(/機械室/) && '機械室',
      hasRoom(/搬入口/) && '搬入口',
    ]);
    if (variant === 0) {
      return `都市部のホテルで立てこもりが始まってから約1時間が経過した。周辺の封鎖は完了し、まもなく電話交渉に入る。${guestZones}の表の動線と、${backZones}を抜ける従業員側の動線を見極め、宿泊客と従業員を救出せよ。`;
    }
    return `通報から約1時間、包囲が完了したホテル事案。暖色の木と絨毯の${guestZones}では広い射線と客室扉の死角に、裏手の${backZones}では狭い通路での近距離戦に警戒して制圧せよ。`;
  }

  const hasBasement = indoorRooms.some((r) => (r.floorY ?? 0) < -0.5);
  const hasUpper = indoorRooms.some((r) => (r.floorY ?? 0) > 1.5);
  const hasMultiFloor = hasBasement || hasUpper;
  const hasThirdFloor = indoorRooms.some((r) => (r.floorY ?? 0) > 4.5);
  const storyDesc =
    hasBasement && hasUpper
      ? '地下を含む3層構造'
      : hasThirdFloor
        ? '地上3階建て'
        : hasUpper
          ? '二階建て'
          : hasBasement
            ? '地下階を備える構成'
            : '平屋';
  const approachRoom =
    rooms.find((r) => r.outdoor && /(front_approach|approach|porch)/i.test(r.id)) ??
    rooms.find((r) => r.outdoor);
  const approachName = approachRoom ? approachRoom.name.replace(/\d+$/, '') : '正面アプローチ';
  const entryFrom = multiEntry ? `${exteriorCount}箇所の屋外突入口から` : `${approachName}の単一突入口から`;
  const entryVerb = multiEntry ? `${exteriorCount}つの突入ルートを見極めて` : `${approachName}から踏み込み`;

  switch (map.motif) {
    case 'hospital': {
      const hasPharmacy = hasRoom(/薬品庫|麻薬保管庫/);
      const zones = joinZones([
        hasRoom(/メインホール|待合ホール|面会ラウンジ/) && 'ホール',
        hasRoom(/ナースステーション|診察室|検査室|薬局|医局/) && 'ナースステーション',
        hasRoom(/病室|回復室/) && '病室',
        hasRoom(/処置室/) && '処置室',
        hasPharmacy && '薬品庫',
      ]);
      if (variant === 0) {
        return `立てこもり発生から約1時間が経過した${storyDesc}の病院棟。包囲は完了し、まもなく電話交渉に入る。${entryVerb}、${zones}の順でクリアリングして人質を確保せよ。`;
      }
      return `通報から約1時間、包囲が完了した病院での立てこもり事案（${storyDesc}）。${entryFrom}進入し、蛍光灯下の死角と${hasPharmacy ? '薬品庫周辺' : '各病区画'}に警戒しつつ制圧せよ。`;
    }
    case 'clubhouse': {
      const hasWineCellar = hasRoom(/ワインセラー/);
      const hasTerrace = hasRoom(/テラス|中庭/);
      const zones = joinZones([
        hasRoom(/ラウンジ/) && 'ラウンジ',
        hasRoom(/個室/) && '個室',
        hasWineCellar && 'ワインセラー',
        hasTerrace && 'テラス',
      ]);
      if (variant === 0) {
        return `包囲開始から約1時間が経過した${storyDesc}のクラブハウス。武装グループは内部に立てこもったまま、呼びかけに応じ始めたところだ。${entryFrom}突入し、${zones}の死角を制圧せよ。`;
      }
      const cellarClause = hasWineCellar ? '地下のワインセラーや' : '';
      const terraceClause = hasTerrace ? 'テラス側の動線と' : '';
      return `通報から約1時間、包囲が完了したクラブハウス事案（${storyDesc}）。${cellarClause}${terraceClause}暗いウッドパネルの奥を警戒し、${multiEntry ? `${exteriorCount}方向から` : '正面から'}制圧を完了させよ。`;
    }
    case 'bank': {
      const hasVault = hasRoom(/金庫室|貸金庫室/);
      const hasVaultVestibule = hasRoom(/金庫前室/);
      const hasTeller = hasRoom(/窓口|融資相談室|渉外課|為替課/);
      const zones = joinZones([
        hasTeller && '窓口ホール',
        hasRoom(/後方事務|現金精査室|書庫/) && '後方事務',
        hasRoom(/役員室|支店長室/) && '役員室',
        hasVaultVestibule && '金庫前室',
        hasVault && '金庫室',
      ]);
      if (variant === 0) {
        return `占拠発生から約1時間が経過した${storyDesc}の銀行店舗。容疑者らは人質を盾に立てこもっている。${entryFrom}進入し、${zones}を順に制圧せよ。`;
      }
      const vaultClause = hasVault ? '金庫室周辺の遮蔽と' : '';
      const tellerClause = hasTeller ? '大理石の窓口カウンター裏' : '館内の要所';
      return `通報から約1時間、包囲が完了した銀行事案（${storyDesc}）。${vaultClause}${tellerClause}を警戒しつつ、${entryFrom}段階的に制圧を進めよ。`;
    }
    case 'downtown': {
      const hasVault = hasRoom(/金庫室|貸金庫室/);
      const zones = joinZones([
        hasRoom(/店舗ロビー|窓口|1階店舗/) && '1階の店舗窓口',
        hasRoom(/貸事務所|法律事務所|テナント事務所/) && '上階のテナント',
        hasRoom(/住居/) && '住居階',
        hasVault && '金庫室',
      ]);
      if (variant === 0) {
        return `繁華街のレンガ造りビル「メリディアン信託」の籠城から約1時間が経過した（${storyDesc}）。通りは警察車両で封鎖済み。${entryFrom}進入し、${zones}を順に制圧せよ。`;
      }
      return `通報から約1時間、夜の市街地で睨み合いが続く雑居ビル事案（${storyDesc}）。ショーウィンドウ越しの射線と階段の上からの待ち伏せに警戒し、${entryFrom}階ごとに制圧を進めよ。`;
    }
    case 'office': {
      const zones = joinZones([
        hasRoom(/執務室|営業部|企画部|開発室|経理部/) && '執務室',
        hasRoom(/ミーティング|会議室|応接室/) && 'ミーティング区画',
        hasRoom(/サーバ室|印刷室|給湯室/) && 'サーバ室',
        hasRoom(/資料庫|機密書庫/) && '資料庫',
        hasRoom(/屋上テラス/) && '屋上テラス',
      ]);
      if (variant === 0) {
        return `立てこもり発生から約1時間のオフィス区画（${storyDesc}）。包囲は完了し、まもなく電話交渉に入る。${entryFrom}突入し、${zones}を確実にクリアリングせよ。`;
      }
      const stairClause = hasMultiFloor ? '階段の上下と' : '';
      return `通報から約1時間、包囲が完了した${storyDesc}のテナントオフィス。${stairClause}長廊下・デスクの陰に潜む容疑者に警戒し、${multiEntry ? `${exteriorCount}箇所の突入口で包囲を狭めて` : `${approachName}から押し込んで`}人質を救出せよ。`;
    }
    case 'warehouse': {
      const hasHazmat = hasRoom(/危険物庫/);
      const zones = joinZones([
        hasRoom(/荷捌き/) && '荷捌き場',
        hasRoom(/保管区画/) && '保管区画',
        hasHazmat && '危険物庫',
        hasRoom(/^ヤード\d*$/) && 'ヤード',
      ]);
      if (variant === 0) {
        return `包囲から約1時間が経過した${storyDesc}の港湾倉庫。武装グループが機材とラックの陰に陣取っている。${entryVerb}、${zones}を順に制圧せよ。`;
      }
      const hazmatClause = hasHazmat ? '危険物庫周辺の遮蔽にも' : '通路の交差射線に';
      return `通報から約1時間、包囲が完了した倉庫籠城事案（${storyDesc}）。高い金属ラックとコンテナの死角、${hazmatClause}注意し、${entryFrom}制圧せよ。`;
    }
    case 'embassy': {
      const hasComms = hasRoom(/暗号通信室|警備指令室/);
      const hasAmbassador = hasRoom(/大使執務室|公使室|参事官室/);
      const zones = joinZones([
        hasRoom(/レセプション/) && 'レセプションホール',
        hasRoom(/領事窓口|待合ラウンジ/) && '領事窓口',
        hasAmbassador && '大使執務室',
        hasComms && '暗号通信室',
        hasRoom(/機密保管庫|公文書庫/) && '機密保管庫',
        hasRoom(/中庭/) && '中庭',
      ]);
      if (variant === 0) {
        return `武装組織による大使館占拠から約1時間（${storyDesc}）。敷地の包囲は完了し、まもなく電話交渉に入る。${entryFrom}展開し、${zones}の職員を保護せよ。`;
      }
      const stairClause = hasMultiFloor ? '館内階段の上下と' : '';
      const keyClause = hasComms && hasAmbassador ? '暗号通信室・大使執務室' : hasAmbassador ? '大使執務室' : hasComms ? '暗号通信室' : '各区画';
      return `通報から約1時間、包囲が完了した${storyDesc}の大使館複合施設。${stairClause}${keyClause}の死角を警戒し、${multiEntry ? `${exteriorCount}つの突入ルートで連係して` : `${approachName}から`}制圧を完了せよ。`;
    }
    case 'japanese_house': {
      const hasEngawa = hasRoom(/縁側/);
      const zones = joinZones([
        hasRoom(/座敷/) && '畳の座敷',
        hasRoom(/台所/) && '台所',
        hasRoom(/寝室/) && '寝室',
        hasEngawa && '縁側',
        hasRoom(/納戸/) && '納戸',
      ]);
      if (variant === 0) {
        return `包囲開始から約1時間が経過した${storyDesc}の和風民家。立てこもり犯に対し、${entryFrom}突入し、${zones}を順に制圧せよ。`;
      }
      const stairClause = hasMultiFloor ? '木の階段の上下と' : '';
      const engawaClause = hasEngawa ? '縁側越しの視線と' : '';
      return `通報から約1時間、包囲が完了した${storyDesc}の日本家屋。${stairClause}${engawaClause}漆喰壁の死角に警戒し、${multiEntry ? `${exteriorCount}箇所の出入口から` : `${approachName}から`}押し込め。`;
    }
    case 'diner': {
      const hasCooler = hasRoom(/保冷庫/);
      const zones = joinZones([
        hasRoom(/メインダイニング|客席フロア/) && '客席フロア',
        hasRoom(/厨房|仕込み場/) && '厨房',
        hasCooler && '保冷庫',
        hasRoom(/店長室/) && '店長室',
        hasRoom(/テラス席/) && 'テラス席',
      ]);
      if (variant === 0) {
        return `深夜営業のレストランで立てこもりが始まってから約1時間が経過した（${storyDesc}）。包囲は完了し、まもなく電話交渉に入る。${entryVerb}、${zones}を順にクリアリングして従業員と客を確保せよ。`;
      }
      const coolerClause = hasCooler ? '奥の保冷庫と' : '';
      return `通報から約1時間、包囲が完了したレストラン事案（${storyDesc}）。背の高いボックス席越しの視線と、${coolerClause}ステンレス調理台が並ぶ厨房の死角に警戒し、${entryFrom}制圧せよ。`;
    }
    case 'datacenter': {
      const hasUps = hasRoom(/電源室/);
      const hasNoc = hasRoom(/監視室/);
      const zones = joinZones([
        hasRoom(/サーバーホール|サーバー室/) && 'サーバー室',
        hasRoom(/ラック区画/) && 'ラック区画',
        hasNoc && '監視室',
        hasRoom(/冷却機械室/) && '冷却機械室',
        hasUps && '電源室',
      ]);
      if (variant === 0) {
        return `郊外のデータセンター占拠から約1時間が経過した（${storyDesc}）。容疑者らは非常電源の下で立てこもっている。${entryFrom}進入し、${zones}のラック通路を一本ずつ制圧せよ。`;
      }
      const keyClause = hasNoc && hasUps ? '監視室・電源室' : hasNoc ? '監視室' : hasUps ? '電源室' : '各区画';
      return `通報から約1時間、包囲が完了したデータセンター事案（${storyDesc}）。背の高いサーバーラックの列端と${keyClause}の死角を警戒し、${multiEntry ? `${exteriorCount}方向から` : `${approachName}から`}区画ごとに制圧せよ。`;
    }
    case 'motel': {
      const guestRooms = rooms.filter((r) => /客室|ゲストルーム|ツインルーム|角部屋|シングルルーム/.test(r.name) && !/廊下|階段|バス/.test(r.name)).length;
      const roomClause = guestRooms >= 2 ? `${guestRooms}室の客室` : '客室';
      const zones = joinZones([
        hasRoom(/フロントロビー/) && 'フロントロビー',
        hasRoom(/客室廊下/) && '客室廊下',
        guestRooms > 0 && roomClause,
        hasRoom(/リネン室/) && 'リネン室',
      ]);
      if (variant === 0) {
        return `幹線道路沿いのモーテルで籠城が始まってから約1時間が経過した（${storyDesc}）。封鎖は完了し、まもなく電話交渉に入る。${entryVerb}、${zones}を一室ずつクリアリングして宿泊客を確保せよ。`;
      }
      return `通報から約1時間、包囲が完了したモーテル事案（${storyDesc}）。同じ造りの${roomClause}が続く廊下で、扉の向こうと角部屋からの飛び出しに警戒し、${entryFrom}一室ずつ制圧せよ。`;
    }
    case 'museum': {
      const hasVault = hasRoom(/収蔵庫/);
      const zones = joinZones([
        hasRoom(/メインギャラリー/) && 'メインギャラリー',
        hasRoom(/展示室/) && '展示室',
        hasRoom(/回廊/) && '回廊',
        hasVault && '収蔵庫',
        hasRoom(/修復室|学芸員室/) && '学芸区画',
      ]);
      if (variant === 0) {
        return `閉館後の美術館で立てこもりが始まってから約1時間が経過した（${storyDesc}）。${entryVerb}、展示ケースと仮設壁を遮蔽にしながら${zones}を順に制圧せよ。`;
      }
      const vaultClause = hasVault ? '奥の収蔵庫の暗がりと' : '';
      return `通報から約1時間、包囲が完了した美術館事案（${storyDesc}）。見通しの良いギャラリーの遠い射線と、${vaultClause}仮設壁の裏に警戒し、${entryFrom}制圧せよ。`;
    }
    case 'biolab': {
      const hasStore = hasRoom(/検体保管庫|低温保管庫/);
      const zones = joinZones([
        hasRoom(/メイン実験ホール/) && '実験ホール',
        hasRoom(/実験室|分析室|培養室|遺伝子解析室/) && '実験室',
        hasRoom(/クリーンルーム/) && 'クリーンルーム',
        hasStore && '検体保管庫',
        hasRoom(/機械室|滅菌室|排気設備室/) && '機械室',
      ]);
      if (variant === 0) {
        return `民間の研究施設が占拠され、隔離包囲から約1時間が経過した（${storyDesc}）。${entryVerb}、実験台とドラフトチャンバーが密集する${zones}を一室ずつクリアリングして研究員を救出せよ。`;
      }
      const storeClause = hasStore ? '検体保管庫の奥や' : '';
      return `通報から約1時間、隔離包囲が完了した研究所事案（${storyDesc}）。島型実験台が作る死角と${storeClause}排気装置の陰での近距離交戦に備え、${entryFrom}制圧せよ。`;
    }
    case 'university': {
      const hasLibrary = hasRoom(/図書室/);
      const zones = joinZones([
        hasRoom(/講義室|大講義室|演習室/) && '講義室',
        hasRoom(/研究室|教授室|ゼミ室/) && '研究室',
        hasLibrary && '図書室',
        hasRoom(/学生ラウンジ|講堂ロビー|談話ホール/) && '学生ラウンジ',
        hasRoom(/事務室/) && '事務室',
      ]);
      if (variant === 0) {
        return `大学の講義棟が占拠され、キャンパス封鎖から約1時間が経過した（${storyDesc}）。包囲は完了し、まもなく電話交渉に入る。${entryVerb}、${zones}を順にクリアリングして学生と教職員を救出せよ。`;
      }
      const libClause = hasLibrary ? '図書室の書架の陰と' : '';
      return `通報から約1時間、包囲が完了した大学校舎の立てこもり事案（${storyDesc}）。長い校舎廊下の射線と${libClause}各室の死角に警戒し、${entryFrom}制圧せよ。`;
    }
    case 'residence':
    default: {
      const zones = joinZones([
        hasRoom(/リビング|LDK|ダイニング/) && 'リビング',
        hasRoom(/寝室/) && '寝室',
        hasRoom(/ガレージ/) && 'ガレージ',
        hasRoom(/中庭/) && '中庭',
        hasRoom(/テラス|バルコニー/) && 'テラス',
      ]);
      if (variant === 0) {
        return `住宅街の一角で籠城発生から約1時間が経過した${storyDesc}の民家。周囲の封鎖は完了し、まもなく電話交渉に入る。${entryVerb}、${zones}を順にクリアリングせよ。`;
      }
      const stairClause = hasMultiFloor ? '階段の上下や' : '';
      return `通報から約1時間、包囲が完了した${storyDesc}の一般住宅。${stairClause}外窓と家具の死角に注意し、${entryFrom}各室を制圧せよ。`;
    }
  }
}

/**
 * 生成済みマップの実在部屋・階層・屋外突入口・人質配置と整合するようブリーフィング要約文を再構成する。
 */
export function reconcileBriefingSummary<T extends GeneratedMapRaw>(map: T): T {
  if (!map.briefing) return map;
  return {
    ...map,
    briefing: {
      ...map.briefing,
      summary: buildReconciledSummary(map),
    },
  };
}

/**
 * 生成テンプレートの type に応じて間取りを生成する（結果は MapData 互換の生オブジェクト。呼び出し側で validateMap する）。
 * seed は有限数値なら何でもよく、冒頭で uint32 に正規化する（出力 seed も正規化後の値）。
 * type "modular" / "aircraft" は doors.json の扉リーフ高 doorLeafHeight（>= 2.05m）が必須。
 * 新しい建物タイプ（ガソリンスタンド等）はここに分岐を追加する。
 */
export function generateMap(
  template: GeneratorTemplate,
  seed: number,
  mapId: string,
  doorLeafHeight?: number,
  motifId?: MotifId,
): GeneratedMapRaw {
  const normSeed = normalizeSeed(seed);
  if (template.type === 'aircraft') {
    if (doorLeafHeight === undefined) {
      throw new Error(`[generator:${template.id}] type "aircraft" の生成には doors.json の扉高 (doorLeafHeight) が必要です`);
    }
    return reconcileBriefingSummary(generateAircraft(template, normSeed, mapId, doorLeafHeight));
  }
  if (template.type === 'supermarket') {
    if (doorLeafHeight === undefined) {
      throw new Error(`[generator:${template.id}] type "supermarket" の生成には doors.json の扉高 (doorLeafHeight) が必要です`);
    }
    return reconcileBriefingSummary(generateSupermarket(template, normSeed, mapId, doorLeafHeight));
  }
  if (template.type === 'downtown') {
    if (doorLeafHeight === undefined) {
      throw new Error(`[generator:${template.id}] type "downtown" の生成には doors.json の扉高 (doorLeafHeight) が必要です`);
    }
    return reconcileBriefingSummary(generateDowntown(template, normSeed, mapId, doorLeafHeight));
  }
  if (template.type === 'cargo_ship') {
    if (doorLeafHeight === undefined) {
      throw new Error(`[generator:${template.id}] type "cargo_ship" の生成には doors.json の扉高 (doorLeafHeight) が必要です`);
    }
    return reconcileBriefingSummary(generateCargoShip(template, normSeed, mapId, doorLeafHeight));
  }
  if (template.type === 'passenger_ship') {
    if (doorLeafHeight === undefined) {
      throw new Error(`[generator:${template.id}] type "passenger_ship" の生成には doors.json の扉高 (doorLeafHeight) が必要です`);
    }
    return reconcileBriefingSummary(generatePassengerShip(template, normSeed, mapId, doorLeafHeight));
  }
  if (template.type === 'hotel') {
    if (doorLeafHeight === undefined) {
      throw new Error(`[generator:${template.id}] type "hotel" の生成には doors.json の扉高 (doorLeafHeight) が必要です`);
    }
    return reconcileBriefingSummary(generateHotel(template, normSeed, mapId, doorLeafHeight));
  }
  const raw = (() => {
    switch (template.type) {
      case 'house':
        return generateHouse(template, normSeed, mapId);
      case 'modular':
        if (doorLeafHeight === undefined) {
          throw new Error(`[generator:${template.id}] type "modular" の生成には doors.json の扉高 (doorLeafHeight) が必要です`);
        }
        return generateModularMap(template, normSeed, mapId, doorLeafHeight, motifId);
    }
  })();
  // 座標・扉・スポーンは生成器のまま。見た目のモチーフと、後付けの小道具・吹き抜けを足す。
  return reconcileBriefingSummary(applyMotifScenes(dressWithMotif(raw, normSeed, motifId)));
}
