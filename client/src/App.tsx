// P-Phoenix (fullstack edition) — app shell.
//
// Owns everything §16 adds on top of the ported game:
//  - the login gate (name + birth date, live zodiac preview, remembered
//    session, duplicate-name rule handled by the server),
//  - the shared leaderboard panel under the VI/EN button on the home screen,
//  - progress sync: the engine saves locally first (offline-safe); this
//    shell pushes changes to the player's server profile and reconciles
//    local vs. server progress at login (first-login adoption, §16/task).

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import { GameStage } from "./game/GameStage";
import type { EngineControls, EngineHooks, ProgressSnapshot } from "./game/engine";
import { daysInMonth, zodiacFor } from "./zodiac";
import logoBird from "./assets/logo-bird.png";
import icon64 from "./assets/icon-64.png";
import icon192 from "./assets/icon-192.png";
import icon180 from "./assets/icon-180.png";
import icon512 from "./assets/icon-512.png";
import icon1024 from "./assets/icon-1024.png";

// Form-input attributes for the action request fields — Netlify port.
// The artifact generated these at build time from the zod request schemas
// (SDK `actionFields` macro); the values below are the exact attributes
// that macro produced for these three fields, written out literally so the
// page and the server still agree about each field's limits.
const FIELDS = {
  loginOrRegister: {
    name: { name: "name", minLength: 2, maxLength: 60, required: true },
    birthYear: {
      name: "birthYear",
      type: "number",
      step: 1,
      required: true,
      min: 1900,
      max: 2100,
    },
    password: { name: "password", maxLength: 32 },
    loginPassword: { name: "loginPassword", minLength: 4, maxLength: 64 },
  },
  verifyAdminPassword: {
    password: { name: "password", maxLength: 32 },
  },
} as const;

type Profile = ApiResponse<typeof api, "getProfile">["player"];
// The login response carries the logging-in account's OWN birth date
// (stored in the session for silent token refresh); getProfile and
// sync responses never carry DOBs (2026-12-06).
type LoginPlayer = ApiResponse<typeof api, "loginOrRegister">["player"];
type Lang = "vi" | "en";

const SESSION_KEY = "pphoenix3_session_v1";
const OWNER_KEY = "pphoenix3_owner_v1";
// Per-account session token (2026-12-06): the random token
// loginOrRegister issued for this account. Sent with every progress /
// map mutation; the server rejects the call without the right token.
const TOKEN_KEY = "pphoenix3_session_token_v1";
const DEFAULT_UNLOCKED = [0, 1, 2, 100, 193, 194]; // Ronaldo, Messi, Lukaku + N-TP, Anh Phong, Oppa (miễn phí)

const COPY = {
  vi: {
    loginTitle: "Đăng nhập",
    loginSub: "Nhập họ tên và ngày sinh để vào chơi",
    nameLabel: "Họ tên",
    namePlaceholder: "Nhập họ tên",
    dobLabel: "Ngày sinh",
    day: "Ngày",
    month: "Tháng",
    year: "Năm",
    yourSign: "Cung của bạn",
    enter: "Vào chơi",
    entering: "Đang vào…",
    errName: "Hãy nhập họ tên (ít nhất 2 ký tự).",
    errDate: "Ngày sinh chưa hợp lệ — kiểm tra lại ngày, tháng, năm nhé.",
    errTaken: "Tên này đã có người dùng, mời nhập tên khác.",
    errLocked: "Thử quá nhiều lần, đợi 15 phút rồi thử lại.",
    errOffline: "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại nhé.",
    loginPwLabel: "Mật khẩu quản trị",
    loginPwSub: "Tài khoản này cần thêm mật khẩu quản trị để vào.",
    pwLoginLabel: "Mật khẩu đăng nhập",
    pwLoginSub: "Tối thiểu 4 ký tự — dùng mật khẩu này cho lần đăng nhập sau.",
    errPwShort: "Mật khẩu tối thiểu 4 ký tự.",
    errPwWrong: "Tên, ngày sinh hoặc mật khẩu chưa đúng.",
    pwSetupTitle: "Đặt mật khẩu",
    pwSetupSub: "Tài khoản của bạn chưa có mật khẩu. Đặt mật khẩu một lần để bảo vệ tài khoản — lần sau đăng nhập cần nhập đúng mật khẩu này.",
    pwConfirmLabel: "Nhập lại mật khẩu",
    errPwMismatch: "Hai mật khẩu chưa khớp, nhập lại nhé.",
    pwSetupBtn: "Đặt mật khẩu và vào chơi",
    adminResetTitle: "Đặt lại mật khẩu",
    resetPwBtn: "Đặt lại",
    resettingPw: "Đang đặt lại…",
    pointsUnit: "điểm",
    pwResetDone: "Đã đặt lại xong. Lần đăng nhập tới người chơi sẽ đặt mật khẩu mới.",
    players: "Người chơi",
    noPlayers: "Chưa có người chơi nào",
    seeAll: "Xem tất cả",
    close: "Đóng",
    switchPlayer: "Đăng xuất",
    best: "Kỷ lục",
    admin: "Quản trị",
    adminTitle: "Quản trị",
    adminSub: "Nhập mật khẩu để vào trang quản trị",
    pwLabel: "Mật khẩu",
    pwEnter: "Vào trang quản trị",
    errWrongPw: "Sai mật khẩu, mời nhập lại.",
    adminPlayer: "Người chơi",
    adminUnlocked: "Đã mở khóa",
    adminMaps: "Bản đồ đã mở",
    unlockAll: "Mở khóa toàn bộ 195 nhân vật + tất cả bản đồ",
    unlocking: "Đang mở khóa…",
    allUnlocked: "Đã mở đủ 195 nhân vật + tất cả bản đồ!",
    backHome: "Quay lại màn hình chính",
    cancel: "Hủy",
    violationTitle: "Tài khoản vi phạm",
    violationMsg: "Tài khoản của bạn có dấu hiệu vi phạm và đã bị xóa.",
    understood: "Đã hiểu",
    cheatingTitle: "Phát hiện gian lận",
    cheatingMsg: "Điểm và vàng của bạn đã bị trừ về 0.",
    cheaterBadge: "Gian lận",
  },
  en: {
    loginTitle: "Log in",
    loginSub: "Enter your full name and birth date to play",
    nameLabel: "Full name",
    namePlaceholder: "Enter your full name",
    dobLabel: "Date of birth",
    day: "Day",
    month: "Month",
    year: "Year",
    yourSign: "Your sign",
    enter: "Enter game",
    entering: "Entering…",
    errName: "Please enter your full name (at least 2 characters).",
    errDate: "That birth date isn't valid — check day, month and year.",
    errTaken: "This name is already taken — please enter a different name.",
    errLocked: "Too many tries — please wait 15 minutes and try again.",
    errOffline: "Can't reach the server. Check your connection and try again.",
    loginPwLabel: "Admin password",
    loginPwSub: "This account also needs the admin password to enter.",
    pwLoginLabel: "Login password",
    pwLoginSub: "At least 4 characters — use this password next time you log in.",
    errPwShort: "Password must be at least 4 characters.",
    errPwWrong: "Name, birth date or password doesn't match.",
    pwSetupTitle: "Set a password",
    pwSetupSub: "Your account has no password yet. Set one now to protect it — you'll need this password next time you log in.",
    pwConfirmLabel: "Repeat password",
    errPwMismatch: "The two passwords don't match — please try again.",
    pwSetupBtn: "Set password and enter",
    adminResetTitle: "Reset password",
    resetPwBtn: "Reset",
    resettingPw: "Resetting…",
    pointsUnit: "pts",
    pwResetDone: "Reset done. The player will set a new password at their next login.",
    players: "Players",
    noPlayers: "No players yet",
    seeAll: "View all",
    close: "Close",
    switchPlayer: "Log out",
    best: "Best",
    admin: "Admin",
    adminTitle: "Admin",
    adminSub: "Enter the password to open the admin page",
    pwLabel: "Password",
    pwEnter: "Open admin page",
    errWrongPw: "Wrong password — please try again.",
    adminPlayer: "Player",
    adminUnlocked: "Unlocked",
    adminMaps: "Maps unlocked",
    unlockAll: "Unlock all 195 characters + all maps",
    unlocking: "Unlocking…",
    allUnlocked: "All 195 characters + all maps unlocked!",
    backHome: "Back to home screen",
    cancel: "Cancel",
    violationTitle: "Account violation",
    violationMsg: "Your account showed signs of violation and has been deleted.",
    understood: "Got it",
    cheatingTitle: "Cheating detected",
    cheatingMsg: "Your points and coins have been reset to 0.",
    cheaterBadge: "Cheater",
  },
} as const;

// Small white glyphs shown at the left of the shell's secondary buttons —
// the same "icon + label" treatment the engine buttons get from CSS.
function Glyph({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#fff"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: "0 0 auto", filter: "drop-shadow(0 1.5px 0 rgba(122,62,0,.6))" }}
    >
      {children}
    </svg>
  );
}
const IconEnter = () => (
  <Glyph>
    <path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11A2.5 2.5 0 0 1 17.5 20H14" />
    <path d="M3.5 12H15" />
    <path d="m11 7 5 5-5 5" />
  </Glyph>
);
const IconKey = () => (
  <Glyph>
    <circle cx="8.5" cy="14.5" r="4.5" />
    <path d="m11.8 11.2 7.7-7.7" />
    <path d="M16.5 6.5l3 3" />
    <path d="M13.8 9.2l2.4 2.4" />
  </Glyph>
);
const IconUnlock = () => (
  <Glyph>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
    <path d="M8 10.5V7.8a4 4 0 0 1 7.8-1.3" />
    <circle cx="12" cy="15.2" r="1.6" fill="#fff" stroke="none" />
  </Glyph>
);
const IconHome = () => (
  <Glyph>
    <path d="M4 11.2 12 4l8 7.2" />
    <path d="M6 9.8V20h12V9.8" />
    <path d="M10 20v-5.5h4V20" />
  </Glyph>
);
const IconClose = () => (
  <Glyph>
    <path d="M6 6l12 12" />
    <path d="M18 6 6 18" />
  </Glyph>
);

function isDefaultUnlocked(u: number[]): boolean {
  return u.length === DEFAULT_UNLOCKED.length && DEFAULT_UNLOCKED.every((i) => u.includes(i));
}

function sameProgress(a: ProgressSnapshot, b: Profile): boolean {
  if (!b) return false;
  return (
    a.best === b.best &&
    a.coins === b.coins &&
    (a.spent ?? 0) === b.spent &&
    a.selected === b.selected &&
    a.unlocked.length === b.unlocked.length &&
    a.unlocked.every((x) => b.unlocked.includes(x)) &&
    a.map === b.map &&
    a.maps.length === b.maps.length &&
    a.maps.every((x) => b.maps.includes(x))
  );
}

interface Session {
  id: number;
  name: string;
  // Owner flag (2026-12-06): true only for the protected owner account.
  // Set from the login profile (computed server-side) and refreshed from
  // getProfile at boot, so it survives a boot resume. The admin page's
  // password-reset section is shown only when this is true. Sessions
  // stored by older builds have no flag — those read as non-owner until
  // the next boot refresh fills it in.
  isOwner?: boolean;
  // Birth date, stored with the session since 2026-12-06 so a stale
  // session token can be refreshed silently (loginOrRegister with the
  // stored name + birth date). It lives only on this device, next to
  // the session, and is never sent anywhere except that login call;
  // "Đổi người chơi" clears it together with the session. Sessions
  // stored by older builds have no birth date — those players log in
  // once manually after the token feature ships.
  birthDay?: number;
  birthMonth?: number;
  birthYear?: number;
}

function readStoredSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const p: unknown = JSON.parse(raw);
    if (p && typeof p === "object" && "id" in p && "name" in p) {
      const s = p as { id: unknown; name: unknown; isOwner?: unknown; birthDay?: unknown; birthMonth?: unknown; birthYear?: unknown };
      if (typeof s.id === "number" && typeof s.name === "string") {
        const out: Session = { id: s.id, name: s.name };
        if (typeof s.isOwner === "boolean") out.isOwner = s.isOwner;
        if (typeof s.birthDay === "number") out.birthDay = s.birthDay;
        if (typeof s.birthMonth === "number") out.birthMonth = s.birthMonth;
        if (typeof s.birthYear === "number") out.birthYear = s.birthYear;
        return out;
      }
    }
  } catch { /* ignore */ }
  return null;
}

function readSessionToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

function storeSessionToken(token: string) {
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
}

function clearSessionToken() {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

export function App() {
  const queryClient = useQueryClient();
  const [lang, setLang] = useState<Lang>("vi");
  const [screen, setScreen] = useState("loading");
  const [session, setSession] = useState<Session | null>(null);
  const [booted, setBooted] = useState(false);
  // Admin page: null = closed, "gate" = password prompt, "panel" = open.
  const [adminView, setAdminView] = useState<null | "gate" | "panel">(null);
  // Full leaderboard overlay ("Xem tất cả"): a big standalone board listing
  // every player; the compact home box stays as it is.
  const [boardOpen, setBoardOpen] = useState(false);
  const [adminPw, setAdminPw] = useState("");
  const [adminError, setAdminError] = useState("");
  const [adminCount, setAdminCount] = useState(0);
  const [adminMapCount, setAdminMapCount] = useState(1);
  const [violationNotice, setViolationNotice] = useState(false);
  const [cheatingNotice, setCheatingNotice] = useState(false);
  const [isCheater, setIsCheater] = useState(false);

  const controlsRef = useRef<EngineControls | null>(null);
  const hooksRef = useRef<EngineHooks>({});
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;
  const syncTimer = useRef<number | undefined>(undefined);

  const t = COPY[lang];

  // Session-token refresh (2026-12-06): re-issue a token with a silent
  // loginOrRegister using the stored name + birth date (the
  // remember-login path — no password, no typing). Returns "ok" (a
  // fresh token is stored), "needs-login" (the server wants the login
  // gate: owner password, name taken, or no birth date stored), or
  // "offline" (network error — keep playing locally, retry later).
  // Concurrent callers share one in-flight refresh so two 401s do not
  // mint two tokens and invalidate each other.
  const tokenRefreshRef = useRef<Promise<"ok" | "needs-login" | "offline"> | null>(null);
  async function refreshSessionToken(): Promise<"ok" | "needs-login" | "offline"> {
    if (tokenRefreshRef.current) return tokenRefreshRef.current;
    const p = (async (): Promise<"ok" | "needs-login" | "offline"> => {
      const s = sessionRef.current;
      if (!s || !s.birthDay || !s.birthMonth || !s.birthYear) return "needs-login";
      try {
        const res = await api.loginOrRegister({
          name: s.name,
          birthDay: s.birthDay,
          birthMonth: s.birthMonth,
          birthYear: s.birthYear,
        });
        if (res.status === "ok" && res.player?.sessionToken) {
          storeSessionToken(res.player.sessionToken);
          return "ok";
        }
        // password_required / wrong_password / name_taken / locked: this
        // device cannot mint a token on its own any more.
        return "needs-login";
      } catch {
        return "offline";
      }
    })();
    tokenRefreshRef.current = p;
    try {
      return await p;
    } finally {
      tokenRefreshRef.current = null;
    }
  }

  // Runs a mutating call with the stored session token; on a token
  // rejection (401 bad_session_token) it refreshes once and retries the
  // call a single time. If the refresh needs the login gate, the gate
  // is shown (the local save is kept — logging in again pushes it
  // normally). Any other failure is rethrown for the caller, which
  // treats it as offline.
  async function withSessionToken<T>(fn: (token: string) => Promise<T>): Promise<T> {
    try {
      return await fn(readSessionToken() ?? "");
    } catch (e) {
      if (e instanceof Error && e.message.includes("bad_session_token")) {
        const refreshed = await refreshSessionToken();
        if (refreshed === "ok") {
          return await fn(readSessionToken() ?? "");
        }
        if (refreshed === "needs-login") {
          switchPlayer();
        }
      }
      throw e;
    }
  }

  async function pushProgress(playerId: number, p: ProgressSnapshot) {
    // Never push a device save under another player's id: the local
    // save on a shared device can belong to whoever played here
    // before. If OWNER_KEY names someone else, the save is not this
    // player's — skip the push entirely (reconcile resets the save to
    // this player's own profile; the next change pushes the right
    // numbers). Skipping is fail-closed: a missed sync only delays
    // progress, a wrong push falsely flags the account (2026-12-05).
    try {
      const owner = localStorage.getItem(OWNER_KEY);
      if (owner !== null && owner !== String(playerId)) return;
    } catch { /* ignore */ }
    try {
      const res = await withSessionToken((token) =>
        api.syncProgress({
          playerId,
          sessionToken: token,
          best: p.best,
          coins: p.coins,
          spent: p.spent ?? 0,
          unlocked: p.unlocked,
          selected: p.selected,
          maps: p.maps,
          map: p.map,
        }),
      );
      if (res.violation) {
        handleViolation();
        return;
      }
      if (res.cheating) {
        handleCheating(res.player);
        return;
      }
      if (res.player) setIsCheater(res.player.cheater);
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    } catch {
      // Offline: the engine's local save already holds the progress; it is
      // pushed again on the next change, the next game over, or next boot.
    }
  }

  /** Merge a server profile with this device's local save (§16 rules).
   *
   * The server profile is fetched FIRST and wins whenever it is ahead:
   * if it holds more coins, a higher best, a map or a character this
   * device lacks, it is applied to the device BEFORE anything is pushed
   * up — a stale local save can never overwrite newer server progress
   * (the 2026-12-04 coin-loss bug). Local progress is pushed up only
   * when the device is ahead (e.g. coins earned while playing offline);
   * when both sides are ahead in different ways, the push goes first and
   * the merged profile the server returns is applied back, so neither
   * side loses anything and the selected character follows the result.
   * That merging is the BOOT path (a remembered session resuming).
   *
   * Exception 1 (user order 2026-12-05): when the device's local save
   * belongs to a DIFFERENT player (OWNER_KEY names someone else), none of
   * the merging above applies — the save is reset to this player's own
   * server profile exactly, so a new name after "Đổi người chơi" starts
   * from zero instead of inheriting the previous player's progress.
   *
   * Exception 2 (root-cause fix 2026-12-05): on a FRESH LOGIN the merge
   * rules split by whether the account was created in this very login
   * (the server says so via `created`):
   *  - Just created: §16 first-login adoption may run — the device's
   *    progress is pushed up into the brand-new profile — but only on a
   *    device that has never had an owner.
   *  - Pre-existing account: the stored profile is ALWAYS taken exactly
   *    as-is (mode "reset"), even when it reads 0. A profile that was
   *    reset to zero looks exactly like a brand-new one, so the old code
   *    "adopted" the phone's stale 2511/704/dragon-map save right back
   *    into the reset account and the reset never stuck. A fresh login
   *    therefore never pushes local progress up for an existing account.
   *
   * Exception 3 (same fix, boot path): a remembered session resuming at
   * boot merges as above — EXCEPT when the stored profile is the blank
   * default (0 best, 0 coins, default unlocks, Vietnam map only). A
   * blank profile has nothing of the player's own to merge back, and it
   * is exactly what an admin reset leaves behind; merging there would
   * resurrect the device's stale progress the moment the app opens,
   * before any fresh login. So a blank stored profile is applied
   * exactly (mode "reset") at boot too. */
  function reconcile(
    player: NonNullable<Profile>,
    opts: { justCreated: boolean; viaLogin: boolean },
  ) {
    const controls = controlsRef.current;
    if (!controls) return;
    const local = controls.getProgress();
    let owner: string | null = null;
    try { owner = localStorage.getItem(OWNER_KEY); } catch { /* ignore */ }
    const profileFresh =
      player.best === 0 && player.coins === 0 && isDefaultUnlocked(player.unlocked) &&
      player.maps.length === 1 && player.maps[0] === "vn";
    const serverAhead =
      player.coins > local.coins ||
      player.best > local.best ||
      player.maps.some((m) => !local.maps.includes(m)) ||
      player.unlocked.some((u) => !local.unlocked.includes(u));
    const localAhead =
      local.coins > player.coins ||
      local.best > player.best ||
      (local.spent ?? 0) > player.spent ||
      local.maps.some((m) => !player.maps.includes(m)) ||
      local.unlocked.some((u) => !player.unlocked.includes(u));
    if (owner !== null && owner !== String(player.id)) {
      // The local save on this device belongs to a DIFFERENT player (the
      // usual case after "Đổi người chơi"): it must never flow into this
      // player's profile. Reset the device to this player's own server
      // profile exactly — a brand-new name starts from zero (0 points,
      // 0 coins, only the free characters, only the Vietnam map), and a
      // returning player gets their own full progress back from the
      // server. The previous player's server profile is never touched.
      controls.applyProfile(player, "reset");
    } else if (opts.justCreated) {
      // Account created in THIS login: the brand-new profile is applied
      // exactly — a new name always starts from zero (owner order
      // 2026-12-05, "tên mới chơi từ đầu"). The old §16 adoption
      // (pushing the device's pre-account progress into the new
      // profile) was removed 2026-12-05: on a shared device it pushed
      // ANOTHER player's save under the new account's id, and the
      // server (rightly, under the old rate rule) flagged the
      // impossible jump as cheating.
      controls.applyProfile(player, "reset");
    } else if (opts.viaLogin) {
      // Pre-existing account, fresh login with the correct name + birth
      // date: the stored profile is the whole truth — taken exactly,
      // even when it is all zeros (e.g. after an admin reset). The local
      // save is replaced, never pushed up: pushing it was what brought a
      // reset account's old progress back (2026-12-05).
      controls.applyProfile(player, "reset");
    } else if (profileFresh) {
      // Boot resume with a BLANK stored profile (see Exception 3 above):
      // apply it exactly instead of merging, so a reset account stays at
      // zero even when the app is merely reopened on a device that still
      // holds the old progress. A non-blank profile keeps the merge
      // rules below untouched.
      controls.applyProfile(player, "reset");
    } else if (serverAhead && !localAhead) {
      // Server is strictly newer: take it wholesale — coins, best, maps,
      // characters AND the selected character all follow the profile.
      controls.applyProfile(player, "overwrite");
    } else if (localAhead && !serverAhead) {
      // Only the device moved (offline play): push its progress up.
      void pushProgress(player.id, local);
    } else if (serverAhead && localAhead) {
      // Both sides moved in different ways: push first (the server
      // merges with max/union and can never lower anything), then apply
      // the merged profile the server returns.
      void (async () => {
        try {
          const res = await withSessionToken((token) =>
            api.syncProgress({
              playerId: player.id,
              sessionToken: token,
              best: local.best,
              coins: local.coins,
              spent: local.spent ?? 0,
              unlocked: local.unlocked,
              selected: local.selected,
              maps: local.maps,
              map: local.map,
            }),
          );
          if (res.violation) {
            handleViolation();
            return;
          }
          if (res.cheating) {
            handleCheating(res.player);
            return;
          }
          if (res.player) {
            controls.applyProfile(res.player, "overwrite");
            setIsCheater(res.player.cheater);
          }
          void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
        } catch {
          // Offline: keep the local save; the next boot reconciles again.
        }
      })();
    } else if (!sameProgress(local, player)) {
      // Nothing is ahead either way, but the selection drifted apart:
      // the server profile is the source of truth for it.
      controls.applyProfile(player, "overwrite");
    }
    try { localStorage.setItem(OWNER_KEY, String(player.id)); } catch { /* ignore */ }
  }

  // Engine hooks (read through a ref by the stage's stable proxy).
  useEffect(() => {
    hooksRef.current = {
      onProgress: (p) => {
        const s = sessionRef.current;
        if (!s) return;
        window.clearTimeout(syncTimer.current);
        syncTimer.current = window.setTimeout(() => {
          // Re-read the progress at fire time: the snapshot captured
          // when the event fired can be stale (e.g. a reset ran inside
          // the 600ms window), and pushing a stale save under this
          // account falsely flagged fresh accounts as cheaters
          // (2026-12-05). Fall back to the event snapshot only if the
          // engine is gone.
          const cur = controlsRef.current?.getProgress() ?? p;
          void pushProgress(s.id, cur);
        }, 600);
      },
      onScreen: (sc) => {
        setScreen(sc);
        if (sc === "home") {
          void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
        } else {
          setBoardOpen(false);
        }
      },
      onLang: (l) => setLang(l === "en" ? "en" : "vi"),
      onSelectMap: (mapId) => {
        const s = sessionRef.current;
        if (!s) return;
        void (async () => {
          try {
            await withSessionToken((token) =>
              api.selectMap({ playerId: s.id, sessionToken: token, mapId }),
            );
          } catch {
            // Offline: the local selection stands; the next progress
            // sync pushes it to the profile again.
          }
        })();
      },
      onBuyMap: (mapId, respond) => {
        const s = sessionRef.current;
        if (!s) {
          respond({ ok: false, reason: "offline" });
          return;
        }
        void (async () => {
          try {
            // Push this device's latest progress first, so the server
            // spends the coins the player actually has on screen — but
            // never push another player's save (same guard as
            // pushProgress): on a mismatch, skip the pre-sync and let
            // the buy itself validate against the stored profile.
            let ownerOk = true;
            try {
              const owner = localStorage.getItem(OWNER_KEY);
              ownerOk = owner === null || owner === String(s.id);
            } catch { /* ignore */ }
            const controls = controlsRef.current;
            if (ownerOk && controls) {
              const cur = controls.getProgress();
              const syncRes = await withSessionToken((token) =>
                api.syncProgress({
                  playerId: s.id,
                  sessionToken: token,
                  best: cur.best,
                  coins: cur.coins,
                  spent: cur.spent ?? 0,
                  unlocked: cur.unlocked,
                  selected: cur.selected,
                  maps: cur.maps,
                  map: cur.map,
                }),
              );
              if (syncRes.violation) {
                handleViolation();
                respond({ ok: false, reason: "offline" });
                return;
              }
              if (syncRes.cheating) {
                handleCheating(syncRes.player);
                respond({ ok: false, reason: "offline" });
                return;
              }
            }
            const res = await withSessionToken((token) =>
              api.buyMap({ playerId: s.id, sessionToken: token, mapId }),
            );
            if (res.status === "ok" || res.status === "already_owned") {
              if (res.player) controlsRef.current?.applyProfile(res.player, "overwrite");
              respond({ ok: true });
            } else if (res.status === "not_enough") {
              if (res.player) controlsRef.current?.applyProfile(res.player, "overwrite");
              respond({ ok: false, reason: "not_enough" });
            } else {
              respond({ ok: false, reason: "offline" });
            }
          } catch {
            respond({ ok: false, reason: "offline" });
          }
        })();
      },
    };
  });

  // Boot: restore the remembered session (mở web là vào thẳng, §16.1).
  useEffect(() => {
    const stored = readStoredSession();
    if (!stored) {
      setBooted(true);
      return;
    }
    setSession(stored);
    sessionRef.current = stored;
    let cancelled = false;
    void (async () => {
      try {
        // Token bootstrap (2026-12-06): a remembered session from
        // before tokens shipped has no token stored — mint one
        // silently with the stored name + birth date (one extra call,
        // only until a token exists). Offline: carry on as before;
        // syncs retry once the network is back. "needs-login" (e.g.
        // the owner, whose silent login needs the admin password):
        // show the login gate — one manual login, then the token is
        // stored and later boots are seamless. A session with no birth
        // date (older build) is left alone at boot: its first online
        // sync refreshes the same way and falls back to the gate.
        if (!readSessionToken() && stored.birthDay) {
          const refreshed = await refreshSessionToken();
          if (cancelled) return;
          if (refreshed === "needs-login") {
            try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
            clearSessionToken();
            setSession(null);
            sessionRef.current = null;
            if (!cancelled) setBooted(true);
            return;
          }
        }
        const res = await api.getProfile({ playerId: stored.id });
        if (cancelled) return;
        if (!res.player) {
          // Profile is gone (fresh database): fall back to the login gate.
          try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
          setSession(null);
          sessionRef.current = null;
        } else {
          setIsCheater(res.player.cheater);
          // Refresh the owner flag from the server profile: sessions
          // stored before the flag existed gain it on first boot.
          if (res.player.isOwner !== stored.isOwner) {
            const s: Session = { ...stored, isOwner: res.player.isOwner };
            setSession(s);
            sessionRef.current = s;
            try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch { /* ignore */ }
          }
          reconcile(res.player, { justCreated: false, viaLogin: false });
        }
      } catch {
        // Offline at boot: keep the remembered session and play locally.
      }
      if (!cancelled) setBooted(true);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // App icon (approved 3/12): the phoenix head with a pale gold glow on the
  // dark fiery background. Favicon, apple-touch-icon and the web manifest
  // all point at it, in the sizes shipped beside it (64/180/192/512/1024).
  useEffect(() => {
    const favicon = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
    if (favicon) {
      favicon.type = "image/png";
      favicon.href = icon192;
    }
    let touch = document.querySelector<HTMLLinkElement>("link[rel='apple-touch-icon']");
    if (!touch) {
      touch = document.createElement("link");
      touch.rel = "apple-touch-icon";
      document.head.appendChild(touch);
    }
    touch.href = icon180;
    const manifest = {
      name: "P-Phoenix",
      short_name: "P-Phoenix",
      display: "standalone",
      background_color: "#200d04",
      theme_color: "#200d04",
      icons: [
        { src: icon64, sizes: "64x64", type: "image/png" },
        { src: icon192, sizes: "192x192", type: "image/png" },
        { src: icon512, sizes: "512x512", type: "image/png" },
        { src: icon1024, sizes: "1024x1024", type: "image/png" },
      ],
    };
    const blobUrl = URL.createObjectURL(
      new Blob([JSON.stringify(manifest)], { type: "application/manifest+json" }),
    );
    let mlink = document.querySelector<HTMLLinkElement>("link[rel='manifest']");
    if (!mlink) {
      mlink = document.createElement("link");
      mlink.rel = "manifest";
      document.head.appendChild(mlink);
    }
    mlink.href = blobUrl;
  }, []);

  const leaderboard = useQuery({
    queryKey: ["leaderboard"],
    queryFn: () => api.getLeaderboard({ limit: 500 }),
    enabled: !!session,
  });

  function acceptLogin(player: NonNullable<LoginPlayer>, created: boolean) {
    // Store the birth date with the session (token refresh needs it)
    // and the fresh token the login just minted.
    const s: Session = {
      id: player.id,
      name: player.name,
      isOwner: player.isOwner,
      birthDay: player.birthDay,
      birthMonth: player.birthMonth,
      birthYear: player.birthYear,
    };
    setSession(s);
    sessionRef.current = s;
    setIsCheater(player.cheater);
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch { /* ignore */ }
    if (player.sessionToken) storeSessionToken(player.sessionToken);
    else clearSessionToken();
    reconcile(player, { justCreated: created, viaLogin: true });
    void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
  }

  function switchPlayer() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch { /* ignore */ }
    clearSessionToken();
    setSession(null);
    sessionRef.current = null;
    setIsCheater(false);
  }

  // Violation (2026-12-05): the server deleted this account for reaching
  // 1000+ points. Show the notice and log out; dismissing the notice
  // leaves the login screen.
  function handleViolation() {
    setViolationNotice(true);
    switchPlayer();
  }

  // Cheating caught (2026-12-05): the server flagged this account and
  // zeroed its points and coins. Apply the zeroed profile, show the
  // "PHÁT HIỆN GIAN LẬN" mark in the middle of the screen, then kick
  // out to the login gate.
  function handleCheating(zeroed: NonNullable<Profile> | null) {
    if (zeroed) controlsRef.current?.applyProfile(zeroed, "overwrite");
    setIsCheater(true);
    setCheatingNotice(true);
    window.setTimeout(() => {
      setCheatingNotice(false);
      switchPlayer();
    }, 3000);
  }

  // --- Admin page: the password lives only on the server. The gate sends
  // the typed password to `verifyAdminPassword`; the panel then sends that
  // same typed password with the unlock call, which the server re-checks.
  // The unlock always targets the currently logged-in player's own id. ---
  function submitAdminPassword(e: FormEvent) {
    e.preventDefault();
    verifyPw.mutate(adminPw);
  }

  const verifyPw = useMutation({
    mutationFn: async (pw: string) => api.verifyAdminPassword({ password: pw }),
    onSuccess: (res) => {
      if (res.locked) {
        setAdminError(t.errLocked);
        return;
      }
      if (!res.ok) {
        setAdminError(t.errWrongPw);
        return;
      }
      setAdminError("");
      const prog = controlsRef.current?.getProgress();
      setAdminCount(prog?.unlocked.length ?? 0);
      setAdminMapCount(prog?.maps.length ?? 1);
      setAdminView("panel");
    },
    onError: () => setAdminError(t.errOffline),
  });

  function closeAdmin() {
    setAdminView(null);
    setAdminPw("");
    setAdminError("");
  }

  const unlockAll = useMutation({
    mutationFn: async (playerId: number) =>
      api.unlockAllCharacters({ playerId, password: adminPw }),
    onSuccess: (res) => {
      if (res.status === "wrong_password") {
        setAdminError(t.errWrongPw);
        setAdminView("gate");
        return;
      }
      if (res.player) {
        controlsRef.current?.applyProfile(res.player, "overwrite");
        setAdminCount(res.player.unlocked.length);
        setAdminMapCount(res.player.maps.length);
      }
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
    onError: () => setAdminError(t.errOffline),
  });

  // Admin password reset (2026-12-06): clears one player's login
  // password (the server sets the hash to NULL) so they set a new one
  // at their next login. Nothing else about the player changes and no
  // password is chosen for them — the admin never sees or types it.
  // Owner-only: the section is shown only to the owner, and the call
  // proves it with the caller's session token.
  const [resettingId, setResettingId] = useState<number | null>(null);
  const [resetMsg, setResetMsg] = useState("");
  const resetPw = useMutation({
    mutationFn: async (playerId: number) => {
      setResettingId(playerId);
      const s = sessionRef.current;
      if (!s) throw new Error("no session");
      return withSessionToken((token) =>
        api.resetPlayerPassword({ playerId, callerId: s.id, sessionToken: token, password: adminPw }),
      );
    },
    onSuccess: (res) => {
      setResettingId(null);
      if (res.status === "wrong_password") {
        setAdminError(t.errWrongPw);
        setAdminView("gate");
        return;
      }
      if (res.status === "player_not_found") {
        setResetMsg("");
        void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
        return;
      }
      setResetMsg(t.pwResetDone);
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
    onError: () => {
      setResettingId(null);
      setAdminError(t.errOffline);
    },
  });

  const showGate = booted && !session;
  const showBoard = !!session && screen === "home";

  // The player box is positioned by CSS (#leaderboard) at the top-left of
  // the home screen, directly under the top bar (VI/EN button + bird) —
  // the PLAY cluster is anchored to the bottom of the screen, so the box
  // can never reach or overlap the PLAY button.
  const leaderboardBox = showBoard ? (
    <div id="leaderboard">
      <div className="lb-title flap-text">{t.players}</div>
      <div className="lb-list">
        {leaderboard.data && leaderboard.data.players.length > 0 ? (
          leaderboard.data.players.map((p, i) => (
            <div key={p.id} className={"lb-row" + (session && p.id === session.id ? " me" : "")}>
              <span className="lb-rank">{i + 1}</span>
              <span className="lb-name">{p.name}</span>
              {session && p.id === session.id && isCheater && (
                <span className="lb-cheater">{t.cheaterBadge}</span>
              )}
              <span className="lb-best">
                <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: 3 }}>
                  <path d="M6 3h12v2h3v3a5 5 0 0 1-5 5h-.42A6 6 0 0 1 13 16.92V19h3v2H8v-2h3v-2.08A6 6 0 0 1 8.42 13H8a5 5 0 0 1-5-5V5h3V3zm-1 4v1a3 3 0 0 0 3 3V7H5zm14 0h-3v4a3 3 0 0 0 3-3V7z" fill="#ffc93c" />
                </svg>
                {p.best}
              </span>
            </div>
          ))
        ) : (
          <div className="lb-empty">
            {leaderboard.isPending ? "…" : t.noPlayers}
          </div>
        )}
      </div>
      <div className="lb-foot">
        <button type="button" className="lb-all" onClick={() => setBoardOpen(true)}>
          {t.seeAll}
        </button>
        <button type="button" className="lb-switch" onClick={switchPlayer}>
          {t.switchPlayer}
        </button>
      </div>
    </div>
  ) : null;

  return (
    <div className="ppx-app">
      <GameStage hooksRef={hooksRef} controlsRef={controlsRef} homeSlot={leaderboardBox}>
        {boardOpen && !!session && (
          <div id="fullBoard">
            <div className="panel fb-panel">
              <button
                type="button"
                className="close-x"
                aria-label={t.close}
                onClick={() => setBoardOpen(false)}
              >
                ✕
              </button>
              <h2>{t.players}</h2>
              <div className="fb-list">
                {leaderboard.data && leaderboard.data.players.length > 0 ? (
                  leaderboard.data.players.map((p, i) => (
                    <div key={p.id} className={"fb-row" + (p.id === session.id ? " me" : "")}>
                      <span className="fb-rank">{i + 1}</span>
                      <span className="fb-name">{p.name}</span>
                      {p.id === session.id && isCheater && (
                        <span className="fb-cheater">{t.cheaterBadge}</span>
                      )}
                      <span className="fb-best">
                        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: 3 }}>
                          <path d="M6 3h12v2h3v3a5 5 0 0 1-5 5h-.42A6 6 0 0 1 13 16.92V19h3v2H8v-2h3v-2.08A6 6 0 0 1 8.42 13H8a5 5 0 0 1-5-5V5h3V3zm-1 4v1a3 3 0 0 0 3 3V7H5zm14 0h-3v4a3 3 0 0 0 3-3V7z" fill="#ffc93c" />
                        </svg>
                        {p.best}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="fb-empty">
                    {leaderboard.isPending ? "…" : t.noPlayers}
                  </div>
                )}
              </div>
              <button type="button" className="btn" onClick={() => setBoardOpen(false)}>
                <IconClose />
                {t.close}
              </button>
            </div>
          </div>
        )}
        {!!session && screen === "home" && !adminView && (
          <button
            type="button"
            id="adminBtn"
            onClick={() => { setAdminError(""); setAdminPw(""); setAdminView("gate"); }}
          >
            {t.admin}
          </button>
        )}
        {adminView === "gate" && !!session && (
          <div id="adminGate">
            <form className="panel" onSubmit={submitAdminPassword}>
              <h2>{t.adminTitle}</h2>
              <div className="adm-sub">{t.adminSub}</div>
              <div className="lg-field">
                <label htmlFor="adm-pw">{t.pwLabel}</label>
                <input
                  {...FIELDS.verifyAdminPassword.password}
                  id="adm-pw"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={adminPw}
                  onChange={(e) => setAdminPw(e.target.value)}
                  autoFocus
                />
              </div>
              {adminError && <div className="lg-error" role="alert">{adminError}</div>}
              <button type="submit" className="btn green" disabled={verifyPw.isPending}>
                <IconKey />
                {verifyPw.isPending ? t.entering : t.pwEnter}
              </button>
              <button type="button" className="btn" onClick={closeAdmin}>
                <IconClose />
                {t.cancel}
              </button>
            </form>
          </div>
        )}
        {violationNotice && (
          <div id="violationNotice">
            <div className="panel">
              <h2>{t.violationTitle}</h2>
              <div className="adm-sub">{t.violationMsg}</div>
              <button type="button" className="btn" onClick={() => setViolationNotice(false)}>
                <IconClose />
                {t.understood}
              </button>
            </div>
          </div>
        )}
        {cheatingNotice && (
          <div id="cheatingNotice">
            <div className="panel">
              <h2 className="cheat-title">{t.cheatingTitle}</h2>
              <div className="adm-sub">{t.cheatingMsg}</div>
            </div>
          </div>
        )}
        {adminView === "panel" && !!session && (
          <div id="adminPanel">
            <div className="panel">
              <h2>{t.adminTitle}</h2>
              <div className="adm-row">
                <span>{t.adminPlayer}:</span>
                <b>{session.name}</b>
              </div>
              <div className="adm-count">
                {t.adminUnlocked}: <b>{adminCount}/195</b>
              </div>
              <div className="adm-bar" aria-hidden="true">
                <div className="adm-bar-fill" style={{ width: `${(adminCount / 195) * 100}%` }} />
              </div>
              <div className="adm-count">
                {t.adminMaps}: <b>{adminMapCount}/55</b>
              </div>
              <div className="adm-bar" aria-hidden="true">
                <div className="adm-bar-fill" style={{ width: `${(adminMapCount / 55) * 100}%` }} />
              </div>
              {adminCount >= 195 && adminMapCount >= 55 ? (
                <div className="adm-done" role="status">{t.allUnlocked}</div>
              ) : (
                <button
                  type="button"
                  className="btn green"
                  disabled={unlockAll.isPending}
                  onClick={() => unlockAll.mutate(session.id)}
                >
                  <IconUnlock />
                  {unlockAll.isPending ? t.unlocking : t.unlockAll}
                </button>
              )}
              {adminError && <div className="lg-error" role="alert">{adminError}</div>}
              {session.isOwner === true ? (
              <div className="adm-reset">
                <h3>{t.adminResetTitle}</h3>
                <div className="adm-reset-list">
                  {leaderboard.data && leaderboard.data.players.length > 0 ? (
                    leaderboard.data.players.map((p) => (
                      <div key={p.id} className="adm-reset-row">
                        <span className="adm-reset-name">{p.name}<small>{p.best} {t.pointsUnit}</small></span>
                        <button
                          type="button"
                          className="btn"
                          disabled={resetPw.isPending}
                          onClick={() => { setResetMsg(""); resetPw.mutate(p.id); }}
                        >
                          {resettingId === p.id ? t.resettingPw : t.resetPwBtn}
                        </button>
                      </div>
                    ))
                  ) : (
                    <div className="lb-empty">{leaderboard.isPending ? "…" : t.noPlayers}</div>
                  )}
                </div>
                {resetMsg && <div className="adm-done" role="status">{resetMsg}</div>}
              </div>
              ) : null}
              <button type="button" className="btn" onClick={closeAdmin}>
                <IconHome />
                {t.backHome}
              </button>
            </div>
          </div>
        )}
        {showGate && (
          <LoginGate
            lang={lang}
            onLoggedIn={acceptLogin}
          />
        )}
      </GameStage>
    </div>
  );
}

function LoginGate({
  lang,
  onLoggedIn,
}: {
  lang: Lang;
  onLoggedIn: (p: NonNullable<LoginPlayer>, created: boolean) => void;
}) {
  const t = COPY[lang];
  const [name, setName] = useState("");
  const [day, setDay] = useState("");
  const [month, setMonth] = useState("");
  const [year, setYear] = useState("");
  const [error, setError] = useState("");
  // Login password (2026-12-06): every login now carries one — a new
  // account is created with it, a returning account must match it.
  // It is optional in the form so a pre-password account can reach the
  // one-time setup screen by leaving it empty; the typed password is
  // sent to the server only and is never stored on this device.
  const [loginPassword, setLoginPassword] = useState("");
  // One-time password setup: a pre-password account (NULL hash) answers
  // needs_password_setup, and this screen collects the new password
  // twice before resubmitting the same login call.
  const [needSetup, setNeedSetup] = useState(false);
  const [setupPw, setSetupPw] = useState("");
  const [setupPw2, setSetupPw2] = useState("");
  // Owner-account gate: the server answers "password_required" for the one
  // protected name + birth date; only then does the admin-password field
  // appear. The typed password goes to the server for checking and is
  // never stored.
  const [needPw, setNeedPw] = useState(false);
  const [password, setPassword] = useState("");

  const login = useMutation({
    mutationFn: async (args: { name: string; birthDay: number; birthMonth: number; birthYear: number; password?: string; loginPassword?: string }) =>
      api.loginOrRegister(args),
    onSuccess: (res) => {
      if (res.status === "name_taken") {
        setError(t.errTaken);
        return;
      }
      if (res.status === "locked") {
        setError(t.errLocked);
        return;
      }
      if (res.status === "password_required") {
        setNeedPw(true);
        setError("");
        return;
      }
      if (res.status === "needs_password_setup") {
        setNeedSetup(true);
        setSetupPw("");
        setSetupPw2("");
        setError("");
        return;
      }
      if (res.status === "login_password_required") {
        setError(t.errPwShort);
        return;
      }
      if (res.status === "wrong_password") {
        // The admin-password field is showing (owner gate) → either
        // password may be wrong; clear both and keep the answer
        // generic on purpose (never which field). Otherwise only the
        // LOGIN password can be wrong — clear it and, if the setup
        // screen was showing, go back to the main form.
        if (needPw) {
          setPassword("");
          setLoginPassword("");
          setError(t.errWrongPw);
        } else {
          setLoginPassword("");
          setNeedSetup(false);
          setError(t.errPwWrong);
        }
        return;
      }
      if (res.player) onLoggedIn(res.player, res.created);
    },
    onError: (e) => {
      setError(e instanceof Error && e.message.includes("invalid_date") ? t.errDate : t.errOffline);
    },
  });

  const zodiac = zodiacFor(Number(day), Number(month));

  function submit(e: FormEvent) {
    e.preventDefault();
    const d = Number(day), m = Number(month), y = Number(year);
    if (name.trim().length < 2) { setError(t.errName); return; }
    if (
      !Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y) ||
      m < 1 || m > 12 || y < 1900 || y > new Date().getFullYear() ||
      d < 1 || d > daysInMonth(m, y)
    ) { setError(t.errDate); return; }
    if (loginPassword && loginPassword.length < 4) { setError(t.errPwShort); return; }
    setError("");
    login.mutate({
      name: name.trim(),
      birthDay: d,
      birthMonth: m,
      birthYear: y,
      ...(needPw ? { password } : {}),
      ...(loginPassword ? { loginPassword } : {}),
    });
  }

  // One-time password setup for a pre-password account: the new
  // password is typed twice (a typo here would lock the player out
  // until an admin reset), then the same login call runs with it —
  // the server stores it as the account's password and logs in.
  function submitSetup(e: FormEvent) {
    e.preventDefault();
    if (setupPw.length < 4) { setError(t.errPwShort); return; }
    if (setupPw !== setupPw2) { setError(t.errPwMismatch); return; }
    const d = Number(day), m = Number(month), y = Number(year);
    setError("");
    login.mutate({
      name: name.trim(),
      birthDay: d,
      birthMonth: m,
      birthYear: y,
      ...(needPw ? { password } : {}),
      loginPassword: setupPw,
    });
  }

  const dayOptions = Array.from({ length: 31 }, (_, i) => i + 1);
  const monthOptions = Array.from({ length: 12 }, (_, i) => i + 1);

  // One-time password setup (see needSetup above): shown instead of the
  // main login form until the account has a password.
  if (needSetup) {
    return (
      <div id="loginGate">
        <form className="panel" onSubmit={submitSetup}>
          <img className="lg-bird" src={logoBird} alt="P-Phoenix" />
          <h2>{t.pwSetupTitle}</h2>
          <div className="lg-sub">{t.pwSetupSub}</div>

          <div className="lg-field">
            <label htmlFor="lg-setup-pw">{t.pwLoginLabel}</label>
            <input
              {...FIELDS.loginOrRegister.loginPassword}
              id="lg-setup-pw"
              type="password"
              autoComplete="off"
              value={setupPw}
              onChange={(e) => setSetupPw(e.target.value)}
              autoFocus
            />
          </div>

          <div className="lg-field">
            <label htmlFor="lg-setup-pw2">{t.pwConfirmLabel}</label>
            <input
              {...FIELDS.loginOrRegister.loginPassword}
              id="lg-setup-pw2"
              type="password"
              autoComplete="off"
              value={setupPw2}
              onChange={(e) => setSetupPw2(e.target.value)}
            />
          </div>

          {error && <div className="lg-error" role="alert">{error}</div>}

          <button type="submit" className="btn green" disabled={login.isPending}>
            <IconEnter />
            {login.isPending ? t.entering : t.pwSetupBtn}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => { setNeedSetup(false); setError(""); }}
          >
            <IconClose />
            {t.cancel}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div id="loginGate">
      <form className="panel" onSubmit={submit}>
        <img className="lg-bird" src={logoBird} alt="P-Phoenix" />
        <h2>{t.loginTitle}</h2>
        <div className="lg-sub">{t.loginSub}</div>

        <div className="lg-field">
          <label htmlFor="lg-name">{t.nameLabel}</label>
          <input
            {...FIELDS.loginOrRegister.name}
            id="lg-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t.namePlaceholder}
            autoComplete="name"
          />
        </div>

        <div className="lg-field">
          <label>{t.dobLabel}</label>
          <div className="lg-dob">
            <div className="lg-field">
              <select aria-label={t.day} value={day} onChange={(e) => setDay(e.target.value)}>
                <option value="">{t.day}</option>
                {dayOptions.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div className="lg-field">
              <select aria-label={t.month} value={month} onChange={(e) => setMonth(e.target.value)}>
                <option value="">{t.month}</option>
                {monthOptions.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div className="lg-field">
              <input
                {...FIELDS.loginOrRegister.birthYear}
                aria-label={t.year}
                value={year}
                onChange={(e) => setYear(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                placeholder={t.year}
                inputMode="numeric"
              />
            </div>
          </div>
        </div>

        <div className="lg-field">
          <label htmlFor="lg-loginpw">{t.pwLoginLabel}</label>
          <div className="lg-sub" style={{ marginTop: -2 }}>{t.pwLoginSub}</div>
          <input
            {...FIELDS.loginOrRegister.loginPassword}
            id="lg-loginpw"
            type="password"
            autoComplete="off"
            value={loginPassword}
            onChange={(e) => setLoginPassword(e.target.value)}
          />
        </div>

        {zodiac && (
          <div className="lg-zodiac" role="status">
            <span className="lg-glyph" aria-hidden="true">{zodiac.glyph}</span>
            <span>
              {t.yourSign}: {lang === "vi" ? zodiac.vi : zodiac.en}
              <small>{lang === "vi" ? zodiac.rangeVi : zodiac.rangeEn}</small>
            </span>
          </div>
        )}

        {needPw && (
          <div className="lg-field">
            <label htmlFor="lg-pw">{t.loginPwLabel}</label>
            <div className="lg-sub" style={{ marginTop: -2 }}>{t.loginPwSub}</div>
            <input
              {...FIELDS.loginOrRegister.password}
              id="lg-pw"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
          </div>
        )}

        {error && <div className="lg-error" role="alert">{error}</div>}

        <button type="submit" className="btn green" disabled={login.isPending}>
          <IconEnter />
          {login.isPending ? t.entering : t.enter}
        </button>
      </form>
    </div>
  );
}
