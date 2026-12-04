// Clawd 角色版的全部几何数据（预览页和导出共用）
// 单位 mm；正面朝 +Z，Y 朝上。所有零件都是轴对齐方块，只贴面接触、不互相穿插。
// 设计规则：Clawd 本体（身体、小凸块、四条腿、眼睛位置）不变，身体用角色的发色，
// 再加一两个最有辨识度的特征（发型、发饰、小道具）。

export const BODY = { x: [-25.51, 25.51], y: [-12.2, 24.77], z: [-10, 8] };
export const ARM_Y = [-0.1, 12.6];
export const ARMS = [[-31.18, -25.51], [25.51, 31.18]];
export const LEG_Y = [-24.77, -12.2];
export const LEGS = [[-25.51, -19.84], [-14.24, -8.51], [8.51, 14.24], [19.84, 25.51]];
export const EYES = [[-18.01, -13.01], [13.01, 18.01]];   // [角色右眼(屏幕左), 角色左眼(屏幕右)]
export const EYE_Y = [6.6, 18.6], EYE_Z = [8, 10];

const TOP = BODY.y[1], EDGE = BODY.x[1], ARM_OUT = ARMS[1][1], FRONT = BODY.z[1], BACK = BODY.z[0];
const ARM_TOP = ARM_Y[1];
const SKIN = 0.4;                 // 贴在表面的薄片（腮红、高光）厚度
const HZ = [-6, 6];               // 侧边头发的前后范围

/* ---------------- 角色表 ---------------- */
// colors：角色(role) → 颜色；eyeR / eyeL 不写时用 eye（异色瞳时分别指定）
export const CHARACTERS = {
  miku: {
    name: '初音未来', group: 'VOCALOID',
    colors: { body: '#39c5bb', eye: '#111111', shine: '#ffffff', blush: '#ff9fb4', tie: '#ff5c8a', hair: '#239c94' },
    features: ['twintails'],
  },
  tianyi: {
    name: '洛天依', group: 'VOCALOID',
    colors: { body: '#66ccff', eye: '#111111', shine: '#ffffff', blush: '#ff9fb4', hair: '#b4bdd0', ring: '#3fd0a5' },
    features: ['tianyiBraids', 'figure8'],
  },
  teto: {
    name: '重音Teto', group: 'VOCALOID',
    colors: { body: '#e0475f', eye: '#111111', shine: '#ffffff', blush: '#ffc4cf', hair: '#a8263e' },
    features: ['drills'],
  },

  tomori: {
    name: '高松灯', group: 'MyGO!!!!!',
    colors: { body: '#b9bfcc', eye: '#111111', shine: '#ffffff', blush: '#ff9fb4', hair: '#9aa1b2', bandaid: '#efcfa0', pad: '#fbe8cc' },
    features: ['asymLocks', 'bandaid'],
  },
  anon: {
    name: '千早爱音', group: 'MyGO!!!!!',
    colors: { body: '#f6a6b8', eye: '#111111', shine: '#ffffff', blush: '#ff6f8e', hair: '#ec8ea4' },
    features: ['longLocks', 'backHair'],
  },
  raana: {
    name: '要乐奈', group: 'MyGO!!!!!',
    colors: { body: '#e4e7ef', eyeR: '#f2c94c', eyeL: '#5b8def', shine: '#ffffff', blush: '#ffb0c4', hair: '#cdd2de', earInner: '#ffb6c8' },
    features: ['shortLocks', 'catEars', 'backHairShort'],
  },
  soyo: {
    name: '长崎爽世', group: 'MyGO!!!!!',
    colors: { body: '#c49a74', eye: '#111111', shine: '#ffffff', blush: '#ff9fb4', hair: '#a87d58' },
    features: ['wavyLocks', 'backHair'],
  },
  taki: {
    name: '椎名立希', group: 'MyGO!!!!!',
    colors: { body: '#54464b', eye: '#b49cf0', shine: '#ffffff', blush: '#ff8fa8', hair: '#3c3236', earring: '#9d8fe8' },
    features: ['longLocks', 'backHair', 'earrings'],
  },

  sakiko: {
    name: '丰川祥子', group: 'Ave Mujica',
    colors: { body: '#8aaee0', eye: '#111111', shine: '#ffffff', blush: '#ff9fb4', hair: '#6f93c9', ribbon: '#2b2f4a' },
    features: ['drills', 'ribbons'],
  },
  uika: {
    name: '三角初华', group: 'Ave Mujica',
    colors: { body: '#f2d98d', eye: '#111111', shine: '#ffffff', blush: '#ff9fb4', hair: '#e2c271', earring: '#9b7fd0' },
    features: ['mediumLocks', 'backHairShort', 'earrings'],
  },
  mutsumi: {
    name: '若叶睦', group: 'Ave Mujica',
    colors: { body: '#bcd8b0', eye: '#111111', shine: '#ffffff', blush: '#ff9fb4', hair: '#a6c79a', clip: '#fff6d0', cucumber: '#4e8f3a', cucumberEnd: '#3b6e2c', bump: '#7cc05f' },
    features: ['himeLocks', 'backHair', 'hairclip', 'cucumber'],
  },
  umiri: {
    name: '八幡海铃', group: 'Ave Mujica',
    colors: { body: '#454b5c', eye: '#5fd394', shine: '#ffffff', blush: '#ff8fa8', hair: '#343947', bang: '#5f6880' },
    features: ['mediumLocks', 'backHairShort', 'sideBang'],
  },
  nyamu: {
    name: '祐天寺若麦', group: 'Ave Mujica',
    colors: { body: '#a46cc0', eye: '#111111', shine: '#ffffff', blush: '#ff9fd0', hair: '#8d57a8', earring: '#ff9ad5', mouth: '#3a1f45' },
    features: ['shortLocks', 'earrings', 'catMouth'],
  },
};
export const GROUPS = ['VOCALOID', 'MyGO!!!!!', 'Ave Mujica'];

/* ---------------- 几何 ---------------- */
// 返回 [{name, x, y, z, role, obj}]
export function geometry(who) {
  const C = CHARACTERS[who], F = new Set(C.features);
  const P = [];
  const add = (name, x, y, z, role, obj = 'main') => P.push({ name, x, y, z, role, obj });
  const flip = x => [-x[1], -x[0]];
  const mirror = (name, x, y, z, role) => { add(name + '_R', x, y, z, role); add(name + '_L', flip(x), y, z, role); };
  // 只放一侧：x 按 +x 一侧写；s = +1 角色左侧（屏幕右），-1 角色右侧（屏幕左）
  const side = (s, name, x, y, z, role) => add(name, s > 0 ? x : flip(x), y, z, role);

  // Clawd 本体
  add('body', BODY.x, BODY.y, BODY.z, 'body');
  ARMS.forEach((a, i) => add('arm' + i, a, ARM_Y, BODY.z, 'body'));
  LEGS.forEach((l, i) => add('leg' + i, l, LEG_Y, BODY.z, 'body'));
  // 眼睛（原版位置）+ 高光
  add('eyeR', EYES[0], EYE_Y, EYE_Z, 'eyeR');
  add('eyeL', EYES[1], EYE_Y, EYE_Z, 'eyeL');
  EYES.forEach(([x0], i) => add('shine' + i, [x0 + 0.8, x0 + 2.4], [EYE_Y[1] - 3.4, EYE_Y[1] - 1.0], [EYE_Z[1], EYE_Z[1] + SKIN], 'shine'));
  // 腮红（创可贴那一侧不放）
  if (!F.has('bandaid')) side(-1, 'blushR', [17.5, 23.5], [3.2, 5.0], [FRONT, FRONT + SKIN], 'blush');
  side(1, 'blushL', [17.5, 23.5], [3.2, 5.0], [FRONT, FRONT + SKIN], 'blush');

  /* ---- 双马尾（初音） ---- */
  if (F.has('twintails')) {
    mirror('tie', [EDGE - 4.5, EDGE], [TOP, TOP + 3.5], [-6, 1], 'tie');
    mirror('tail1', [EDGE, EDGE + 8], [18.5, TOP + 3.5], [-6, 1], 'hair');
    mirror('tail2', [ARM_OUT, ARM_OUT + 6], [5, 18.5], [-5.5, 0.5], 'hair');
    mirror('tail3', [ARM_OUT + 1, ARM_OUT + 5.5], [-5, 5], [-5, 0], 'hair');
    mirror('tail4', [ARM_OUT + 2, ARM_OUT + 5], [-13, -5], [-4.5, -0.5], 'hair');
  }

  /* ---- 钻头双马尾（Teto、祥子）：一节节螺旋卷，越往下越细 ---- */
  if (F.has('drills')) {
    mirror('drill_root', [EDGE, EDGE + 7], [17, TOP + 2], [-6, 2], 'hair');
    let y = 17;
    for (let k = 0; k < 6; k++) {
      const c = ARM_OUT + 4.8 + (k % 2 ? -0.5 : 0.5);
      const w = 9 - k * 1.1, zt = 2 - k * 0.6;
      mirror(`drill${k}`, [c - w / 2, c + w / 2], [y - 4.2, y], [-6, zt], 'hair');
      if (k < 5) mirror(`neck${k}`, [c - (w - 2.6) / 2, c + (w - 2.6) / 2], [y - 5.2, y - 4.2], [-5.5, zt - 0.3], 'hair');
      y -= 5.2;
    }
    const c = ARM_OUT + 4.3;
    mirror('drill_tip', [c - 1, c + 1], [y - 2, y + 1], [-5, -1.6], 'hair');
  }
  /* ---- 丝带蝴蝶结（祥子），坐在钻头根部上面 ---- */
  if (F.has('ribbons')) {
    mirror('bow_knot', [EDGE + 2.5, EDGE + 4.5], [TOP + 2, TOP + 4.6], [-3.5, 0.5], 'ribbon');
    mirror('bow_in', [EDGE - 1, EDGE + 2.5], [TOP + 2, TOP + 5.6], [-3.2, 0.2], 'ribbon');
    mirror('bow_out', [EDGE + 4.5, EDGE + 8], [TOP + 2, TOP + 5.6], [-3.2, 0.2], 'ribbon');
  }

  /* ---- 洛天依：小辫 + 玉色发环、后脑勺横 8 字辫 ---- */
  if (F.has('tianyiBraids')) {
    const seg = [[21.5, TOP, 'hair', 4.2, 5.2], [20.3, 21.5, 'ring', 4.8, 5.5], [17.3, 20.3, 'hair', 4.2, 5.2],
                 [16.1, 17.3, 'ring', 4.8, 5.5], [13.8, 16.1, 'hair', 4.2, 5.2], [ARM_TOP, 13.8, 'hair', 3.4, 4.8]];
    seg.forEach(([y0, y1, role, w, zt], i) => mirror('braid' + i, [EDGE, EDGE + w], [y0, y1], [-6, zt], role));
  }
  if (F.has('figure8')) {
    const t = 3.6, h = t / 2, z = [BACK - 4, BACK], y0 = 15, y1 = 29.5;
    [[-20, -2.2], [2.2, 20]].forEach(([x0, x1], i) => {
      const b = (n, x, y) => add(`loop${i}_${n}`, x, y, z, 'hair');
      b('top', [x0 + t, x1 - t], [y1 - t, y1]); b('bottom', [x0 + t, x1 - t], [y0, y0 + t]);
      b('left', [x0, x0 + t], [y0 + t, y1 - t]); b('right', [x1 - t, x1], [y0 + t, y1 - t]);
      b('c1', [x0 + h, x0 + t], [y1 - t, y1 - h]); b('c2', [x1 - t, x1 - h], [y1 - t, y1 - h]);
      b('c3', [x0 + h, x0 + t], [y0 + h, y0 + t]); b('c4', [x1 - t, x1 - h], [y0 + h, y0 + t]);
    });
    add('knot', [-2.2, 2.2], [y0 + 3, y1 - 3], [BACK - 4.6, BACK], 'ring');
  }

  /* ---- 侧边头发：贴身体侧面、在小凸块上方；更长的部分挂在小凸块外侧 ---- */
  const longLock = (bottom, w = 2.5) => {
    mirror('lock_top', [EDGE, ARM_OUT + w], [ARM_TOP, TOP], HZ, 'hair');
    mirror('lock_low', [ARM_OUT, ARM_OUT + w], [bottom, ARM_TOP], HZ, 'hair');
  };
  if (F.has('longLocks')) longLock(-20);
  if (F.has('mediumLocks')) longLock(-2);
  if (F.has('wavyLocks')) {               // 波浪：一段段左右错开
    mirror('lock_top', [EDGE, ARM_OUT + 2.5], [ARM_TOP, TOP], HZ, 'hair');
    let y = ARM_TOP;
    for (let k = 0; k < 6; k++) {
      const o = k % 2 ? 1.2 : 0;
      mirror('wave' + k, [ARM_OUT + o, ARM_OUT + 2.5 + o], [y - 5.4, y], HZ, 'hair');
      y -= 5.4;
    }
  }
  if (F.has('himeLocks')) mirror('hime', [EDGE, EDGE + 3.5], [ARM_TOP, TOP], [-6, 7], 'hair');   // 姬发式：齐刷刷的厚鬓发
  if (F.has('shortLocks')) mirror('short', [EDGE, EDGE + 2.5], [16, TOP], HZ, 'hair');
  if (F.has('asymLocks')) {               // 灯：不对称鬓发，角色右边长、左边短
    side(-1, 'lock_long', [EDGE, EDGE + 2.8], [ARM_TOP, TOP], HZ, 'hair');
    side(1, 'lock_short', [EDGE, EDGE + 2.2], [17.5, TOP], HZ, 'hair');
  }
  // 后面的头发：贴在背面
  if (F.has('backHair')) add('back_hair', [-EDGE - 1, EDGE + 1], [-18, TOP + 1], [BACK - 2, BACK], 'hair');
  if (F.has('backHairShort')) add('back_hair', [-EDGE - 1, EDGE + 1], [2, TOP + 1], [BACK - 2, BACK], 'hair');

  /* ---- 小特征 ---- */
  if (F.has('catEars')) {                 // 乐奈：猫耳
    mirror('ear_base', [9, 18], [TOP, TOP + 3.5], [-3, 3], 'body');
    mirror('ear_mid', [10.5, 16.5], [TOP + 3.5, TOP + 6], [-2.5, 2.5], 'body');
    mirror('ear_tip', [12.5, 14.5], [TOP + 6, TOP + 7.8], [-2, 2], 'body');
    mirror('ear_in1', [11, 16], [TOP + 0.8, TOP + 3.5], [3, 3.3], 'earInner');
    mirror('ear_in2', [12, 15], [TOP + 3.5, TOP + 5.5], [2.5, 2.8], 'earInner');
  }
  if (F.has('bandaid')) {                 // 灯：角色右脸的创可贴
    side(-1, 'bandaid', [17, 24], [2.6, 5.4], [FRONT, FRONT + SKIN], 'bandaid');
    side(-1, 'pad', [19.4, 21.6], [3.2, 4.8], [FRONT + SKIN, FRONT + SKIN + 0.2], 'pad');
  }
  if (F.has('earrings')) {                // 耳坠
    if (F.has('shortLocks')) mirror('earring', [EDGE + 0.5, EDGE + 2], [13, 16], [0, 1.5], 'earring');
    else mirror('earring', [EDGE + 0.6, EDGE + 2.2], [14, 17], [HZ[1], HZ[1] + 1.2], 'earring');
  }
  if (F.has('hairclip')) add('clip', [10.5, 17], [21.4, 22.8], [FRONT, FRONT + 0.6], 'clip');
  if (F.has('cucumber')) {                // 睦：头顶一根黄瓜
    add('cucumber', [-7, 7], [TOP, TOP + 3.2], [-2, 2.5], 'cucumber');
    add('cuc_endL', [-8.2, -7], [TOP + 0.4, TOP + 2.8], [-1.6, 2.1], 'cucumberEnd');
    add('cuc_endR', [7, 8.2], [TOP + 0.4, TOP + 2.8], [-1.6, 2.1], 'cucumberEnd');
    [-4.5, -1, 2.5, 5.2].forEach((x, i) => add('bump' + i, [x - 0.5, x + 0.5], [TOP + 3.2, TOP + 3.8], [-0.2 + (i % 2) * 0.8, 0.8 + (i % 2) * 0.8], 'bump'));
  }
  if (F.has('sideBang')) {                // 海铃：斜刘海，从角色右上方斜着扫过额头
    side(-1, 'bang1', [-12, 25.51], [22.6, TOP], [FRONT, FRONT + 1], 'bang');
    side(-1, 'bang2', [-2, 25.51], [20.8, 22.6], [FRONT, FRONT + 1], 'bang');
    side(-1, 'bang3', [8, 25.51], [19.2, 20.8], [FRONT, FRONT + 1], 'bang');
  }
  if (F.has('catMouth')) {                // 若麦：猫嘴 ω
    const u = 1.1;
    [[-2, 1], [-1, 0], [0, 1], [1, 0], [2, 1]].forEach(([i, r], k) =>
      add('mouth' + k, [i * u - u / 2, i * u + u / 2], [2.6 + r * u, 2.6 + (r + 1) * u], [FRONT, FRONT + 0.3], 'mouth'));
  }
  return P;
}

// 套用颜色：返回 {name, palette: [[role, hex]...], parts: [...带 color 和 f]}
export function resolve(who) {
  const C = CHARACTERS[who];
  const col = role => C.colors[role] ?? (role.startsWith('eye') ? C.colors.eye : undefined);
  const roles = [];
  const parts = [];
  for (const p of geometry(who)) {
    const c = col(p.role);
    if (!c) continue;
    let i = roles.findIndex(([, h]) => h === c);
    if (i < 0) { roles.push([p.role, c]); i = roles.length - 1; }
    parts.push({ ...p, color: c, f: i + 1 });
  }
  return { key: 'final', label: C.name, name: C.name, palette: roles, parts };
}
