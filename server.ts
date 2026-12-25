import { Chess } from 'chess.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = fs.existsSync(path.join(__dirname, 'dist', 'index.html'))
  ? __dirname
  : path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.join(APP_ROOT, 'data');
const STORE_PATH = path.join(DATA_DIR, 'arena-store.json');
const DIST_DIR = path.join(APP_ROOT, 'dist');
const PUBLIC_DIR = path.join(APP_ROOT, 'public');
const PLAYER_COOKIE_NAME = 'sehrli_player_sid';

type SkinVisualKey = 'ice_shamshir' | 'fairy_spear' | 'bishop_fire' | 'royal_blade';
type SkinSaleMode = 'shop' | 'limited' | 'referral_contest';
type SkinPieceSlot = 'q_b' | 'n_w' | 'b_b' | 'q_w' | 'n_b' | 'k_w' | 'k_b';

interface RankTier {
  level: number;
  title: string;
  shortTitle: string | null;
  minRating: number;
  maxRating: number | null;
  accentHex: string;
}

const RANK_TIERS: RankTier[] = [
  { level: 1, title: 'Yangi', shortTitle: null, minRating: 0, maxRating: 599, accentHex: '#9ca3af' },
  { level: 2, title: 'Havaskor', shortTitle: null, minRating: 600, maxRating: 999, accentHex: '#60a5fa' },
  { level: 3, title: "O'rtacha", shortTitle: null, minRating: 1000, maxRating: 1399, accentHex: '#34d399' },
  { level: 4, title: 'Kuchli', shortTitle: null, minRating: 1400, maxRating: 1799, accentHex: '#c084fc' },
  { level: 5, title: 'Nomzod', shortTitle: 'CM', minRating: 1800, maxRating: 2099, accentHex: '#f59e0b' },
  { level: 6, title: 'Master', shortTitle: 'FM', minRating: 2100, maxRating: 2299, accentHex: '#fb923c' },
  { level: 7, title: 'Xalqaro', shortTitle: 'IM', minRating: 2300, maxRating: 2499, accentHex: '#f43f5e' },
  { level: 8, title: 'Grossmeyster', shortTitle: 'GM', minRating: 2500, maxRating: null, accentHex: '#e5be73' },
];

function computeRank(rating: number) {
  let idx = 0;
  for (let i = 0; i < RANK_TIERS.length; i++) {
    if (rating >= RANK_TIERS[i].minRating) idx = i;
  }
  const tier = RANK_TIERS[idx];
  const next = RANK_TIERS[idx + 1] ?? null;
  const progressPct = next
    ? Math.max(0, Math.min(100, Math.round(((rating - tier.minRating) / (next.minRating - tier.minRating)) * 100)))
    : 100;
  return {
    level: tier.level,
    title: tier.title,
    shortTitle: tier.shortTitle,
    minRating: tier.minRating,
    maxRating: tier.maxRating,
    accentHex: tier.accentHex,
    nextMin: next ? next.minRating : null,
    nextTitle: next ? next.title : null,
    progressPct,
  };
}

interface StoredOwnedSkin {
  instanceId: string;
  skinId: string;
  serialNumber: number | null;
  maxSupplySnapshot: number | null;
  acquiredVia: 'coins' | 'stars' | 'gift' | 'referral' | 'admin';
  fromPlayerName: string | null;
  acquiredAt: number;
}

interface StoredSkinDef {
  id: string;
  name: string;
  description: string;
  visualKey: SkinVisualKey;
  pieceSlot: SkinPieceSlot;
  accentHex: string;
  saleMode: SkinSaleMode;
  priceCoins: number;
  priceStars: number;
  maxSupply: number | null;
  soldCount: number;
  active: boolean;
  giftable: boolean;
  createdAt: number;
}

interface StoredSkinOrder {
  id: string;
  skinId: string;
  playerId: string;
  amountStars: number;
  status: 'pending' | 'paid' | 'cancelled' | 'expired';
  expiresAt: number;
  createdAt: number;
  resolvedAt: number | null;
}

interface StoredPlayer {
  id: string;
  name: string;
  username: string | null;
  isTelegram: boolean;
  rating: number;
  peakRating: number;
  lastRatingDelta: number;
  ratingHistory: number[];
  points: number;
  coins: number;
  wins: number;
  losses: number;
  draws: number;
  gamesPlayed: number;
  updatedAt: number;
  isBanned: boolean;
  banReason: string | null;
  refCode: string | null;
  referredBy: string | null;
  inviteCode: string;
  redeemedPromos: string[];
  ownedSkins: StoredOwnedSkin[];
  equippedSkins: Record<string, string>;
}

interface TelegramSubscriber {
  playerId: string;
  chatId: number;
  firstName: string;
  username: string | null;
  lastAction: string;
  interactionsCount: number;
  joinedAt: number;
  lastActiveAt: number;
  blocked: boolean;
  refCode: string | null;
}

interface DonationRecord {
  id: string;
  playerId: string;
  playerName: string;
  username: string | null;
  method: 'stars' | 'click' | 'payme' | 'card';
  amount: number;
  currency: string;
  coinsGranted: number;
  status: 'pending' | 'approved' | 'rejected';
  note: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

interface ChatMessage {
  id: string;
  playerId: string;
  name: string;
  rating: number;
  shortTitle: string | null;
  text: string;
  inviteRoomId?: string;
  createdAt: number;
}

interface PromoCode {
  code: string;
  coins: number;
  ratingBonus: number;
  maxUses: number;
  usedCount: number;
  active: boolean;
  createdAt: number;
}

interface ReferralCampaign {
  code: string;
  label: string;
  joins: number;
  createdAt: number;
}

interface SupportTicket {
  id: string;
  playerId: string;
  playerName: string;
  username: string | null;
  message: string;
  reply: string | null;
  status: 'open' | 'closed';
  createdAt: number;
  updatedAt: number;
}

interface MandatoryChannel {
  id: string;
  title: string;
  url: string;
  chatId: string;
}

interface ArenaStore {
  secret: string;
  adminPinHash: string | null;
  players: Record<string, StoredPlayer>;
  telegramSubscribers: Record<string, TelegramSubscriber>;
  skins: StoredSkinDef[];
  skinOrders: StoredSkinOrder[];
  donations: DonationRecord[];
  broadcasts: Array<{ id: string; text: string; sentCount: number; createdAt: number }>;
  chatMessages: ChatMessage[];
  promos: PromoCode[];
  referrals: ReferralCampaign[];
  tickets: SupportTicket[];
  adminConfig: {
    welcomeMessage: string;
    mandatoryChannels: MandatoryChannel[];
    sponsorBanner: { enabled: boolean; text: string; url: string; clicks: number };
    donationSettings: { starsEnabled: boolean; cardNumber: string; cardHolder: string; note: string };
  };
  pendingPinReset: { code: string; expiresAt: number } | null;
}

const VALID_VISUAL_KEYS = new Set<SkinVisualKey>(['ice_shamshir', 'fairy_spear', 'bishop_fire', 'royal_blade']);
const VALID_SALE_MODES = new Set<SkinSaleMode>(['shop', 'limited', 'referral_contest']);
const VALID_PIECE_SLOTS = new Set<SkinPieceSlot>(['q_b', 'n_w', 'b_b', 'q_w', 'n_b', 'k_w', 'k_b']);

const DEFAULT_WELCOME_MESSAGE =
  "Assalomu alaykum, {name}! ⚔️\nSehrli Shaxmat 3D arenasiga xush kelibsiz! O'ynash uchun pastdagi tugmani bosing.";

function createDefaultStore(): ArenaStore {
  return {
    secret: crypto.randomBytes(32).toString('hex'),
    adminPinHash: null,
    players: {},
    telegramSubscribers: {},
    skins: [],
    skinOrders: [],
    donations: [],
    broadcasts: [],
    chatMessages: [],
    promos: [],
    referrals: [],
    tickets: [],
    adminConfig: {
      welcomeMessage: DEFAULT_WELCOME_MESSAGE,
      mandatoryChannels: [],
      sponsorBanner: { enabled: false, text: '', url: '', clicks: 0 },
      donationSettings: { starsEnabled: true, cardNumber: '', cardHolder: '', note: '' },
    },
    pendingPinReset: null,
  };
}

function loadStore(): ArenaStore {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Partial<ArenaStore>;
      const def = createDefaultStore();
      return {
        ...def,
        ...parsed,
        players: parsed.players && typeof parsed.players === 'object' ? parsed.players : {},
        telegramSubscribers:
          parsed.telegramSubscribers && typeof parsed.telegramSubscribers === 'object'
            ? parsed.telegramSubscribers
            : {},
        skins: Array.isArray(parsed.skins) ? parsed.skins : [],
        skinOrders: Array.isArray(parsed.skinOrders) ? parsed.skinOrders : [],
        donations: Array.isArray(parsed.donations) ? parsed.donations : [],
        broadcasts: Array.isArray(parsed.broadcasts) ? parsed.broadcasts : [],
        chatMessages: Array.isArray(parsed.chatMessages) ? parsed.chatMessages : [],
        promos: Array.isArray(parsed.promos) ? parsed.promos : [],
        referrals: Array.isArray(parsed.referrals) ? parsed.referrals : [],
        tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
        adminConfig: {
          ...def.adminConfig,
          ...(parsed.adminConfig || {}),
          sponsorBanner: {
            ...def.adminConfig.sponsorBanner,
            ...(parsed.adminConfig?.sponsorBanner || {}),
          },
          donationSettings: {
            ...def.adminConfig.donationSettings,
            ...(parsed.adminConfig?.donationSettings || {}),
          },
        },
      };
    }
  } catch {
    // Fall back to fresh store
  }
  return createDefaultStore();
}

const storeData = loadStore();

function persistStore(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(storeData, null, 2));
  } catch {
    // Ignore transient disk errors
  }
}

function getSigningSecret(): string {
  return (process.env.SESSION_SECRET || '').trim() || storeData.secret;
}

function getTelegramBotToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function signToken(payload: { sub: string; role: 'player' | 'admin'; exp: number }): string {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(
  token: string,
  expectedRole?: 'player' | 'admin',
): { sub: string; role: 'player' | 'admin'; exp: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [data, sig] = parts;
    const expected = crypto.createHmac('sha256', getSigningSecret()).update(data).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as {
      sub?: string;
      role?: 'player' | 'admin';
      exp?: number;
    };
    if (!payload.sub || !payload.role || !payload.exp || Date.now() > payload.exp) return null;
    if (expectedRole && payload.role !== expectedRole) return null;
    return { sub: payload.sub, role: payload.role, exp: payload.exp };
  } catch {
    return null;
  }
}

function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPinHash(pin: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function escapeTelegramHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function extractBearer(req: Request): string | null {
  const auth = req.headers.authorization || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  return auth.slice(7).trim() || null;
}

function extractCookieValue(req: Request, name: string): string | null {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function isSameOriginForCookie(req: Request): boolean {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin || !host) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function setPlayerSessionCookie(res: Response, req: Request, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${PLAYER_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=2592000',
    ...(isHttps ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function sanitizeRealDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 32);
}

function resolvePublicAppUrl(req?: Request): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl) return envUrl.replace(/\/$/, '');
  if (req) {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
    return `${proto}://${host}`;
  }
  return `http://localhost:${PORT}`;
}

function parseList(raw: string | undefined): string[] {
  return (raw || '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isTelegramUserAdmin(tgId?: number | null, username?: string | null): boolean {
  const adminIds = parseList(process.env.ADMIN_CHAT_IDS);
  const adminUsers = parseList(process.env.ADMIN_USERNAMES).map((u) => u.replace(/^@/, '').toLowerCase());
  if (tgId && adminIds.includes(String(tgId))) return true;
  if (username && adminUsers.includes(username.replace(/^@/, '').toLowerCase())) return true;
  return false;
}

function requireAdmin(req: Request, res: Response): boolean {
  const bearer = extractBearer(req);
  const verified = bearer ? verifyToken(bearer, 'admin') : null;
  if (!verified) {
    res.status(403).json({ error: 'Admin ruxsati talab qilinadi' });
    return false;
  }
  return true;
}

function verifyTelegramInitData(
  rawInitData: string,
): { id: number; firstName: string; username: string | null } | null {
  const token = getTelegramBotToken();
  if (!token || token === 'MY_TELEGRAM_BOT_TOKEN' || !rawInitData) return null;
  try {
    const params = new URLSearchParams(rawInitData);
    const hash = params.get('hash');
    if (!hash) return null;
    const pairs: string[] = [];
    params.forEach((value, key) => {
      if (key !== 'hash') pairs.push(`${key}=${value}`);
    });
    pairs.sort();
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
    const computedHash = crypto.createHmac('sha256', secretKey).update(pairs.join('\n')).digest('hex');
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(computedHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const authDate = Number(params.get('auth_date') || 0);
    if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > 60 * 60 * 48) return null;
    const userRaw = params.get('user');
    if (!userRaw) return null;
    const user = JSON.parse(userRaw) as {
      id?: number;
      first_name?: string;
      last_name?: string;
      username?: string;
    };
    if (typeof user.id !== 'number') return null;
    const fullName = [user.first_name?.trim(), user.last_name?.trim()].filter(Boolean).join(' ').trim();
    return {
      id: user.id,
      firstName: fullName || 'Telegram',
      username: user.username?.trim() || null,
    };
  } catch {
    return null;
  }
}

let cachedBotUsername = '';

async function callTelegramApi<T = unknown>(
  token: string,
  method: string,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; result?: T; description?: string }> {
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return (await resp.json()) as { ok: boolean; result?: T; description?: string };
  } catch {
    return { ok: false, description: 'Telegram aloqa xatoligi' };
  }
}

function notifyTelegramPlayer(playerId: string, html: string): void {
  const token = getTelegramBotToken();
  if (!token || !playerId.startsWith('tg_')) return;
  const chatId = Number(playerId.slice(3));
  if (!Number.isFinite(chatId)) return;
  void callTelegramApi(token, 'sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
  });
}

function ensurePlayerInviteCode(p: StoredPlayer): string {
  if (!p.inviteCode) {
    p.inviteCode = `P_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  }
  return p.inviteCode;
}

function upsertPlayer(params: {
  id: string;
  name: string;
  username: string | null;
  isTelegram: boolean;
  refCode?: string | null;
}): StoredPlayer {
  const now = Date.now();
  const existing = storeData.players[params.id];
  if (existing) {
    if (params.name) existing.name = params.name.slice(0, 32);
    if (params.username !== null) existing.username = params.username.slice(0, 32);
    existing.updatedAt = now;
    ensurePlayerInviteCode(existing);
    if (!existing.referredBy && params.refCode) {
      const inviter = Object.values(storeData.players).find(
        (pl) => pl.id !== existing.id && pl.inviteCode === params.refCode,
      );
      if (inviter) existing.referredBy = inviter.id;
    }
    persistStore();
    return existing;
  }

  let referredBy: string | null = null;
  if (params.refCode) {
    const inviter = Object.values(storeData.players).find(
      (pl) => pl.id !== params.id && pl.inviteCode === params.refCode,
    );
    if (inviter) referredBy = inviter.id;
  }

  const created: StoredPlayer = {
    id: params.id,
    name: params.name.slice(0, 32),
    username: params.username ? params.username.slice(0, 32) : null,
    isTelegram: params.isTelegram,
    rating: 800,
    peakRating: 800,
    lastRatingDelta: 0,
    ratingHistory: [800],
    points: 0,
    coins: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    gamesPlayed: 0,
    updatedAt: now,
    isBanned: false,
    banReason: null,
    refCode: params.refCode || null,
    referredBy,
    inviteCode: `P_${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    redeemedPromos: [],
    ownedSkins: [],
    equippedSkins: {},
  };
  storeData.players[params.id] = created;
  persistStore();
  return created;
}

function toPlayerProfile(p: StoredPlayer) {
  return {
    id: p.id,
    name: p.name,
    username: p.username,
    isTelegram: p.isTelegram,
    rating: p.rating,
    peakRating: p.peakRating,
    lastRatingDelta: p.lastRatingDelta,
    ratingHistory: p.ratingHistory.slice(-20),
    points: p.points,
    coins: p.coins,
    wins: p.wins,
    losses: p.losses,
    draws: p.draws,
    gamesPlayed: p.gamesPlayed,
    rank: computeRank(p.rating),
    ownedSkins: p.ownedSkins || [],
    equippedSkins: p.equippedSkins || {},
    inviteCode: ensurePlayerInviteCode(p),
  };
}

function findPlayerByIdentifier(raw: string): StoredPlayer | null {
  const clean = raw.trim();
  if (!clean) return null;
  if (storeData.players[clean]) return storeData.players[clean];
  const uname = clean.replace(/^@/, '').toLowerCase();
  return (
    Object.values(storeData.players).find(
      (p) =>
        p.id.toLowerCase() === clean.toLowerCase() ||
        (p.username && p.username.replace(/^@/, '').toLowerCase() === uname) ||
        p.name.toLowerCase() === clean.toLowerCase(),
    ) || null
  );
}

function getActiveReservedCount(skinId: string, excludeOrderId?: string): number {
  const now = Date.now();
  return storeData.skinOrders.filter(
    (ord) => ord.id !== excludeOrderId && ord.skinId === skinId && ord.status === 'pending' && ord.expiresAt > now,
  ).length;
}

function pruneExpiredSkinOrders(): void {
  const now = Date.now();
  let changed = false;
  for (const ord of storeData.skinOrders) {
    if (ord.status === 'pending' && ord.expiresAt <= now) {
      ord.status = 'expired';
      ord.resolvedAt = now;
      changed = true;
    }
  }
  if (changed) persistStore();
}

function serializeSkinForClient(skin: StoredSkinDef) {
  return { ...skin, reservedCount: getActiveReservedCount(skin.id) };
}

function grantSkinInstanceToPlayer(params: {
  skin: StoredSkinDef;
  recipient: StoredPlayer;
  acquiredVia: StoredOwnedSkin['acquiredVia'];
  fromPlayerName?: string | null;
}): { ok: true; instance: StoredOwnedSkin } | { ok: false; error: string } {
  const { skin, recipient, acquiredVia, fromPlayerName = null } = params;
  if (skin.maxSupply !== null && skin.soldCount >= skin.maxSupply) {
    return { ok: false, error: 'Bu skin tugagan!' };
  }
  skin.soldCount += 1;
  const instance: StoredOwnedSkin = {
    instanceId: `si_${crypto.randomBytes(6).toString('hex')}`,
    skinId: skin.id,
    serialNumber: skin.maxSupply !== null ? skin.soldCount : null,
    maxSupplySnapshot: skin.maxSupply,
    acquiredVia,
    fromPlayerName,
    acquiredAt: Date.now(),
  };
  if (!Array.isArray(recipient.ownedSkins)) recipient.ownedSkins = [];
  recipient.ownedSkins.unshift(instance);
  recipient.updatedAt = Date.now();
  return { ok: true, instance };
}

function getPlayerInviteStats(playerId: string) {
  const invited = Object.values(storeData.players).filter((p) => p.referredBy === playerId);
  return {
    totalInvites: invited.length,
    activeInvites: invited.filter((p) => p.gamesPlayed >= 1).length,
  };
}

function computeReferralLeaderboard(limit = 15) {
  return Object.values(storeData.players)
    .map((p) => {
      const s = getPlayerInviteStats(p.id);
      return {
        playerId: p.id,
        name: p.name,
        username: p.username,
        activeInvites: s.activeInvites,
        totalInvites: s.totalInvites,
        rating: p.rating,
      };
    })
    .filter((r) => r.totalInvites > 0)
    .sort((a, b) => b.activeInvites - a.activeInvites || b.totalInvites - a.totalInvites || b.rating - a.rating)
    .slice(0, limit)
    .map((r, i) => ({ position: i + 1, ...r }));
}

function buildAllSkinOwners() {
  const skinMap = new Map(storeData.skins.map((s) => [s.id, s]));
  const rows: Array<{
    instanceId: string;
    skinId: string;
    skinName: string;
    serialNumber: number | null;
    maxSupplySnapshot: number | null;
    ownerId: string;
    ownerName: string;
    ownerUsername: string | null;
    acquiredVia: StoredOwnedSkin['acquiredVia'];
    fromPlayerName: string | null;
    acquiredAt: number;
  }> = [];
  for (const pl of Object.values(storeData.players)) {
    for (const inst of pl.ownedSkins || []) {
      const def = skinMap.get(inst.skinId);
      rows.push({
        instanceId: inst.instanceId,
        skinId: inst.skinId,
        skinName: def?.name || 'Maxsus skin',
        serialNumber: inst.serialNumber,
        maxSupplySnapshot: inst.maxSupplySnapshot,
        ownerId: pl.id,
        ownerName: pl.name,
        ownerUsername: pl.username,
        acquiredVia: inst.acquiredVia,
        fromPlayerName: inst.fromPlayerName,
        acquiredAt: inst.acquiredAt,
      });
    }
  }
  return rows.sort((a, b) => b.acquiredAt - a.acquiredAt);
}

function paymentGatewaysStatus() {
  return {
    stars: Boolean(getTelegramBotToken() && storeData.adminConfig.donationSettings.starsEnabled),
    clickMerchant: Boolean(process.env.CLICK_MERCHANT_ID && process.env.CLICK_SERVICE_ID),
    paymeMerchant: Boolean(process.env.PAYME_MERCHANT_ID),
  };
}

function recordTelegramSubscriber(params: {
  chatId: number;
  userId?: number;
  firstName?: string;
  lastName?: string;
  username?: string | null;
  refCode?: string | null;
  action?: string;
}): TelegramSubscriber {
  const now = Date.now();
  const tgId = params.userId ?? params.chatId;
  const playerId = `tg_${tgId}`;
  const cleanName =
    [params.firstName?.trim(), params.lastName?.trim()].filter(Boolean).join(' ').trim().slice(0, 32) || 'Shaxmatchi';
  const cleanUsername = params.username ? params.username.trim().slice(0, 32) : null;
  const existing = storeData.telegramSubscribers[playerId];
  if (existing) {
    existing.chatId = params.chatId;
    existing.firstName = cleanName;
    if (cleanUsername !== null) existing.username = cleanUsername;
    if (params.action) existing.lastAction = params.action;
    existing.interactionsCount += 1;
    existing.lastActiveAt = now;
    existing.blocked = false;
  } else {
    storeData.telegramSubscribers[playerId] = {
      playerId,
      chatId: params.chatId,
      firstName: cleanName,
      username: cleanUsername,
      lastAction: params.action || '/start',
      interactionsCount: 1,
      joinedAt: now,
      lastActiveAt: now,
      blocked: false,
      refCode: params.refCode || null,
    };
  }
  upsertPlayer({
    id: playerId,
    name: cleanName,
    username: cleanUsername,
    isTelegram: true,
    refCode: params.refCode || null,
  });
  return storeData.telegramSubscribers[playerId];
}

// Active AI match anti-replay tracker
const activeAiMatches = new Map<string, { playerId: string; difficulty: string; createdAt: number }>();

// Online duel rooms (in-memory)
interface DuelRoom {
  roomId: string;
  chess: Chess;
  whiteId: string;
  blackId: string | null;
  whiteToken: string;
  blackToken: string | null;
  status: 'waiting' | 'playing' | 'finished';
  winner: 'w' | 'b' | null;
  endReason: string | null;
  chat: ChatMessage[];
  sockets: Map<string, WebSocket>;
  updatedAt: number;
}
const duelRooms = new Map<string, DuelRoom>();

function startServer(): void {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  function broadcastPublicChat(msg: ChatMessage) {
    const payload = JSON.stringify({ type: 'chat:message', payload: msg });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(payload);
    }
  }

  function serializeRoom(room: DuelRoom, forPlayerId: string) {
    const w = storeData.players[room.whiteId];
    const b = room.blackId ? storeData.players[room.blackId] : null;
    const isWhite = forPlayerId === room.whiteId;
    return {
      roomId: room.roomId,
      roomToken: isWhite ? room.whiteToken : room.blackToken,
      myColor: isWhite ? 'w' : room.blackId === forPlayerId ? 'b' : null,
      status: room.status,
      fen: room.chess.fen(),
      turn: room.chess.turn(),
      winner: room.winner,
      endReason: room.endReason,
      white: w ? { id: w.id, name: w.name, rating: w.rating } : null,
      black: b ? { id: b.id, name: b.name, rating: b.rating } : null,
      chat: room.chat.slice(-40),
    };
  }

  function broadcastRoomState(room: DuelRoom) {
    for (const [pid, ws] of room.sockets.entries()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'room:state', payload: serializeRoom(room, pid) }));
      }
    }
  }

  wss.on('connection', (ws) => {
    let boundPlayerId: string | null = null;
    let boundRoomId: string | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; payload?: Record<string, unknown> };
        const payload = msg.payload || {};
        const token = typeof payload.sessionToken === 'string' ? payload.sessionToken : null;
        if (token) {
          const v = verifyToken(token, 'player');
          if (v) boundPlayerId = v.sub;
        }

        if (msg.type === 'room:resume') {
          const roomId = typeof payload.roomId === 'string' ? payload.roomId.toUpperCase() : '';
          const room = duelRooms.get(roomId);
          if (room && boundPlayerId) {
            boundRoomId = room.roomId;
            room.sockets.set(boundPlayerId, ws);
            ws.send(JSON.stringify({ type: 'room:state', payload: serializeRoom(room, boundPlayerId) }));
          }
          ws.send(JSON.stringify({ type: 'chat:history', payload: storeData.chatMessages.slice(-50) }));
          return;
        }

        if (!boundPlayerId || !storeData.players[boundPlayerId]) return;
        const player = storeData.players[boundPlayerId];

        if (msg.type === 'chat:send') {
          const text = String(payload.text || '').trim().slice(0, 300);
          if (!text) return;
          const entry: ChatMessage = {
            id: `msg_${crypto.randomBytes(4).toString('hex')}`,
            playerId: player.id,
            name: player.name,
            rating: player.rating,
            shortTitle: computeRank(player.rating).shortTitle,
            text,
            createdAt: Date.now(),
          };
          storeData.chatMessages.push(entry);
          if (storeData.chatMessages.length > 200) storeData.chatMessages.splice(0, 50);
          persistStore();
          broadcastPublicChat(entry);
          return;
        }

        if (msg.type === 'room:create') {
          const roomId = crypto.randomBytes(3).toString('hex').toUpperCase();
          const room: DuelRoom = {
            roomId,
            chess: new Chess(),
            whiteId: player.id,
            blackId: null,
            whiteToken: crypto.randomBytes(8).toString('hex'),
            blackToken: null,
            status: 'waiting',
            winner: null,
            endReason: null,
            chat: [],
            sockets: new Map([[player.id, ws]]),
            updatedAt: Date.now(),
          };
          duelRooms.set(roomId, room);
          boundRoomId = roomId;
          broadcastRoomState(room);
          return;
        }

        if (msg.type === 'room:join') {
          const roomId = String(payload.roomId || '').trim().toUpperCase();
          const room = duelRooms.get(roomId);
          if (!room) {
            ws.send(JSON.stringify({ type: 'error', payload: { message: 'Xona topilmadi' } }));
            return;
          }
          if (room.whiteId !== player.id && !room.blackId) {
            room.blackId = player.id;
            room.blackToken = crypto.randomBytes(8).toString('hex');
            room.status = 'playing';
          }
          boundRoomId = roomId;
          room.sockets.set(player.id, ws);
          room.updatedAt = Date.now();
          broadcastRoomState(room);
          return;
        }

        if (msg.type === 'room:move' && boundRoomId) {
          const room = duelRooms.get(boundRoomId);
          if (!room || room.status !== 'playing') return;
          const expectedId = room.chess.turn() === 'w' ? room.whiteId : room.blackId;
          if (expectedId !== player.id) return;
          const from = String(payload.from || '');
          const to = String(payload.to || '');
          const promotion = typeof payload.promotion === 'string' ? payload.promotion : undefined;
          const mv = room.chess.move({ from, to, promotion });
          if (!mv) return;
          room.updatedAt = Date.now();
          if (room.chess.isGameOver()) {
            room.status = 'finished';
            if (room.chess.isCheckmate()) {
              room.winner = mv.color;
              room.endReason = 'checkmate';
            } else {
              room.winner = null;
              room.endReason = 'draw';
            }
          }
          for (const [, sock] of room.sockets.entries()) {
            if (sock.readyState === WebSocket.OPEN) {
              sock.send(
                JSON.stringify({
                  type: 'room:moved',
                  payload: { from, to, promotion, fen: room.chess.fen(), san: mv.san },
                }),
              );
            }
          }
          broadcastRoomState(room);
          return;
        }

        if (msg.type === 'room:resign' && boundRoomId) {
          const room = duelRooms.get(boundRoomId);
          if (!room || room.status !== 'playing') return;
          room.status = 'finished';
          room.winner = player.id === room.whiteId ? 'b' : 'w';
          room.endReason = 'resign';
          broadcastRoomState(room);
          return;
        }

        if (msg.type === 'room:chat_send' && boundRoomId) {
          const room = duelRooms.get(boundRoomId);
          const text = String(payload.text || '').trim().slice(0, 300);
          if (!room || !text) return;
          const entry: ChatMessage = {
            id: `rm_${crypto.randomBytes(4).toString('hex')}`,
            playerId: player.id,
            name: player.name,
            rating: player.rating,
            shortTitle: computeRank(player.rating).shortTitle,
            text,
            createdAt: Date.now(),
          };
          room.chat.push(entry);
          broadcastRoomState(room);
          return;
        }

        if (msg.type === 'room:leave' && boundRoomId) {
          const room = duelRooms.get(boundRoomId);
          room?.sockets.delete(player.id);
          boundRoomId = null;
        }
      } catch {
        // Ignore malformed WS packets
      }
    });
  });

  // Health & Public App Config
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  app.get('/api/app-config', (_req: Request, res: Response) => {
    res.json({
      botUsername: cachedBotUsername || null,
      sponsorBanner: storeData.adminConfig.sponsorBanner,
      donationSettings: storeData.adminConfig.donationSettings,
      paymentGateways: paymentGatewaysStatus(),
      mandatoryChannelsCount: storeData.adminConfig.mandatoryChannels.length,
    });
  });

  // Player Session (Telegram verified auto-login + Real-name / @username cookie login)
  app.post('/api/player/session', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      initData?: string;
      displayName?: string;
      refCode?: string;
      explicitName?: boolean;
    };
    const cleanRef =
      typeof body.refCode === 'string' && /^[A-Za-z0-9_-]{2,32}$/.test(body.refCode.trim())
        ? body.refCode.trim().toUpperCase()
        : null;
    const verifiedTg = verifyTelegramInitData(body.initData || '');

    if (verifiedTg) {
      recordTelegramSubscriber({
        chatId: verifiedTg.id,
        userId: verifiedTg.id,
        firstName: verifiedTg.firstName,
        username: verifiedTg.username ?? undefined,
        refCode: cleanRef,
        action: "WebApp (3D O'yin)",
      });
      const player = storeData.players[`tg_${verifiedTg.id}`]!;
      if (player.isBanned) {
        res.status(403).json({
          banned: true,
          banReason: player.banReason || "Akkauntingiz administrator tomonidan bloklangan.",
        });
        return;
      }
      const sessionToken = signToken({
        sub: player.id,
        role: 'player',
        exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
      });
      setPlayerSessionCookie(res, req, sessionToken);
      res.json({ profile: toPlayerProfile(player), sessionToken });
      return;
    }

    const existingBearer = extractBearer(req);
    const cookieToken = isSameOriginForCookie(req) ? extractCookieValue(req, PLAYER_COOKIE_NAME) : null;
    const verifiedSession =
      (existingBearer ? verifyToken(existingBearer, 'player') : null) ||
      (cookieToken ? verifyToken(cookieToken, 'player') : null);

    const submittedName = sanitizeRealDisplayName(body.displayName);
    const isRealName = submittedName.length >= 2 && !/^mehmon\b/i.test(submittedName);
    const submittedHandle =
      submittedName.startsWith('@') && /^@[A-Za-z0-9_]{3,31}$/.test(submittedName)
        ? submittedName.slice(1)
        : null;

    if (verifiedSession) {
      const existing = storeData.players[verifiedSession.sub];
      if (existing) {
        const needsUpgradeFromGuest = /^mehmon\b/i.test(existing.name || '');
        if (needsUpgradeFromGuest && !isRealName && !existing.isTelegram) {
          res.json({ needsName: true });
          return;
        }
        const nextName =
          (body.explicitName || needsUpgradeFromGuest) && isRealName ? submittedName : existing.name;
        const nextUsername =
          !existing.isTelegram && (body.explicitName || needsUpgradeFromGuest) && submittedHandle
            ? submittedHandle
            : existing.username;
        const player = upsertPlayer({
          id: existing.id,
          name: nextName,
          username: nextUsername,
          isTelegram: existing.isTelegram,
          refCode: cleanRef,
        });
        if (player.isBanned) {
          res.status(403).json({
            banned: true,
            banReason: player.banReason || "Akkauntingiz administrator tomonidan bloklangan.",
          });
          return;
        }
        const sessionToken = signToken({
          sub: player.id,
          role: 'player',
          exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
        });
        setPlayerSessionCookie(res, req, sessionToken);
        res.json({ profile: toPlayerProfile(player), sessionToken });
        return;
      }
    }

    if (!isRealName) {
      res.json({ needsName: true });
      return;
    }

    const playerId = `u_${crypto.randomBytes(6).toString('hex')}`;
    const player = upsertPlayer({
      id: playerId,
      name: submittedName,
      username: submittedHandle,
      isTelegram: false,
      refCode: cleanRef,
    });
    const sessionToken = signToken({
      sub: player.id,
      role: 'player',
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });
    setPlayerSessionCookie(res, req, sessionToken);
    res.json({ profile: toPlayerProfile(player), sessionToken });
  });

  // Subscription check
  app.post('/api/subscription/check', async (req: Request, res: Response) => {
    const channels = storeData.adminConfig.mandatoryChannels;
    if (channels.length === 0) {
      res.json({ subscribed: true, missingChannels: [] });
      return;
    }
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    const token = getTelegramBotToken();
    if (!verified || !verified.sub.startsWith('tg_') || !token) {
      res.json({ subscribed: true, missingChannels: [] });
      return;
    }
    const userId = Number(verified.sub.slice(3));
    const missing: MandatoryChannel[] = [];
    for (const ch of channels) {
      const check = await callTelegramApi<{ status?: string }>(token, 'getChatMember', {
        chat_id: ch.chatId,
        user_id: userId,
      });
      const st = check.result?.status || '';
      if (!check.ok || st === 'left' || st === 'kicked') {
        missing.push(ch);
      }
    }
    res.json({ subscribed: missing.length === 0, missingChannels: missing });
  });

  // Leaderboard
  app.get('/api/leaderboard', (req: Request, res: Response) => {
    const sort = String(req.query.sort || 'rating');
    const q = String(req.query.q || '').trim().toLowerCase();
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    const all = Object.values(storeData.players).filter((p) => !p.isBanned);

    all.sort((a, b) => {
      if (sort === 'coins') return b.coins - a.coins || b.rating - a.rating;
      if (sort === 'wins') return b.wins - a.wins || b.rating - a.rating;
      return b.rating - a.rating || b.wins - a.wins;
    });

    const filtered = q
      ? all.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.username && p.username.toLowerCase().includes(q)),
        )
      : all;

    const myIdx = verified ? all.findIndex((p) => p.id === verified.sub) : -1;
    const me = verified ? storeData.players[verified.sub] ?? null : null;

    res.json({
      entries: filtered.slice(0, 100).map((p, idx) => ({
        position: idx + 1,
        id: p.id,
        name: p.name,
        username: p.username,
        rating: p.rating,
        lastRatingDelta: p.lastRatingDelta,
        coins: p.coins,
        wins: p.wins,
        draws: p.draws,
        losses: p.losses,
        gamesPlayed: p.gamesPlayed,
        rank: computeRank(p.rating),
      })),
      myPosition: myIdx >= 0 ? myIdx + 1 : null,
      totalPlayers: all.length,
      myProfile: me ? toPlayerProfile(me) : null,
    });
  });

  // AI Match Start & Complete (server-authoritative Elo & coin rewards)
  app.post('/api/match/ai/start', (req: Request, res: Response) => {
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    if (!verified) {
      res.status(401).json({ error: 'Sessiya topilmadi' });
      return;
    }
    const difficulty = String((req.body as { difficulty?: string })?.difficulty || 'medium');
    const matchId = `ai_${crypto.randomBytes(6).toString('hex')}`;
    activeAiMatches.set(matchId, { playerId: verified.sub, difficulty, createdAt: Date.now() });
    res.json({ matchId });
  });

  app.post('/api/match/ai/complete', (req: Request, res: Response) => {
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    if (!verified) {
      res.status(401).json({ error: 'Sessiya topilmadi' });
      return;
    }
    const player = storeData.players[verified.sub];
    if (!player) {
      res.status(404).json({ error: "O'yinchi topilmadi" });
      return;
    }
    const body = (req.body || {}) as { matchId?: string; moves?: string[] };
    const match = body.matchId ? activeAiMatches.get(body.matchId) : null;
    if (!match || match.playerId !== player.id) {
      res.status(400).json({ error: "O'yin sessiyasi topilmadi" });
      return;
    }
    activeAiMatches.delete(body.matchId!);

    const chess = new Chess();
    for (const san of Array.isArray(body.moves) ? body.moves.slice(0, 400) : []) {
      try {
        chess.move(san);
      } catch {
        break;
      }
    }
    if (!chess.isGameOver()) {
      res.json({ ok: true, profile: toPlayerProfile(player) });
      return;
    }

    const botRating = match.difficulty === 'easy' ? 400 : match.difficulty === 'hard' ? 1600 : 1000;
    let score = 0.5;
    if (chess.isCheckmate()) {
      score = chess.turn() === 'b' ? 1 : 0;
    }
    const expected = 1 / (1 + Math.pow(10, (botRating - player.rating) / 400));
    const delta = Math.round(28 * (score - expected));
    player.rating = Math.max(100, player.rating + delta);
    player.peakRating = Math.max(player.peakRating, player.rating);
    player.lastRatingDelta = delta;
    player.ratingHistory.push(player.rating);
    if (player.ratingHistory.length > 30) player.ratingHistory.shift();
    player.gamesPlayed += 1;
    if (score === 1) {
      player.wins += 1;
      player.coins += match.difficulty === 'hard' ? 60 : match.difficulty === 'medium' ? 35 : 20;
    } else if (score === 0) {
      player.losses += 1;
      player.coins += 5;
    } else {
      player.draws += 1;
      player.coins += 15;
    }
    player.updatedAt = Date.now();
    persistStore();
    res.json({ ok: true, profile: toPlayerProfile(player), delta });
  });

  // Promo & Banner
  app.post('/api/promo/banner-click', (_req: Request, res: Response) => {
    storeData.adminConfig.sponsorBanner.clicks += 1;
    persistStore();
    res.json({ ok: true });
  });

  app.post('/api/promo/redeem', (req: Request, res: Response) => {
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    if (!verified) {
      res.status(401).json({ error: 'Sessiya topilmadi' });
      return;
    }
    const player = storeData.players[verified.sub];
    if (!player) {
      res.status(404).json({ error: "O'yinchi topilmadi" });
      return;
    }
    const code = String((req.body as { code?: string })?.code || '').trim().toUpperCase();
    const promo = storeData.promos.find((p) => p.code === code && p.active);
    if (!promo) {
      res.status(404).json({ error: 'Promokod topilmadi' });
      return;
    }
    if (promo.usedCount >= promo.maxUses) {
      res.status(409).json({ error: 'Promokod tugagan' });
      return;
    }
    if (player.redeemedPromos.includes(code)) {
      res.status(409).json({ error: 'Bu promokod avval ishlatilgan' });
      return;
    }
    promo.usedCount += 1;
    player.redeemedPromos.push(code);
    player.coins += promo.coins;
    if (promo.ratingBonus) {
      player.rating += promo.ratingBonus;
      player.peakRating = Math.max(player.peakRating, player.rating);
    }
    persistStore();
    res.json({
      ok: true,
      coinsAdded: promo.coins,
      ratingAdded: promo.ratingBonus,
      profile: toPlayerProfile(player),
    });
  });

  // Donations
  app.get('/api/donations/supporters', (_req: Request, res: Response) => {
    const supporters = storeData.donations
      .filter((d) => d.status === 'approved')
      .slice(0, 50)
      .map((d) => ({
        id: d.id,
        playerName: d.playerName,
        username: d.username,
        amount: d.amount,
        currency: d.currency,
        method: d.method,
        createdAt: d.createdAt,
      }));
    res.json({ supporters });
  });

  app.post('/api/donations/checkout', (req: Request, res: Response) => {
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    if (!verified) {
      res.status(401).json({ error: 'Sessiya topilmadi' });
      return;
    }
    const player = storeData.players[verified.sub];
    if (!player) {
      res.status(404).json({ error: "O'yinchi topilmadi" });
      return;
    }
    const body = (req.body || {}) as { method?: string; amount?: number; note?: string };
    const amount = Math.max(1000, Math.min(100_000_000, Math.round(Number(body.amount) || 0)));
    const id = `don_${crypto.randomBytes(6).toString('hex')}`;
    const record: DonationRecord = {
      id,
      playerId: player.id,
      playerName: player.name,
      username: player.username,
      method: body.method === 'click' || body.method === 'payme' ? body.method : 'card',
      amount,
      currency: 'UZS',
      coinsGranted: Math.max(10, Math.round(amount / 100)),
      status: 'pending',
      note: body.note ? String(body.note).slice(0, 200) : null,
      createdAt: Date.now(),
      resolvedAt: null,
    };
    storeData.donations.unshift(record);
    persistStore();
    res.json({ ok: true, donation: record });
  });

  app.post('/api/donations/stars-invoice', async (req: Request, res: Response) => {
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    if (!verified) {
      res.status(401).json({ error: 'Sessiya topilmadi' });
      return;
    }
    const token = getTelegramBotToken();
    if (!token || !storeData.adminConfig.donationSettings.starsEnabled) {
      res.status(400).json({ error: 'Telegram Stars ulanmagan' });
      return;
    }
    const amountStars = Math.max(1, Math.min(25_000, Math.round(Number((req.body as { amount?: number })?.amount) || 50)));
    const inv = await callTelegramApi<string>(token, 'createInvoiceLink', {
      title: 'Sehrli Shaxmat — Qo‘llab-quvvatlash',
      description: `${amountStars} Telegram Stars homiylik`,
      payload: `don_${verified.sub}_${Date.now()}`,
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: 'Homiylik', amount: amountStars }],
    });
    if (!inv.ok || !inv.result) {
      res.status(502).json({ error: inv.description || 'Stars havolasini yaratib bo‘lmadi' });
      return;
    }
    res.json({ invoiceUrl: inv.result });
  });

  app.get('/api/donations/status/:id', (req: Request, res: Response) => {
    const d = storeData.donations.find((x) => x.id === req.params.id);
    if (!d) {
      res.status(404).json({ error: 'Topilmadi' });
      return;
    }
    res.json({ id: d.id, status: d.status });
  });

  app.get('/api/donations/:id', (req: Request, res: Response) => {
    const d = storeData.donations.find((x) => x.id === req.params.id);
    if (!d) {
      res.status(404).json({ error: 'Topilmadi' });
      return;
    }
    res.json({ donation: d });
  });

  // Skins Shop, Equip, Gift & Stars Invoice
  app.get('/api/skins/shop', (req: Request, res: Response) => {
    pruneExpiredSkinOrders();
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    const player = verified ? storeData.players[verified.sub] ?? null : null;
    const inviteCode = player ? ensurePlayerInviteCode(player) : '';
    const appUrl = resolvePublicAppUrl(req);
    const myInviteUrl = inviteCode
      ? cachedBotUsername
        ? `https://t.me/${cachedBotUsername}?start=ref_${inviteCode}`
        : `${appUrl.replace(/\/$/, '')}/?ref=${inviteCode}`
      : '';
    const stats = player ? getPlayerInviteStats(player.id) : { activeInvites: 0, totalInvites: 0 };
    const ownedSkinIds = new Set(player ? (player.ownedSkins || []).map((o) => o.skinId) : []);

    res.json({
      skins: storeData.skins.filter((s) => s.active || ownedSkinIds.has(s.id)).map(serializeSkinForClient),
      myOwnedSkins: player ? player.ownedSkins || [] : [],
      equippedSkins: player ? player.equippedSkins || {} : {},
      myCoins: player ? player.coins : 0,
      myInviteCode: inviteCode,
      myInviteUrl,
      myActiveInvites: stats.activeInvites,
      myTotalInvites: stats.totalInvites,
      starsAvailable: Boolean(getTelegramBotToken() && storeData.adminConfig.donationSettings.starsEnabled),
      referralLeaderboard: computeReferralLeaderboard(15),
    });
  });

  app.post('/api/skins/buy-coins', (req: Request, res: Response) => {
    pruneExpiredSkinOrders();
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    if (!verified) {
      res.status(401).json({ error: 'Sessiya topilmadi' });
      return;
    }
    const player = storeData.players[verified.sub];
    if (!player) {
      res.status(404).json({ error: "O'yinchi topilmadi" });
      return;
    }
    const skin = storeData.skins.find((s) => s.id === String((req.body as { skinId?: string })?.skinId || '') && s.active);
    if (!skin) {
      res.status(404).json({ error: 'Skin topilmadi' });
      return;
    }
    if (skin.saleMode === 'referral_contest' || skin.priceCoins <= 0) {
      res.status(400).json({ error: 'Bu skin koin bilan sotilmaydi' });
      return;
    }
    const reserved = getActiveReservedCount(skin.id);
    if (skin.maxSupply !== null && skin.soldCount + reserved >= skin.maxSupply) {
      res.status(409).json({ error: 'Bu skin tugagan!' });
      return;
    }
    if (player.coins < skin.priceCoins) {
      res.status(400).json({ error: 'Koin yetarli emas' });
      return;
    }
    player.coins -= skin.priceCoins;
    const granted = grantSkinInstanceToPlayer({ skin, recipient: player, acquiredVia: 'coins' });
    if (!granted.ok) {
      player.coins += skin.priceCoins;
      res.status(409).json({ error: granted.error });
      return;
    }
    persistStore();
    res.json({ ok: true, instance: granted.instance, profile: toPlayerProfile(player), skin: serializeSkinForClient(skin) });
  });

  app.post('/api/skins/stars-invoice', async (req: Request, res: Response) => {
    pruneExpiredSkinOrders();
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    if (!verified) {
      res.status(401).json({ error: 'Sessiya topilmadi' });
      return;
    }
    const token = getTelegramBotToken();
    if (!token || !storeData.adminConfig.donationSettings.starsEnabled) {
      res.status(400).json({ error: 'Telegram Stars ulanmagan' });
      return;
    }
    const skin = storeData.skins.find((s) => s.id === String((req.body as { skinId?: string })?.skinId || '') && s.active);
    if (!skin || skin.saleMode === 'referral_contest' || skin.priceStars <= 0) {
      res.status(400).json({ error: 'Bu skin Stars bilan sotilmaydi' });
      return;
    }
    if (skin.maxSupply !== null && skin.soldCount + getActiveReservedCount(skin.id) >= skin.maxSupply) {
      res.status(409).json({ error: 'Bu skin tugagan!' });
      return;
    }
    const orderId = `skinord_${crypto.randomBytes(6).toString('hex')}`;
    const order: StoredSkinOrder = {
      id: orderId,
      skinId: skin.id,
      playerId: verified.sub,
      amountStars: skin.priceStars,
      status: 'pending',
      expiresAt: Date.now() + 10 * 60 * 1000,
      createdAt: Date.now(),
      resolvedAt: null,
    };
    storeData.skinOrders.unshift(order);
    persistStore();
    const inv = await callTelegramApi<string>(token, 'createInvoiceLink', {
      title: `Sehrli Shaxmat — ${skin.name}`.slice(0, 32),
      description: (skin.description || `${skin.name} skini`).slice(0, 250),
      payload: orderId,
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: skin.name.slice(0, 32), amount: skin.priceStars }],
    });
    if (!inv.ok || !inv.result) {
      order.status = 'cancelled';
      order.resolvedAt = Date.now();
      persistStore();
      res.status(502).json({ error: inv.description || 'Stars havolasini yaratib bo‘lmadi' });
      return;
    }
    res.json({ invoiceUrl: inv.result, orderId });
  });

  app.post('/api/skins/equip', (req: Request, res: Response) => {
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    if (!verified) {
      res.status(401).json({ error: 'Sessiya topilmadi' });
      return;
    }
    const player = storeData.players[verified.sub];
    if (!player) {
      res.status(404).json({ error: "O'yinchi topilmadi" });
      return;
    }
    const body = (req.body || {}) as { instanceId?: string; equip?: boolean };
    const instanceId = String(body.instanceId || '').trim();
    const owned = (player.ownedSkins || []).find((o) => o.instanceId === instanceId);
    if (!owned) {
      res.status(404).json({ error: 'Bu skin sizda topilmadi' });
      return;
    }
    const skin = storeData.skins.find((s) => s.id === owned.skinId);
    if (!skin) {
      res.status(404).json({ error: 'Skin topilmadi' });
      return;
    }
    if (!player.equippedSkins) player.equippedSkins = {};
    if (body.equip === false || player.equippedSkins[skin.pieceSlot] === instanceId) {
      delete player.equippedSkins[skin.pieceSlot];
    } else {
      player.equippedSkins[skin.pieceSlot] = instanceId;
    }
    player.updatedAt = Date.now();
    persistStore();
    res.json({ ok: true, equippedSkins: player.equippedSkins, profile: toPlayerProfile(player) });
  });

  app.post('/api/skins/gift', (req: Request, res: Response) => {
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'player') : null;
    if (!verified) {
      res.status(401).json({ error: 'Sessiya topilmadi' });
      return;
    }
    const sender = storeData.players[verified.sub];
    if (!sender) {
      res.status(404).json({ error: "O'yinchi topilmadi" });
      return;
    }
    const body = (req.body || {}) as { instanceId?: string; recipient?: string };
    const idx = (sender.ownedSkins || []).findIndex((o) => o.instanceId === String(body.instanceId || '').trim());
    if (idx === -1) {
      res.status(404).json({ error: 'Skin sizda topilmadi' });
      return;
    }
    const inst = sender.ownedSkins[idx];
    const skin = storeData.skins.find((s) => s.id === inst.skinId);
    if (!skin || !skin.giftable) {
      res.status(400).json({ error: "Bu skinni sovg'a qilib bo'lmaydi" });
      return;
    }
    const recipient = findPlayerByIdentifier(String(body.recipient || ''));
    if (!recipient) {
      res.status(404).json({ error: "@username yoki ID bo'yicha o'yinchi topilmadi" });
      return;
    }
    if (recipient.id === sender.id) {
      res.status(400).json({ error: "O'zingizga sovg'a qila olmaysiz" });
      return;
    }
    sender.ownedSkins.splice(idx, 1);
    if (sender.equippedSkins?.[skin.pieceSlot] === inst.instanceId) {
      delete sender.equippedSkins[skin.pieceSlot];
    }
    inst.acquiredVia = 'gift';
    inst.fromPlayerName = sender.name;
    inst.acquiredAt = Date.now();
    if (!Array.isArray(recipient.ownedSkins)) recipient.ownedSkins = [];
    recipient.ownedSkins.unshift(inst);
    persistStore();
    notifyTelegramPlayer(
      recipient.id,
      `🎁 <b>Sizga sovg'a keldi!</b>\n<b>${escapeTelegramHtml(sender.name)}</b> sizga <b>${escapeTelegramHtml(skin.name)}</b> skinini sovg'a qildi!`,
    );
    res.json({ ok: true, recipientName: recipient.name, profile: toPlayerProfile(sender) });
  });

  // Admin Auth
  function hasEnvPin(): boolean {
    return Boolean((process.env.ADMIN_PIN || '').trim());
  }

  function hasAnyPin(): boolean {
    return hasEnvPin() || Boolean(storeData.adminPinHash);
  }

  app.get('/api/admin/status', (_req: Request, res: Response) => {
    res.json({
      hasPin: hasAnyPin(),
      needsClaim: !hasAnyPin(),
      envPinConfigured: hasEnvPin(),
      envTelegramAdminConfigured: Boolean(process.env.ADMIN_USERNAMES || process.env.ADMIN_CHAT_IDS),
    });
  });

  app.post('/api/admin/claim', (req: Request, res: Response) => {
    if (hasAnyPin()) {
      res.status(409).json({ error: "Admin PIN allaqachon o'rnatilgan" });
      return;
    }
    const pin = String((req.body as { pin?: string })?.pin || '').trim();
    if (pin.length < 4) {
      res.status(400).json({ error: "PIN kamida 4 ta belgidan iborat bo'lishi kerak" });
      return;
    }
    storeData.adminPinHash = hashPin(pin);
    persistStore();
    const adminToken = signToken({ sub: 'admin', role: 'admin', exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
    res.json({ ok: true, adminToken });
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    const body = (req.body || {}) as { pin?: string; initData?: string };
    if (body.initData) {
      const tg = verifyTelegramInitData(body.initData);
      if (tg && isTelegramUserAdmin(tg.id, tg.username)) {
        const adminToken = signToken({ sub: `tg_${tg.id}`, role: 'admin', exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
        res.json({ ok: true, adminToken });
        return;
      }
    }
    const pin = String(body.pin || '').trim();
    const envPin = (process.env.ADMIN_PIN || '').trim();
    let ok = false;
    if (envPin) {
      const a = Buffer.from(pin);
      const b = Buffer.from(envPin);
      ok = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (storeData.adminPinHash) {
      ok = verifyPinHash(pin, storeData.adminPinHash);
    }
    if (!ok) {
      res.status(401).json({ error: "PIN noto'g'ri" });
      return;
    }
    const adminToken = signToken({ sub: 'admin', role: 'admin', exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
    res.json({ ok: true, adminToken });
  });

  app.get('/api/admin/verify', (req: Request, res: Response) => {
    const bearer = extractBearer(req);
    const verified = bearer ? verifyToken(bearer, 'admin') : null;
    res.json({ valid: Boolean(verified) });
  });

  app.post('/api/admin/change-pin', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const newPin = String((req.body as { newPin?: string })?.newPin || '').trim();
    if (newPin.length < 4) {
      res.status(400).json({ error: "PIN kamida 4 belgidan iborat bo'lsin" });
      return;
    }
    storeData.adminPinHash = hashPin(newPin);
    persistStore();
    res.json({ ok: true });
  });

  app.post('/api/admin/forgot-pin', (_req: Request, res: Response) => {
    const token = getTelegramBotToken();
    const adminIds = parseList(process.env.ADMIN_CHAT_IDS);
    if (!token || adminIds.length === 0) {
      res.status(400).json({ error: 'ADMIN_CHAT_IDS yoki TELEGRAM_BOT_TOKEN sozlanmagan' });
      return;
    }
    const code = String(crypto.randomInt(100000, 999999));
    storeData.pendingPinReset = { code, expiresAt: Date.now() + 10 * 60 * 1000 };
    persistStore();
    for (const cid of adminIds) {
      void callTelegramApi(token, 'sendMessage', {
        chat_id: cid,
        text: `🔐 Admin PIN tiklash kodi: <b>${code}</b> (10 daqiqa amal qiladi)`,
        parse_mode: 'HTML',
      });
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/reset-pin', (req: Request, res: Response) => {
    const body = (req.body || {}) as { code?: string; newPin?: string };
    if (!storeData.pendingPinReset || Date.now() > storeData.pendingPinReset.expiresAt) {
      res.status(400).json({ error: 'Kod eskirgan' });
      return;
    }
    if (String(body.code || '').trim() !== storeData.pendingPinReset.code) {
      res.status(400).json({ error: "Kod noto'g'ri" });
      return;
    }
    const newPin = String(body.newPin || '').trim();
    if (newPin.length < 4) {
      res.status(400).json({ error: 'PIN kamida 4 belgidan iborat bo‘lsin' });
      return;
    }
    storeData.adminPinHash = hashPin(newPin);
    storeData.pendingPinReset = null;
    persistStore();
    res.json({ ok: true });
  });

  // Admin Overview & Management
  app.get('/api/admin/overview', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    res.json({
      botUsername: cachedBotUsername || null,
      totalPlayers: Object.keys(storeData.players).length,
      totalSubscribers: Object.keys(storeData.telegramSubscribers).length,
      pendingDonationsCount: storeData.donations.filter((d) => d.status === 'pending').length,
      openTicketsCount: storeData.tickets.filter((t) => t.status === 'open').length,
      activeRoomsCount: duelRooms.size,
      totalSkinsCount: storeData.skins.length,
    });
  });

  app.get('/api/admin/settings', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    res.json(storeData.adminConfig);
  });

  app.post('/api/admin/settings', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body || {}) as Partial<ArenaStore['adminConfig']>;
    if (typeof body.welcomeMessage === 'string') storeData.adminConfig.welcomeMessage = body.welcomeMessage;
    if (Array.isArray(body.mandatoryChannels)) storeData.adminConfig.mandatoryChannels = body.mandatoryChannels;
    if (body.sponsorBanner) {
      storeData.adminConfig.sponsorBanner = { ...storeData.adminConfig.sponsorBanner, ...body.sponsorBanner };
    }
    if (body.donationSettings) {
      storeData.adminConfig.donationSettings = { ...storeData.adminConfig.donationSettings, ...body.donationSettings };
    }
    persistStore();
    res.json(storeData.adminConfig);
  });

  app.get('/api/admin/donations', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    res.json({ donations: storeData.donations, paymentGateways: paymentGatewaysStatus() });
  });

  app.post('/api/admin/donations/:id/approve', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const d = storeData.donations.find((x) => x.id === req.params.id);
    if (!d) {
      res.status(404).json({ error: 'Topilmadi' });
      return;
    }
    if (d.status !== 'approved') {
      d.status = 'approved';
      d.resolvedAt = Date.now();
      const pl = storeData.players[d.playerId];
      if (pl) {
        pl.coins += d.coinsGranted;
        pl.updatedAt = Date.now();
      }
      persistStore();
    }
    res.json({ ok: true, donation: d });
  });

  app.post('/api/admin/donations/:id/reject', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const d = storeData.donations.find((x) => x.id === req.params.id);
    if (!d) {
      res.status(404).json({ error: 'Topilmadi' });
      return;
    }
    d.status = 'rejected';
    d.resolvedAt = Date.now();
    persistStore();
    res.json({ ok: true, donation: d });
  });

  app.get('/api/admin/broadcasts', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    res.json({ broadcasts: storeData.broadcasts });
  });

  app.post('/api/admin/broadcast', async (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const text = String((req.body as { text?: string })?.text || '').trim();
    if (!text) {
      res.status(400).json({ error: 'Matn kiriting' });
      return;
    }
    const token = getTelegramBotToken();
    let sent = 0;
    if (token) {
      for (const sub of Object.values(storeData.telegramSubscribers)) {
        if (sub.blocked) continue;
        const r = await callTelegramApi(token, 'sendMessage', { chat_id: sub.chatId, text });
        if (r.ok) sent += 1;
      }
    }
    const rec = { id: `bc_${crypto.randomBytes(4).toString('hex')}`, text, sentCount: sent, createdAt: Date.now() };
    storeData.broadcasts.unshift(rec);
    persistStore();
    res.json({ ok: true, broadcast: rec });
  });

  app.get('/api/admin/players', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const q = String(req.query.q || '').trim().toLowerCase();
    const players = Object.values(storeData.players)
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.username && p.username.toLowerCase().includes(q)) ||
          p.id.toLowerCase().includes(q),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 200);
    res.json({ players });
  });

  app.post('/api/admin/players/:id/adjust', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const pl = storeData.players[req.params.id];
    if (!pl) {
      res.status(404).json({ error: "O'yinchi topilmadi" });
      return;
    }
    const body = (req.body || {}) as {
      coinsDelta?: number;
      ratingDelta?: number;
      isBanned?: boolean;
      banReason?: string | null;
    };
    if (typeof body.coinsDelta === 'number' && Number.isFinite(body.coinsDelta)) {
      pl.coins = Math.max(0, pl.coins + Math.round(body.coinsDelta));
    }
    if (typeof body.ratingDelta === 'number' && Number.isFinite(body.ratingDelta)) {
      pl.rating = Math.max(100, pl.rating + Math.round(body.ratingDelta));
      pl.peakRating = Math.max(pl.peakRating, pl.rating);
    }
    if (typeof body.isBanned === 'boolean') {
      pl.isBanned = body.isBanned;
      pl.banReason = body.isBanned ? String(body.banReason || 'Admin qarori') : null;
    }
    pl.updatedAt = Date.now();
    persistStore();
    res.json({ ok: true, player: pl });
  });

  app.get('/api/admin/subscribers', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const q = String(req.query.q || '').trim().toLowerCase();
    const subscribers = Object.values(storeData.telegramSubscribers)
      .filter(
        (s) =>
          !q ||
          s.firstName.toLowerCase().includes(q) ||
          (s.username && s.username.toLowerCase().includes(q)),
      )
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
      .slice(0, 200);
    res.json({ subscribers });
  });

  app.get('/api/admin/export-players.csv', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const rows = ['id,name,username,rating,coins,wins,draws,losses,gamesPlayed'];
    for (const p of Object.values(storeData.players)) {
      const safe = (v: string) => `"${v.replace(/"/g, '""')}"`;
      rows.push([p.id, safe(p.name), safe(p.username || ''), p.rating, p.coins, p.wins, p.draws, p.losses, p.gamesPlayed].join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="players.csv"');
    res.send(rows.join('\n'));
  });

  app.delete('/api/admin/chat/:id', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    storeData.chatMessages = storeData.chatMessages.filter((m) => m.id !== req.params.id);
    persistStore();
    res.json({ ok: true });
  });

  app.get('/api/admin/promos', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    res.json({ promos: storeData.promos });
  });

  app.post('/api/admin/promos', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body || {}) as { code?: string; coins?: number; ratingBonus?: number; maxUses?: number };
    const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    if (!code) {
      res.status(400).json({ error: 'Kod kiriting' });
      return;
    }
    const promo: PromoCode = {
      code,
      coins: Math.max(0, Math.round(Number(body.coins) || 0)),
      ratingBonus: Math.max(0, Math.round(Number(body.ratingBonus) || 0)),
      maxUses: Math.max(1, Math.round(Number(body.maxUses) || 50)),
      usedCount: 0,
      active: true,
      createdAt: Date.now(),
    };
    storeData.promos.unshift(promo);
    persistStore();
    res.json({ ok: true, promo });
  });

  app.patch('/api/admin/promos/:code', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const p = storeData.promos.find((x) => x.code === req.params.code);
    if (!p) {
      res.status(404).json({ error: 'Topilmadi' });
      return;
    }
    if (typeof (req.body as { active?: boolean })?.active === 'boolean') {
      p.active = Boolean((req.body as { active?: boolean }).active);
    }
    persistStore();
    res.json({ ok: true, promo: p });
  });

  app.delete('/api/admin/promos/:code', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    storeData.promos = storeData.promos.filter((x) => x.code !== req.params.code);
    persistStore();
    res.json({ ok: true });
  });

  app.get('/api/admin/referrals', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    res.json({ referrals: storeData.referrals });
  });

  app.post('/api/admin/referrals', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body || {}) as { code?: string; label?: string };
    const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    if (!code) {
      res.status(400).json({ error: 'Kod kiriting' });
      return;
    }
    const ref: ReferralCampaign = { code, label: String(body.label || code).slice(0, 60), joins: 0, createdAt: Date.now() };
    storeData.referrals.unshift(ref);
    persistStore();
    res.json({ ok: true, referral: ref });
  });

  app.delete('/api/admin/referrals/:code', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    storeData.referrals = storeData.referrals.filter((x) => x.code !== req.params.code);
    persistStore();
    res.json({ ok: true });
  });

  app.get('/api/admin/tickets', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    res.json({ tickets: storeData.tickets });
  });

  app.post('/api/admin/tickets/:id/reply', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const t = storeData.tickets.find((x) => x.id === req.params.id);
    if (!t) {
      res.status(404).json({ error: 'Topilmadi' });
      return;
    }
    const reply = String((req.body as { reply?: string })?.reply || '').trim().slice(0, 1000);
    t.reply = reply;
    t.status = 'closed';
    t.updatedAt = Date.now();
    persistStore();
    notifyTelegramPlayer(t.playerId, `📩 <b>Admin javobi:</b>\n${escapeTelegramHtml(reply)}`);
    res.json({ ok: true, ticket: t });
  });

  app.delete('/api/admin/tickets/:id', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    storeData.tickets = storeData.tickets.filter((x) => x.id !== req.params.id);
    persistStore();
    res.json({ ok: true });
  });

  // Admin Skin Management
  app.get('/api/admin/skins', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    pruneExpiredSkinOrders();
    res.json({
      skins: storeData.skins.map(serializeSkinForClient),
      owners: buildAllSkinOwners(),
      referralLeaderboard: computeReferralLeaderboard(30),
    });
  });

  app.post('/api/admin/skins', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body || {}) as Partial<StoredSkinDef>;
    const name = String(body.name || '').trim().slice(0, 48);
    if (!name) {
      res.status(400).json({ error: 'Skin nomini kiriting' });
      return;
    }
    const visualKey: SkinVisualKey = VALID_VISUAL_KEYS.has(body.visualKey as SkinVisualKey)
      ? (body.visualKey as SkinVisualKey)
      : 'ice_shamshir';
    const pieceSlot: SkinPieceSlot = VALID_PIECE_SLOTS.has(body.pieceSlot as SkinPieceSlot)
      ? (body.pieceSlot as SkinPieceSlot)
      : 'q_b';
    const saleMode: SkinSaleMode = VALID_SALE_MODES.has(body.saleMode as SkinSaleMode)
      ? (body.saleMode as SkinSaleMode)
      : 'shop';
    const accentHex =
      typeof body.accentHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.accentHex.trim())
        ? body.accentHex.trim()
        : '#f5b942';
    const rawLimit = body.maxSupply === null || body.maxSupply === undefined ? 0 : Number(body.maxSupply);
    const maxSupply =
      Number.isFinite(rawLimit) && Math.round(rawLimit) > 0 ? Math.min(100_000, Math.round(rawLimit)) : null;

    const skin: StoredSkinDef = {
      id: `skin_${crypto.randomBytes(5).toString('hex')}`,
      name,
      description: String(body.description || '').trim().slice(0, 180),
      visualKey,
      pieceSlot,
      accentHex,
      saleMode: maxSupply !== null && saleMode === 'shop' ? 'limited' : saleMode,
      priceCoins: Math.max(0, Math.min(1_000_000, Math.round(Number(body.priceCoins) || 0))),
      priceStars: Math.max(0, Math.min(25_000, Math.round(Number(body.priceStars) || 0))),
      maxSupply,
      soldCount: 0,
      active: body.active !== false,
      giftable: body.giftable !== false,
      createdAt: Date.now(),
    };
    storeData.skins.unshift(skin);
    persistStore();
    res.json({ ok: true, skin: serializeSkinForClient(skin) });
  });

  app.patch('/api/admin/skins/:id', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const skin = storeData.skins.find((s) => s.id === req.params.id);
    if (!skin) {
      res.status(404).json({ error: 'Skin topilmadi' });
      return;
    }
    const body = (req.body || {}) as Partial<StoredSkinDef>;
    if (typeof body.name === 'string' && body.name.trim()) skin.name = body.name.trim().slice(0, 48);
    if (typeof body.description === 'string') skin.description = body.description.trim().slice(0, 180);
    if (typeof body.active === 'boolean') skin.active = body.active;
    if (typeof body.giftable === 'boolean') skin.giftable = body.giftable;
    if (typeof body.priceCoins === 'number' && Number.isFinite(body.priceCoins)) {
      skin.priceCoins = Math.max(0, Math.min(1_000_000, Math.round(body.priceCoins)));
    }
    if (typeof body.priceStars === 'number' && Number.isFinite(body.priceStars)) {
      skin.priceStars = Math.max(0, Math.min(25_000, Math.round(body.priceStars)));
    }
    if (body.maxSupply === null || (typeof body.maxSupply === 'number' && body.maxSupply <= 0)) {
      skin.maxSupply = null;
    } else if (typeof body.maxSupply === 'number' && Number.isFinite(body.maxSupply)) {
      skin.maxSupply = Math.max(skin.soldCount, Math.min(100_000, Math.round(body.maxSupply)));
    }
    if (body.saleMode && VALID_SALE_MODES.has(body.saleMode)) skin.saleMode = body.saleMode;
    if (body.visualKey && VALID_VISUAL_KEYS.has(body.visualKey)) skin.visualKey = body.visualKey;
    if (body.pieceSlot && VALID_PIECE_SLOTS.has(body.pieceSlot)) skin.pieceSlot = body.pieceSlot;
    if (typeof body.accentHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.accentHex.trim())) {
      skin.accentHex = body.accentHex.trim();
    }
    persistStore();
    res.json({ ok: true, skin: serializeSkinForClient(skin) });
  });

  app.delete('/api/admin/skins/:id', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    storeData.skins = storeData.skins.filter((s) => s.id !== req.params.id);
    persistStore();
    res.json({ ok: true });
  });

  app.post('/api/admin/skins/:id/grant', (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const skin = storeData.skins.find((s) => s.id === req.params.id);
    if (!skin) {
      res.status(404).json({ error: 'Skin topilmadi' });
      return;
    }
    const body = (req.body || {}) as { recipient?: string; reason?: 'referral' | 'admin' };
    const recipient = findPlayerByIdentifier(String(body.recipient || ''));
    if (!recipient) {
      res.status(404).json({ error: "@username yoki ID bo'yicha o'yinchi topilmadi" });
      return;
    }
    const via: StoredOwnedSkin['acquiredVia'] = body.reason === 'referral' ? 'referral' : 'admin';
    const granted = grantSkinInstanceToPlayer({
      skin,
      recipient,
      acquiredVia: via,
      fromPlayerName: via === 'referral' ? 'Taklif tanlovi' : 'Admin',
    });
    if (!granted.ok) {
      res.status(409).json({ error: granted.error });
      return;
    }
    persistStore();
    notifyTelegramPlayer(
      recipient.id,
      `🎁 <b>Sizga skin berildi!</b>\nHisobingizga <b>${escapeTelegramHtml(skin.name)}</b> skini qo'shildi!`,
    );
    res.json({ ok: true, recipientName: recipient.name, instance: granted.instance, skin: serializeSkinForClient(skin) });
  });

  // Telegram Sync & Webhook
  app.post('/api/telegram/sync', async (req: Request, res: Response) => {
    if (!requireAdmin(req, res)) return;
    const token = getTelegramBotToken();
    if (!token) {
      res.status(400).json({ error: 'TELEGRAM_BOT_TOKEN ulanmagan' });
      return;
    }
    const appUrl = resolvePublicAppUrl(req);
    const me = await callTelegramApi<{ username?: string }>(token, 'getMe', {});
    if (me.ok && me.result?.username) cachedBotUsername = me.result.username;
    const wh = await callTelegramApi(token, 'setWebhook', { url: `${appUrl}/api/telegram/webhook` });
    await callTelegramApi(token, 'setChatMenuButton', {
      menu_button: { type: 'web_app', text: "O'ynash", web_app: { url: appUrl } },
    });
    res.json({ ok: wh.ok, botUsername: cachedBotUsername || null, appUrl });
  });

  app.post('/api/telegram/webhook', async (req: Request, res: Response) => {
    const token = getTelegramBotToken();
    if (!token) {
      res.status(200).json({ ok: true });
      return;
    }
    const update = (req.body || {}) as {
      pre_checkout_query?: { id: string; invoice_payload?: string };
      message?: {
        chat: { id: number };
        from?: { id: number; first_name?: string; last_name?: string; username?: string };
        text?: string;
        successful_payment?: { invoice_payload?: string; total_amount?: number };
      };
    };

    if (update.pre_checkout_query) {
      const q = update.pre_checkout_query;
      const ord = storeData.skinOrders.find((o) => o.id === q.invoice_payload);
      const skin = ord ? storeData.skins.find((s) => s.id === ord.skinId && s.active) : null;
      const ok = !ord || (Boolean(skin) && (skin!.maxSupply === null || skin!.soldCount < skin!.maxSupply));
      await callTelegramApi(token, 'answerPreCheckoutQuery', {
        pre_checkout_query_id: q.id,
        ok,
        ...(ok ? {} : { error_message: 'Bu skin tugab qoldi' }),
      });
      res.status(200).json({ ok: true });
      return;
    }

    if (update.message?.successful_payment?.invoice_payload) {
      const payloadId = update.message.successful_payment.invoice_payload;
      const ord = storeData.skinOrders.find((o) => o.id === payloadId && o.status === 'pending');
      if (ord) {
        const skin = storeData.skins.find((s) => s.id === ord.skinId);
        const pl = storeData.players[ord.playerId];
        if (skin && pl) {
          const g = grantSkinInstanceToPlayer({ skin, recipient: pl, acquiredVia: 'stars' });
          if (g.ok) {
            ord.status = 'paid';
            ord.resolvedAt = Date.now();
            persistStore();
            notifyTelegramPlayer(pl.id, `✅ <b>${escapeTelegramHtml(skin.name)}</b> xarid qilindi!`);
          }
        }
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (update.message?.text?.startsWith('/start') && update.message.from) {
      const text = update.message.text.trim();
      const parts = text.split(/\s+/);
      const param = parts[1] || '';
      const refCode = param.toLowerCase().startsWith('ref_') ? param.slice(4).toUpperCase() : null;
      const sub = recordTelegramSubscriber({
        chatId: update.message.chat.id,
        userId: update.message.from.id,
        firstName: update.message.from.first_name,
        lastName: update.message.from.last_name,
        username: update.message.from.username,
        refCode,
        action: '/start',
      });
      const appUrl = resolvePublicAppUrl(req);
      const webUrl = refCode ? `${appUrl}/?ref=${encodeURIComponent(refCode)}` : appUrl;
      await callTelegramApi(token, 'sendMessage', {
        chat_id: update.message.chat.id,
        text: (storeData.adminConfig.welcomeMessage || DEFAULT_WELCOME_MESSAGE).replace(
          /\{name\}/g,
          `<b>${escapeTelegramHtml(sub.firstName)}</b>`,
        ),
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: "⚔️ Sehrli Shaxmat O'ynash", web_app: { url: webUrl } }]],
        },
      });
    }

    res.status(200).json({ ok: true });
  });

  // Static Frontend Serving from preserved dist/ & public/
  if (fs.existsSync(PUBLIC_DIR)) {
    app.use(express.static(PUBLIC_DIR));
  }
  app.use(express.static(DIST_DIR));
  app.get('*', (req: Request, res: Response, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }
    const indexFile = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(indexFile)) {
      res.sendFile(indexFile);
    } else {
      res.status(404).send('Build topilmadi');
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Sehrli Shaxmat serveri http://0.0.0.0:${PORT} portida ishlamoqda`);
  });
}

startServer();
