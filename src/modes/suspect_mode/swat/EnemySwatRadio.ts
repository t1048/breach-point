import { isEn, tRoomName } from '../../../core/i18n';

/** 字幕（日本語）と、speechSynthesis が読む英語の組。 */
export type RadioLine = readonly [ja: string, en: string];

const lastIndex = new Map<readonly RadioLine[], number>();
/** プール → 番号、選んだ文 → 出どころのプール番号（言い回しが違っても「同じ種類の台詞」と分かるように） */
const poolIds = new Map<readonly RadioLine[], number>();
const textGroup = new Map<string, number>();

/**
 * 無線の重複判定に使う「台詞の種類」のキー。pickRadio で選んだ文はプール単位（言い回し違いも同じ種類）、
 * それ以外（名前入りの動的な文など）は文そのもの。
 */
export function radioGroupKey(text: string): string {
  const g = textGroup.get(text);
  return g !== undefined ? `pool#${g}` : `text:${text}`;
}

/**
 * プールから 1 文を選ぶ。同じプールで直前と同じ文は続けて出さない。
 * `vars` があるときは `{name}` を置き換える。プールの配列そのものを記憶するので、毎回新しい配列を渡さない。
 */
export function pickRadio(pool: readonly RadioLine[], vars?: Readonly<Record<string, string>>): RadioLine {
  const n = pool.length;
  if (n === 0) throw new Error('empty radio pool');
  let idx = 0;
  if (n > 1) {
    const prev = lastIndex.get(pool);
    idx = Math.floor(Math.random() * n);
    if (idx === prev) idx = (idx + 1) % n;
    lastIndex.set(pool, idx);
  }
  const line = pool[idx]!;
  if (!vars) {
    let pid = poolIds.get(pool);
    if (pid === undefined) {
      pid = poolIds.size;
      poolIds.set(pool, pid);
    }
    textGroup.set(line[0], pid);
    return line;
  }
  const apply = (s: string) => s.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? '');
  return [apply(line[0]), apply(line[1])];
}

/** 英語読み上げ用の部屋名。日本語 UI では日本語を TTS に渡さない。 */
export function voiceRoom(name: string): string {
  return isEn() ? tRoomName(name) : 'Room';
}

export function roomClearLine(roomName: string, anotherDoor: boolean): RadioLine {
  return pickRadio(anotherDoor ? ROOM_CLEAR_EXIT : ROOM_CLEAR, {
    room: roomName,
    roomEn: voiceRoom(roomName),
  });
}

export function contactInRoom(roomName: string): RadioLine {
  return pickRadio(CONTACT_ROOM, { room: roomName, roomEn: voiceRoom(roomName) });
}

export function manDownLine(who: string): RadioLine {
  return pickRadio(MAN_DOWN, { who });
}

export function flankLine(pin: string, flank: string): RadioLine {
  return pickRadio(FLANK, { pin, flank });
}

export function cellSetLine(cell: string, dirJa: string, dirEn: string): RadioLine {
  return pickRadio(CELL_SET, { cell, dirJa, dirEn });
}

export function dugInGasLine(roomName: string): RadioLine {
  return pickRadio(DUG_IN_GAS, { room: roomName, roomEn: voiceRoom(roomName) });
}

export const BREACH_COUNTDOWN: RadioLine = [
  '全班配置完了。3、2、1、ブリーチ！',
  'All teams set. 3, 2, 1, breach!',
];

const ASSAULT_GO: readonly RadioLine[] = [
  ['全隊、突入開始。容疑者は武装している、注意しろ。', 'All teams, go. Suspect is armed.'],
  ['エントリーチーム、突入しろ。武装している。', 'Entry team, go. He is armed.'],
  ['全隊、ゴー。突入だ。容疑者は武装している。', 'All teams, go go go. Make entry. Armed suspect.'],
];

const STACK_SPLIT: readonly RadioLine[] = [
  ['全班、各入口へ展開してスタックしろ。', 'All teams, split up and stack on your entries.'],
  ['各班、担当の入口にスタック。', 'Each team, stack on your entry.'],
  ['入口を分けろ。スタックして待機。', 'Split the entries. Stack up and hold.'],
];

const STACK_FRONT: readonly RadioLine[] = [
  ['全班、正面ドア前にスタックしろ。', 'All teams, stack up on the front entry.'],
  ['正面入口にスタック。', 'Stack on the front entry.'],
  ['全員、正面にスタックして突入準備。', 'All teams, stack on the front. Ready for entry.'],
];

const CELL_SET: readonly RadioLine[] = [
  ['{cell}班、{dirJa}配置完了。', '{cell}, stacked on the {dirEn}.'],
  ['{cell}、{dirJa}にスタック完了。', '{cell} is stacked at the {dirEn}.'],
  ['{cell}班、{dirJa}で配置についた。突入準備よし。', '{cell}, set on the {dirEn}. Ready for entry.'],
];

export const ENTRY_COORD_POOLS: readonly (readonly RadioLine[])[] = [
  ASSAULT_GO,
  STACK_SPLIT,
  STACK_FRONT,
  CELL_SET,
];

export const FLANK: readonly RadioLine[] = [
  ['{pin}は正面を釘付けにしろ。{flank}は回り込め。', '{pin}, pin the front. {flank}, flank around.'],
  ['正面は{pin}が押さえる。{flank}は裏へ回り込め。', '{pin} pins the front. {flank}, get behind him.'],
  ['{pin}が釘付け。{flank}は別ルートで挟撃しろ。', '{pin} is pinning. {flank}, take the flank.'],
];

const CONTACT: readonly RadioLine[] = [
  ['接触！武装した容疑者だ！', 'Contact! Armed suspect!'],
  ['容疑者を確認、交戦する！', 'Suspect spotted, engaging!'],
  ['こちら接触。対象は武装している！', 'Contact, contact! He is armed!'],
];

const CONTACT_ROOM: readonly RadioLine[] = [
  ['接触！{room}に武装した容疑者！', 'Contact! Armed suspect in {roomEn}!'],
  ['{room}で容疑者を確認。交戦する！', 'Suspect spotted in {roomEn}. Engaging!'],
  ['こちら{room}、接触！', 'Contact in {roomEn}!'],
];

const RELOAD: readonly RadioLine[] = [
  ['リロード中、カバーを頼む！', 'Reloading! Cover me!'],
  ['マガジン交換！射線を頼む！', 'Changing mags! Cover!'],
  ['弾を込める。カバーしてくれ！', 'Reloading. I need cover!'],
];

const FLASH: readonly RadioLine[] = [
  ['フラッシュバン、投下！', 'Flashbang out!'],
  ['閃光弾を投げた！', 'Flashbang deployed!'],
  ['バンを入れた。目を守れ！', 'Bang out! Avert your eyes!'],
];

const GAS: readonly RadioLine[] = [
  ['CSガス、投下！', 'Deploying CS gas!'],
  ['催涙ガスを投入する！', 'CS gas out!'],
  ['ガスを入れる。マスクを確認しろ！', 'Gas deployed! Check your masks!'],
];

const ROOM_CLEAR: readonly RadioLine[] = [
  ['{room}、クリア！', '{roomEn}, clear!'],
  ['{room}、異常なし！', '{roomEn} is clear!'],
  ['{room}を確保した！', '{roomEn} secure!'],
];

const ROOM_CLEAR_EXIT: readonly RadioLine[] = [
  ['{room}、クリア！別のドアがある。', '{roomEn}, clear! Another door.'],
  ['{room}、クリア！未確認の出口あり。', '{roomEn} is clear. Another door.'],
  ['{room}を確保。別扉に注意。', '{roomEn} secure. Watch the other door.'],
];

const MAN_DOWN: readonly RadioLine[] = [
  ['{who}が負傷ダウン！', '{who} is down!'],
  ['オフィサーダウン！{who}が被弾！', 'Officer down! {who} is hit!'],
  ['{who}が倒れた！援護しろ！', '{who} is down! Cover him!'],
];

export const BREACH_CALL: readonly RadioLine[] = [
  ['ブリーチ！', 'Breaching!'],
  ['ドアを破る！', 'Breaching the door!'],
  ['ブリーチする、下がれ！', 'Breach! Stand clear!'],
];

export const C2_PLANT: readonly RadioLine[] = [
  ['爆薬を設置する！退避しろ！', 'Charge is set! Stand clear!'],
  ['C2を付けた。下がれ！', 'Planting the charge! Get back!'],
];

export const C2_DETONATE: readonly RadioLine[] = [
  ['起爆！突入しろ！', 'Breach! Move in!'],
  ['爆破した！ゴー、ゴー！', 'Breach! Go, go, go!'],
];

export const CHALLENGE_CALL: readonly RadioLine[] = [
  ['容疑者を確認。まだ撃つな、投降を勧告する！', 'Suspect spotted. Hold fire, calling for compliance!'],
  ['対象を視認。武器を捨てるよう命じている！', 'Eyes on suspect. Ordering him to drop the weapon!'],
  ['容疑者発見。投降を呼びかけ中、カバーしろ！', 'Suspect in sight. Calling him out, cover me!'],
];

export const CEASE_FIRE_SURRENDER: readonly RadioLine[] = [
  ['撃つな！両手を上げている！', 'Cease fire! Hands are up!'],
  ['射撃中止！投降するぞ、カバーしろ！', 'Hold your fire! He is surrendering, keep him covered!'],
  ['撃つな、従う気がある！そのまま動くな！', 'Hold fire, he is complying! Do not move!'],
];

export const CHALLENGE_LESS_LETHAL: readonly RadioLine[] = [
  ['従わない！非致死で無力化して確保する！', 'Non-compliant! Deploying less-lethal to subdue!'],
  ['武器を捨てない！ペッパーで制圧しろ！', 'Refusing to comply! Hit him with less-lethal!'],
];

export const ARREST_PLAYER: readonly RadioLine[] = [
  ['投降完了を確認。確保に向かう！', 'Suspect is surrendering. Moving in to cuff!'],
  ['動くな、手錠をかける！援護を頼む！', 'Stay down, moving to arrest! Cover me!'],
];

export const LESS_LETHAL: readonly RadioLine[] = [
  ['射線に人がいる。非致死で行く！', 'No shot. Deploying less-lethal!'],
  ['人質に注意！ペッパーボールで制圧する！', 'Hostage in the line. Pepperball only!'],
  ['実弾は撃つな。非致死弾を使う！', 'Hold live rounds. Less-lethal out!'],
];

export const RESTRAIN_GO: readonly RadioLine[] = [
  ['容疑者が投降した。拘束に向かう、援護しろ。', 'Suspect surrendering, moving to restrain. Cover me.'],
  ['投降を確認。手錠をかけに行く。周囲を見ていてくれ。', 'He is giving up. Moving to restrain him. Watch my back.'],
  ['一人投降した。拘束する、援護を頼む。', 'One suspect on his knees. Moving to restrain. Cover.'],
];

export const RESTRAIN_FAKE: readonly RadioLine[] = [
  ['投降は偽装だ！武器を持っている！', 'It was a fake surrender! He has a weapon!'],
  ['撃たれた！偽装投降だ！', 'Shots! He faked it!'],
];

export const RESTRAIN_DONE: readonly RadioLine[] = [
  ['拘束した。次へ進む。', 'Suspect cuffed. Moving on.'],
  ['容疑者を拘束。クリア、続行する。', 'He is in cuffs. Continuing the sweep.'],
];

export const HOT_SPOT_DOOR: readonly RadioLine[] = [
  ['ドアの隙間から撃たれた！あの隙間は覗くな！', 'Shot through the door gap! Do not peek it!'],
  ['{room}のドアだ！隙間から撃ってくる、気を付けろ！', 'Shooter behind the {roomEn} door! He is firing through the gap!'],
];
export const HOT_SPOT_STAIR: readonly RadioLine[] = [
  ['階段の上から撃たれた！階段は盾が先頭だ！', 'Shot from the stairwell! Shield leads on the stairs!'],
  ['階段室に潜んでいる！直接上るな！', 'He is in the stairwell! Do not climb blind!'],
];
export const HOT_SPOT_WINDOW: readonly RadioLine[] = [
  ['窓口から撃たれた！あそこに潜んでいる！', 'Shot through the window opening! He is right there!'],
  ['室内の窓口だ！狙われている、覗くな！', 'Pass-through window! He is covering it!'],
];
export const HOT_SPOT_OPEN: readonly RadioLine[] = [
  ['見えない位置から撃たれた！{room}だ、警戒しろ！', 'Shot from an angle we cannot see! {roomEn}, watch it!'],
];
export const HOT_PREAIM: readonly RadioLine[] = [
  ['隙間に照準を合わせたまま進め！', 'Keep your sights on the gap as you move!'],
  ['パイを切って進む。隙間から目を離すな。', 'Slice the pie. Eyes on the gap.'],
];
export const HOT_SUPPRESS: readonly RadioLine[] = [
  ['制圧射撃！ドアの隙間を撃ち込め！', 'Suppressing fire on the gap!'],
  ['隙間に撃ち込んで頭を下げさせろ！', 'Hammer the gap. Keep his head down!'],
];
export const HOT_SHIELD: readonly RadioLine[] = [
  ['盾が先頭、全員その後ろにスタック！', 'Shield up front. Everyone stack behind him!'],
  ['盾持ちが前へ。続け、後ろから援護。', 'Shield first. Stay behind him and cover.'],
];
export const HOT_STAIR_FLASH: readonly RadioLine[] = [
  ['階段室へ閃光弾を投げ込む！上る前に目を潰せ！', 'Flashing the stairwell before we climb!'],
  ['閃光弾を階段へ！爆発するまで上るな！', 'Bang up the stairs! Hold until it pops!'],
];
export const HOT_KICK: readonly RadioLine[] = [
  ['半開きのドアだ。蹴り開ける、警戒！', 'Door cracked open. Kicking it wide, cover!'],
];

export const RUSH_BLIND: readonly RadioLine[] = [
  ['フラッシュが効いた！今のうちに詰めろ！', 'He is flashed! Push in now!'],
  ['目が見えていない！行け！', 'Suspect is blind! Go, go!'],
];

export const RUSH_RELOAD: readonly RadioLine[] = [
  ['リロードしている！撃ち切る前に行け！', 'He is reloading! Move in!'],
  ['弾を込めている音だ。詰めろ！', 'Reload sound. Push him!'],
];

export const RUSH_PEPPER: readonly RadioLine[] = [
  ['非致死が効いている。距離を詰めろ！', 'Less-lethal hit. Close the distance!'],
  ['ペッパーが入った。押さえに行け！', 'Pepper is on him. Move in!'],
];

export const RUSH_WOUNDED: readonly RadioLine[] = [
  ['容疑者は負傷している。制圧しろ！', 'Suspect is wounded. Press him!'],
  ['撃たれている。今だ、行け！', 'He is hit. Move in and secure!'],
];

export const RUSH_BY_REASON = {
  blind: RUSH_BLIND,
  reload: RUSH_RELOAD,
  pepper: RUSH_PEPPER,
  lowHp: RUSH_WOUNDED,
} as const;

export const NOISE_GUN: readonly RadioLine[] = [
  ['発砲音！音の方向へ前進する。', 'Shots fired. Moving to the sound.'],
  ['銃声を確認。そちらへ向かう。', 'Gunfire. We are moving to it.'],
  ['撃っている。音の方を調べる。', 'Shots. Checking the direction.'],
];

export const NOISE_STEP: readonly RadioLine[] = [
  ['足音を確認。調べる。', 'Footsteps. Checking it out.'],
  ['誰かの足音だ。向かう。', 'Movement. We are checking.'],
  ['足音がした。確認に行く。', 'Heard footsteps. Moving to check.'],
];

export const NOISE_DOOR: readonly RadioLine[] = [
  ['ドアの音がした。確認に向かう。', 'Heard a door. Moving to check.'],
  ['扉が動いた。見に行く。', 'Door noise. Checking it.'],
  ['ドアの音を確認。そちらへ。', 'A door just moved. On our way.'],
];

export const NOISE_VOICE: readonly RadioLine[] = [
  ['咳き込む声が聞こえた。その部屋を確認する。', 'Coughing. Checking that room.'],
  ['人の声だ。部屋を特定して向かう。', 'Heard someone. Moving to that room.'],
];

export const NOISE_BY_KIND: Record<string, readonly RadioLine[]> = {
  gunshot: NOISE_GUN,
  footstep: NOISE_STEP,
  door: NOISE_DOOR,
  voice: NOISE_VOICE,
};

export const PRESS_2: readonly RadioLine[] = [
  ['時間をかけるな。距離を詰めろ。', 'Do not linger. Push in.'],
  ['テンポを上げろ。押せ。', 'Pick up the pace. Move in.'],
];

export const PRESS_3: readonly RadioLine[] = [
  ['容疑者は追い詰められている。一気に制圧する。', 'He is cornered. Press the attack.'],
  ['逃げ場はない。押さえろ。', 'Nowhere to run. Take him.'],
];

export const PRESS_4: readonly RadioLine[] = [
  ['全員突っ込め。逃がすな。', 'All units, press. Do not let him breathe.'],
  ['総員、前進。ここで終わらせろ。', 'All units, move in. Finish it.'],
];

export const PRESS_BY_STEP: Record<number, readonly RadioLine[]> = {
  2: PRESS_2,
  3: PRESS_3,
  4: PRESS_4,
};

const RESCAN_LINES: readonly RadioLine[] = [
  ['全区を見たが容疑者はいない。再捜索する。', 'Nobody found. Searching again.'],
  ['見終わったが、まだどこかにいるはずだ。もう一度見る。', 'Sweep is done. He is still out there. Going back.'],
];

const DUG_IN_GAS: readonly RadioLine[] = [
  ['{room}に籠もっている。催涙ガスを撃ち込む。', 'Suspect is dug in at {roomEn}. Deploying CS gas.'],
  ['{room}から出てこない。CSガスを入れる。', 'He is still in {roomEn}. CS gas out.'],
];

export const BARRICADE: readonly RadioLine[] = [
  ['窓にバリケードだ。撃ち抜いて射線を開く。', 'Window is boarded. Shooting it out.'],
  ['板で塞がれている。射線を作る。', 'Boards on the window. Opening a lane.'],
];

export const TRAP_SPOT: readonly RadioLine[] = [
  ['ワイヤーだ。ドアにブービートラップ。解除する、時間をくれ。', 'Tripwire. Door is rigged. Stand by.'],
  ['ドアに仕掛けがある。解除中。近づくな。', 'Trap on the door. Disarming. Stay back.'],
];

export const TRAP_CLEAR: readonly RadioLine[] = [
  ['トラップ解除完了。前進する。', 'Trap disarmed. Moving.'],
  ['仕掛けは外した。進む。', 'Door is clear. Moving up.'],
];

export const TRAP_FAIL: readonly RadioLine[] = [
  ['解除に失敗した！', 'Disarm failed!'],
  ['外せない！離れろ！', 'It is live! Get back!'],
];

export const BLAST_DOWN: readonly RadioLine[] = [
  ['爆発物だ！負傷者が出た。ドアに気を付けろ。', 'IED! Officers down! Watch the doors!'],
  ['ブービーが炸裂。隊員が倒れた。ドアを警戒。', 'Booby trap detonated. Man down. Watch the doors!'],
];

export const BLAST_WARN: readonly RadioLine[] = [
  ['爆発！ブービートラップだ。全員、ドアを警戒しろ。', 'IED! Booby trap! Watch the doors!'],
  ['ドアが炸裂した。他の扉も疑え。', 'A door just blew. Treat every door as rigged!'],
];

export const OUT_OF_FLASH: readonly RadioLine[] = [
  ['バンは品切れだ。以後は素で入る。', "Out of bangs. We go in clean from here."],
  ['閃光弾、残りゼロ。', 'Flashbangs are dry.'],
];

export function mirrorResultLine(threats: number, civilians: number): RadioLine {
  if (threats === 0 && civilians === 0) return pickRadio(MIRROR_CLEAR);
  return pickRadio(MIRROR_CONTACT, {
    s: String(threats),
    c: String(civilians),
  });
}

const MIRROR_CLEAR: readonly RadioLine[] = [
  ['ミラー、中に動きなし。', 'Mirror shows nothing moving.'],
  ['見える範囲はクリア。', 'Clear as far as I can see.'],
];

const MIRROR_CONTACT: readonly RadioLine[] = [
  ['ミラーに反応。容疑者{s}、人質{c}。', 'Mirror contact. {s} suspect(s), {c} hostage(s).'],
  ['中に人がいる。容疑者{s}、民間人{c}。', 'Bodies inside. {s} suspect(s), {c} civilian(s).'],
];

export const MIRROR_START: readonly RadioLine[] = [
  ['ミラーでドア下を確認する。', 'Mirroring under the door.'],
  ['ワンドを差し込む。少し待て。', 'Wand going under. Hold on.'],
  ['ドアの下から中を見る。', 'Checking under the door.'],
];

export const RESCAN = RESCAN_LINES;

export {
  ASSAULT_GO,
  STACK_SPLIT,
  STACK_FRONT,
  CONTACT,
  RELOAD,
  FLASH,
  GAS,
};
