export type WerewolfTeam = 'village' | 'werewolf' | 'neutral';

export type RoleId =
  | 'villager'
  | 'seer'
  | 'witch'
  | 'hunter'
  | 'bodyguard'
  | 'cupid'
  | 'elder'
  | 'werewolf'
  | 'jester'
  | 'suicidal';

export interface RoleDefinition {
  id: RoleId;
  name: string;
  nameEn: string;
  team: WerewolfTeam;
  category: string;
  description: string;
  /** Accent used on the card front (team tint). */
  accent: string;
  /** Public image path under /assets/werewolf/cards. */
  image: string;
}

const CARD_DIR = '/assets/werewolf/cards';

export const TEAM_LABELS: Record<WerewolfTeam, string> = {
  village: 'Phe Dân Làng',
  werewolf: 'Phe Ma Sói',
  neutral: 'Phe thứ ba',
};

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 18;

/** Default player count and role mix for 8 players. */
export const DEFAULT_PLAYER_COUNT = 8;

/**
 * Only roles that currently have card art in `public/assets/werewolf/cards`.
 * Metadata aligned with the Werewolf roles JSON (v1.0.0).
 */
export const ROLE_CATALOG: readonly RoleDefinition[] = [
  {
    id: 'werewolf',
    name: 'Ma Sói',
    nameEn: 'Werewolf',
    team: 'werewolf',
    category: 'basic',
    description: 'Cùng đồng đội chọn một người để giết mỗi đêm.',
    accent: '#9e4654',
    image: `${CARD_DIR}/ma-soi.jpg`,
  },
  {
    id: 'villager',
    name: 'Dân Làng',
    nameEn: 'Villager',
    team: 'village',
    category: 'basic',
    description: 'Không có kỹ năng đặc biệt. Tìm và loại bỏ Ma Sói.',
    accent: '#c4a879',
    image: `${CARD_DIR}/dan-lang.jpg`,
  },
  {
    id: 'seer',
    name: 'Tiên Tri',
    nameEn: 'Seer',
    team: 'village',
    category: 'investigation',
    description: 'Mỗi đêm kiểm tra một người để biết người đó có thuộc phe Ma Sói hay không.',
    accent: '#7c3aed',
    image: `${CARD_DIR}/tien-tri.jpg`,
  },
  {
    id: 'witch',
    name: 'Phù Thủy',
    nameEn: 'Witch',
    team: 'village',
    category: 'support',
    description: 'Có một bình cứu người và một bình thuốc độc. Mỗi bình chỉ sử dụng một lần.',
    accent: '#0f766e',
    image: `${CARD_DIR}/phu-thuy.jpg`,
  },
  {
    id: 'hunter',
    name: 'Thợ Săn',
    nameEn: 'Hunter',
    team: 'village',
    category: 'combat',
    description: 'Khi chết có thể chọn một người để bắn chết.',
    accent: '#b45309',
    image: `${CARD_DIR}/tho-san.jpg`,
  },
  {
    id: 'bodyguard',
    name: 'Bảo Vệ',
    nameEn: 'Bodyguard',
    team: 'village',
    category: 'support',
    description: 'Mỗi đêm chọn một người để bảo vệ khỏi Ma Sói.',
    accent: '#1d4ed8',
    image: `${CARD_DIR}/bao-ve.jpg`,
  },
  {
    id: 'cupid',
    name: 'Thần Tình Yêu',
    nameEn: 'Cupid',
    team: 'village',
    category: 'special',
    description: 'Đêm đầu tiên ghép đôi hai người. Khi một người chết, người còn lại cũng chết theo.',
    accent: '#db2777',
    image: `${CARD_DIR}/than-tinh-yeu.jpg`,
  },
  {
    id: 'elder',
    name: 'Già Làng',
    nameEn: 'Elder',
    team: 'village',
    category: 'defense',
    description:
      'Sống sót sau lần đầu bị Ma Sói tấn công. Nếu bị dân làng treo cổ, mất kỹ năng đặc biệt của phe Dân Làng theo luật biến thể.',
    accent: '#57534e',
    image: `${CARD_DIR}/gia-lang.jpg`,
  },
  {
    id: 'jester',
    name: 'Kẻ Phản Bội',
    nameEn: 'Jester',
    team: 'neutral',
    category: 'special',
    description: 'Cố tình khiến dân làng bỏ phiếu treo cổ mình.',
    accent: '#a21caf',
    image: `${CARD_DIR}/ke-phan-boi.jpg`,
  },
  {
    id: 'suicidal',
    name: 'Kẻ Chán Đời',
    nameEn: 'Suicidal',
    team: 'neutral',
    category: 'special',
    description: 'Một người muốn kết thúc trò chơi bằng cách khiến dân làng bỏ phiếu treo cổ mình.',
    accent: '#64748b',
    image: `${CARD_DIR}/chan-doi.png`,
  },
] as const;

export type RoleCounts = Record<RoleId, number>;

export function getRole(id: RoleId): RoleDefinition {
  const role = ROLE_CATALOG.find((item) => item.id === id);
  if (!role) throw new Error(`Unknown role: ${id}`);
  return role;
}

export function emptyCounts(): RoleCounts {
  return {
    werewolf: 0,
    villager: 0,
    seer: 0,
    witch: 0,
    hunter: 0,
    bodyguard: 0,
    cupid: 0,
    elder: 0,
    jester: 0,
    suicidal: 0,
  };
}

export function defaultCounts(): RoleCounts {
  return {
    ...emptyCounts(),
    werewolf: 2,
    villager: 3,
    seer: 1,
    bodyguard: 1,
    witch: 1,
  };
}

export function teamLabel(team: WerewolfTeam): string {
  return TEAM_LABELS[team];
}

export function clampPlayerCount(value: number): number {
  return Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, Math.floor(value)));
}

export function totalCards(counts: RoleCounts): number {
  return ROLE_CATALOG.reduce((sum, role) => sum + Math.max(0, counts[role.id] ?? 0), 0);
}
