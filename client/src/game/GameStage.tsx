// The game stage: the exact DOM the ported engine drives (same ids as
// p-phoenix-2), mounted once. React overlays for §16 (leaderboard, login
// gate) are rendered as children inside #stage so they position against it.

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import {
mountGame,
type EngineControls,
type EngineHooks,
} from "./engine";
import { CHAR_DATA } from "./chars";
import logoBird from "../assets/logo-bird.png";
import coinImg from "../assets/coin.png";
import iconImg from "../assets/icon-192.png";
import "./game.css";

const NEXT_TRACK_SVG = (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M9.5 17.6V6.4L17 5v10.4" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    <ellipse cx="7.1" cy="17.6" rx="2.5" ry="2.1" fill="#fff" />
    <ellipse cx="14.6" cy="15.4" rx="2.5" ry="2.1" fill="#fff" />
    <rect x="19.8" y="5" width="2.3" height="12.5" rx="1.1" fill="#fff" />
  </svg>
);

const CHEST_SVG = (
  <svg width="40" height="40" viewBox="0 0 48 48" aria-hidden="true">
    <path d="M6 20 C6 10 14 6 24 6 C34 6 42 10 42 20 L42 24 L6 24 Z" fill="#a35b16" stroke="#6e3a08" strokeWidth="2.4" />
    <rect x="6" y="24" width="36" height="16" rx="2" fill="#c97a24" stroke="#6e3a08" strokeWidth="2.4" />
    <rect x="20" y="20" width="8" height="12" rx="2" fill="#ffc93c" stroke="#8a5a00" strokeWidth="2" />
    <circle cx="24" cy="27" r="2.4" fill="#8a5a00" />
    <rect x="6" y="24" width="36" height="4" fill="#8a4d10" />
  </svg>
);

export function GameStage({
  hooksRef,
  controlsRef,
  children,
  homeSlot,
}: {
  hooksRef: RefObject<EngineHooks>;
  controlsRef: RefObject<EngineControls | null>;
  children?: ReactNode;
  /** The player box: rendered inside #home but CSS-positioned at the
      top-left of the stage, directly under the top bar (VI/EN + bird) —
      far above the bottom-anchored PLAY cluster, so it can never touch
      or cover the PLAY button. */
  homeSlot?: ReactNode;
}) {
  const mountedRef = useRef(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  // Touch feedback for the shared button system (visual only — positions,
  // labels and behaviour untouched): a ripple spreads from the exact touch
  // point on any button, and tapping PLAY bursts a few small fire sparks.
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const stage: HTMLDivElement = stageEl;
    const SELECTOR = ".btn, .icon-btn, .close-x, .rs-x, #chestBar, #adminBtn, .cell, .lb-all, .lb-switch, .shop-tab, .map-card";
    function onPointerDown(e: PointerEvent) {
      const target = e.target instanceof Element ? e.target.closest(SELECTOR) : null;
      if (!target || !(target instanceof HTMLElement)) return;
      const rect = target.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const ripple = document.createElement("span");
        ripple.className = "btn-ripple";
        const size = Math.max(rect.width, rect.height) * 2.2;
        ripple.style.width = `${size}px`;
        ripple.style.height = `${size}px`;
        ripple.style.left = `${e.clientX - rect.left}px`;
        ripple.style.top = `${e.clientY - rect.top}px`;
        target.appendChild(ripple);
        window.setTimeout(() => ripple.remove(), 700);
      }
      if (target.id === "playBtn" || target.id === "chestBar") {
        const stageRect = stage.getBoundingClientRect();
        const cx = rect.left + rect.width / 2 - stageRect.left;
        const cy = rect.top + rect.height / 2 - stageRect.top;
        const gold = target.id === "chestBar";
        for (let i = 0; i < 12; i++) {
          const p = document.createElement("span");
          p.className = gold ? "fire-p gold-p" : "fire-p";
          const angle = Math.random() * Math.PI * 2;
          const dist = 34 + Math.random() * 62;
          p.style.left = `${cx - 4}px`;
          p.style.top = `${cy - 4}px`;
          p.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
          p.style.setProperty("--dy", `${Math.sin(angle) * dist - 22}px`);
          stage.appendChild(p);
          window.setTimeout(() => p.remove(), 850);
        }
      }
    }
    stage.addEventListener("pointerdown", onPointerDown);
    return () => stage.removeEventListener("pointerdown", onPointerDown);
  }, []);

  useEffect(() => {
    if (mountedRef.current) return;
    mountedRef.current = true;
    const proxy: EngineHooks = {
      onProgress: (p) => hooksRef.current.onProgress?.(p),
      onScreen: (s) => hooksRef.current.onScreen?.(s),
      onLang: (l) => hooksRef.current.onLang?.(l),
    };
    const controls = mountGame(proxy);
    controlsRef.current = controls;
    return () => {
      controls.destroy();
      controlsRef.current = null;
      mountedRef.current = false;
    };
    // Mount once; hooks are read through the ref so re-renders never remount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const firstChar = CHAR_DATA[0]?.f ?? "";

  return (
    <div id="stage" ref={stageRef}>
      <canvas id="game" />

      {/* HUD lúc chơi */}
      <div className="layer hidden" id="hud">
        <img id="hudBadge" src={iconImg} alt="" />
        <div id="hudScore" className="flap-text">0</div>
        <div id="tapHint" className="flap-text hidden" />
        <div id="countNum" className="flap-text hidden" />
      </div>

      {/* Thanh trên cùng (màn chính) */}
      <div className="topbar" id="topbar">
        <div className="top-left">
          <button type="button" className="icon-btn" id="langBtn" aria-label="Language">VI</button>
          <img id="topBird" src={logoBird} alt="P-Phoenix" />
        </div>
        <div className="top-right">
          <span className="coin-pill"><img className="coin-ic" src={coinImg} alt="" /><span id="coinCount">0</span></span>
          <button type="button" className="icon-btn" id="nextBtn" aria-label="Next track">{NEXT_TRACK_SVG}</button>
          <button type="button" className="icon-btn" id="muteBtn" aria-label="Sound" />
        </div>
      </div>

      {/* Thanh nút lúc đang chơi */}
      <div className="topbar hidden" id="gamebar" style={{ justifyContent: "flex-end" }}>
        <div className="top-right">
          <button type="button" className="icon-btn" id="pauseBtn" aria-label="Pause">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="6" y="5" width="4.4" height="14" rx="1.6" fill="#fff" /><rect x="13.6" y="5" width="4.4" height="14" rx="1.6" fill="#fff" /></svg>
          </button>
          <button type="button" className="icon-btn" id="nextBtn2" aria-label="Next track">{NEXT_TRACK_SVG}</button>
          <button type="button" className="icon-btn" id="muteBtn2" aria-label="Sound" />
        </div>
      </div>

      {/* Màn hình chính — hộp Người chơi neo ở góc trái trên cùng ngay
          dưới thanh trên (CSS #leaderboard); phần còn lại xếp chồng neo
          đáy theo thứ tự: PLAY → avatar → thưởng ngày → Chọn nhân vật →
          ghi công nhạc, khoảng cách cố định, không phần tử nào che phần
          tử nào (yêu cầu 3/12). */}
      <div className="layer" id="home">
        {homeSlot}
        <div className="menu">
          <button type="button" className="btn big" id="playBtn" />
          <div id="homeBest" className="flap-text" />
        </div>
        <div id="homeBird"><img id="homeBirdImg" src={firstChar} alt="" /></div>
        {/* Dải thưởng ngày — ngang, nằm trong luồng bố cục (§16.4) */}
        <div id="rewardStrip" className="hidden">
          <div className="rs-head">
            <span className="rs-title flap-text" id="rewardTitle" />
            <button type="button" className="rs-x" id="rewardClose" aria-label="Close">✕</button>
          </div>
          <div id="rewardDays" />
          <button type="button" className="btn green" id="rewardClaim" />
        </div>
        <button type="button" className="btn blue" id="charBtn" />
        <div id="musicCredit">Music: Kevin MacLeod (incompetech.com), CC BY 4.0</div>
      </div>

      {/* Cửa hàng: hai mục Nhân vật / Bản đồ */}
      <div className="layer hidden" id="select">
        <div className="sel-head">
          <button type="button" className="icon-btn" id="backBtn" aria-label="Back">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 4 L7 12 L15 20" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <h2 className="flap-text" id="selTitle" />
          <span className="coin-pill"><img className="coin-ic" src={coinImg} alt="" /><span id="coinCount2">0</span></span>
        </div>
        <div id="shopTabs">
          <button type="button" className="shop-tab active" id="tabChars" />
          <button type="button" className="shop-tab" id="tabMaps" />
        </div>
        <button type="button" id="chestBar">
          <span className="chest-ic" id="chestIcon">{CHEST_SVG}</span>
          <span className="chest-txt"><span id="chestTitle" /><small id="chestSub" /></span>
          <span className="coin-pill"><img className="coin-ic" src={coinImg} alt="" /><span id="chestPrice">2.000</span></span>
        </button>
        <div id="grid" />
        <div id="mapList" className="hidden" />
        <div id="selBar" className="hidden">
          <img id="selAvatar" src={firstChar} alt="" />
          <div id="selInfo" />
          <button type="button" className="btn green" id="selAction" style={{ width: "auto" }} />
        </div>
      </div>

      {/* Tạm dừng */}
      <div className="layer veil hidden" id="pauseVeil">
        <div className="panel">
          <h2 id="pauseTitle" />
          <button type="button" className="btn green" id="resumeBtn" />
          <button type="button" className="btn" id="pauseHomeBtn" />
        </div>
      </div>

      {/* Thua */}
      <div className="layer veil hidden" id="overVeil" style={{ background: "rgba(15,5,2,.35)" }}>
        <div className="panel-wrap">
          <div className="panel" id="overPanel">
            <div id="newRecord" className="hidden" />
            <h2 id="overTitle" />
            <img id="overAvatar" src={firstChar} alt="" />
            <div className="bignum" id="overScore">0</div>
            <div className="rowline"><img className="coin-ic" src={coinImg} alt="" /><span id="overCoins">0</span></div>
            <div className="rowline" id="overBestRow" />
            <button type="button" className="btn green" id="againBtn" />
            <button type="button" className="btn blue" id="overCharBtn" />
            <button type="button" className="btn" id="overHomeBtn" />
            <button type="button" className="btn" id="shareBtn" />
          </div>
        </div>
      </div>

      {/* Xác nhận mua */}
      <div className="layer veil hidden" id="confirmVeil">
        <div className="panel">
          <h2 id="confirmTitle" />
          <img
            id="confirmAvatar"
            style={{ width: 84, height: 84, borderRadius: "50%", objectFit: "cover", border: "3px solid var(--gold)", background: "#20242c" }}
            src={firstChar}
            alt=""
          />
          <div className="rowline" id="confirmText" />
          <button type="button" className="btn green" id="confirmYes" />
          <button type="button" className="btn" id="confirmNo" />
        </div>
      </div>

      {/* Mở hòm */}
      <div className="layer veil hidden" id="chestVeil">
        <div className="panel">
          <h2 id="chestResultTitle" />
          <img
            id="chestAvatar"
            style={{ width: 110, height: 110, borderRadius: "50%", objectFit: "cover", border: "4px solid var(--gold)", background: "#20242c" }}
            src={firstChar}
            alt=""
          />
          <div className="rowline" id="chestResultText" />
          <button type="button" className="btn green" id="chestOk" />
        </div>
      </div>

      <canvas id="confetti" className="hidden" />
      <div id="toast" />

      {/* Lớp phủ React: danh sách người chơi + cổng đăng nhập (§16) */}
      {children}

      {/* Màn hình chờ */}
      <div className="layer" id="loading">
        <img src={logoBird} alt="P-Phoenix" />
        <div className="load-track"><div className="load-fill" id="loadFill" /></div>
        <div id="loadPct" className="flap-text">0%</div>
      </div>
    </div>
  );
}
