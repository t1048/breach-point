import type { NegotiationOutcome } from '../core/types';
import type { PowerGrid } from '../rules/Power';

/**
 * 交渉の結果を受け取るワールドの窓口。main が SWAT モード / 容疑者モードそれぞれのシステムへつなぐ。
 * どちらのモードでも「SWAT 側」「容疑者側」の意味は同じで、反映のルールは applyNegotiationOutcome が 1 か所で持つ。
 */
export interface NegotiationWorld {
  /** 建物の電源（外部の供給・配電盤・SWAT 側の約束ロック） */
  power: PowerGrid;
  /** 突入開始時の室内の消耗（siegeFatigue） */
  setFatigue(v: number): void;
  /** 交渉で解放された人質を退避済みにする（すでに退避済みなら何もしない） */
  ensureReleased(hostageId: string): void;
  /**
   * 容疑者側の居場所が SWAT 側に漏れた（SWAT モード: ミニマップ / 偵察情報、容疑者モード: 敵 SWAT のホットスポット）
   */
  leakIntel(roomIds: readonly string[]): void;
  /** 容疑者側に救急キットが渡った（容疑者モード: プレイヤー、SWAT モード: 犯人 AI） */
  giveSuspectMedkits(n: number): void;
  /** 犯人側の補強枠の追加（ドアのブービートラップ） */
  addFortifySlots(n: number): void;
  /** 交渉で経過した容疑者側の準備秒数（SWAT モードの施錠・待ち伏せ強化用） */
  addPrepBonus?(sec: number): void;
  /** SWAT が突入と同時に電気を止めるか */
  setBreachBlackout(v: boolean): void;
  /** SWAT 側が報道協定・規制線拡大（外部からの中継遮蔽）を敷いた */
  applyMediaCordon?(): void;
  /** 容疑者側が SNS 生配信で世論に訴えた（突入班の慎重化・C2 抑止） */
  applyMediaAppeal?(): void;
  /** 生存証明（容体確認）で特定された人質のいる部屋を開示する */
  revealHostageRooms?(roomIds: readonly string[]): void;
  /** 生存証明（容体確認）により突入後の人質処刑脅迫（HostageThreat）の発動を遅らせる */
  delayHostageThreat?(sec: number): void;
}

/** 反映した結果（テスト・デバッグ用。どちらのモードでも同じ outcome なら同じ値になる） */
export interface AppliedNegotiation {
  utilityOn: boolean;
  powerLockSec: number;
  fatigue: number;
  intelRoomIds: string[];
  releasedHostageIds: string[];
  suspectMedkits: number;
  fortifySlots: number;
  breachBlackout: boolean;
  mediaCordon: boolean;
  mediaAppeal: boolean;
  hostageIntelRoomIds: string[];
  hostageThreatDelaySec: number;
}

/**
 * 交渉の結果をワールドへ反映する（突入準備の開始時に 1 回）。モードによる分岐を持たない。
 * - 電源: 交渉終了時の外部の供給にそろえ、勝ち取った約束（突入開始から N 秒、SWAT 側は電源を落とせない）を仕込む
 * - 消耗: 突入開始時の値
 * - Intel: 差し入れ・聞き出し・盗聴で漏れた部屋 ＋ 生存証明で特定された人質部屋
 * - 人質: 解放済みを確実に退避させ、生存証明があれば初動処刑脅迫を抑止
 * - 装備・要塞化・メディア: 容疑者側の救急キット・補強枠・準備時間・報道規制 / 生配信効果
 */
export function applyNegotiationOutcome(outcome: NegotiationOutcome, world: NegotiationWorld): AppliedNegotiation {
  const p = world.power;
  // 約束を仕込む前に外部の供給をそろえる（約束中は止められないため）
  p.setUtility(outcome.utilityOn, outcome.utilityOn ? 'restore' : 'negotiation');
  if (outcome.powerLockSec > 0) p.armSwatLock(outcome.powerLockSec);
  const fatigue = Math.max(0, Math.min(100, outcome.fatigue));
  world.setFatigue(fatigue);
  for (const id of outcome.releasedHostageIds) world.ensureReleased(id);
  const rooms = [...new Set([...outcome.leakedIntelRoomIds, ...(outcome.bug.planted && outcome.bug.roomId ? [outcome.bug.roomId] : [])])];
  if (rooms.length > 0) world.leakIntel(rooms);
  if (outcome.suspectMedkits > 0) world.giveSuspectMedkits(outcome.suspectMedkits);
  if (outcome.fortifyBonusSlots > 0) world.addFortifySlots(outcome.fortifyBonusSlots);
  if (outcome.prepBonusSec > 0) world.addPrepBonus?.(outcome.prepBonusSec);
  const breachBlackout = outcome.breachBlackout && outcome.powerLockSec <= 0 && p.utility;
  world.setBreachBlackout(breachBlackout);
  const mediaCordon = Boolean(outcome.mediaCordon);
  const mediaAppeal = Boolean(outcome.mediaAppeal);
  const hostageRooms = [...new Set(outcome.hostageIntelRoomIds ?? [])];
  const hostageThreatDelaySec = Math.max(0, outcome.hostageThreatDelaySec ?? 0);
  if (mediaCordon) world.applyMediaCordon?.();
  if (mediaAppeal) world.applyMediaAppeal?.();
  if (hostageRooms.length > 0) world.revealHostageRooms?.(hostageRooms);
  if (hostageThreatDelaySec > 0) world.delayHostageThreat?.(hostageThreatDelaySec);
  return {
    utilityOn: p.utility,
    powerLockSec: p.swatLockSec,
    fatigue,
    intelRoomIds: rooms,
    releasedHostageIds: [...outcome.releasedHostageIds],
    suspectMedkits: outcome.suspectMedkits,
    fortifySlots: outcome.fortifyBonusSlots,
    breachBlackout,
    mediaCordon,
    mediaAppeal,
    hostageIntelRoomIds: hostageRooms,
    hostageThreatDelaySec,
  };
}
