import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NISH_ONLINE_GAMES } from "./nish-online-games-catalog.js";
import { createGameState, GAME_HEIGHT, GAME_WIDTH, stepGame } from "./nish-online-games-engine.js";
import { drawGameFrame } from "./nish-online-games-renderer.js";
import { createNish3DRenderer } from "./nish-online-games-webgl.js";
import { clearGameProgress, createEmptyGameProgress, getGameProgressSummary, loadGameProgress, recordGameOutcome, recordGameStart, saveGameProgress } from "./nish-online-games-storage.js";
import "./nish-online-games.css";

const ARCADE_PATH = "/nish1/nishonlinegames";
const GAME_BY_ID = new Map(NISH_ONLINE_GAMES.map(game => [game.id, game]));
const CONTROL_CODES = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "KeyA", "KeyD", "KeyW", "KeyS", "Space", "ShiftLeft", "ShiftRight"]);

function readScore(progress, gameId) {
  return getGameProgressSummary(progress, gameId);
}

function formatScore(score) {
  return new Intl.NumberFormat("en", { maximumFractionDigits: 0 }).format(score || 0);
}

function progressPercent(progress, game) {
  return Math.round((Math.max(0, progress.unlockedLevel - 1) / game.maxLevels) * 100);
}

function controlList(gameId) {
  switch (gameId) {
    case "neon-dash": return [{ code: "ArrowLeft", label: "LEFT" }, { code: "Space", label: "JUMP" }, { code: "ArrowRight", label: "RIGHT" }];
    case "crystal-breaker": return [{ code: "ArrowLeft", label: "LEFT" }, { code: "Space", label: "LAUNCH" }, { code: "ArrowRight", label: "RIGHT" }];
    case "maze-escape": case "orbit-runner-3d": return [{ code: "ArrowUp", label: "UP" }, { code: "ArrowLeft", label: "LEFT" }, { code: "ArrowDown", label: "DOWN" }, { code: "ArrowRight", label: "RIGHT" }];
    case "star-blaster": return [{ code: "ArrowUp", label: "UP" }, { code: "ArrowLeft", label: "LEFT" }, { code: "Space", label: "FIRE" }, { code: "ArrowRight", label: "RIGHT" }, { code: "ArrowDown", label: "DOWN" }];
    case "neon-snake": return [{ code: "ArrowUp", label: "UP" }, { code: "ArrowLeft", label: "LEFT" }, { code: "ArrowDown", label: "DOWN" }, { code: "ArrowRight", label: "RIGHT" }];
    case "flap-flight": return [{ code: "Space", label: "FLAP" }];
    case "skyway-racer": return [{ code: "ArrowLeft", label: "LEFT" }, { code: "ArrowRight", label: "RIGHT" }];
    case "world-walker-3d": return [{ code: "ArrowUp", label: "UP" }, { code: "ArrowLeft", label: "LEFT" }, { code: "ArrowDown", label: "DOWN" }, { code: "ArrowRight", label: "RIGHT" }];
    default: return [];
  }
}

function KeyButton({ code, label, onPress, onRelease }) {
  const press = event => {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onPress(code);
  };
  const release = event => {
    event.preventDefault();
    onRelease(code);
  };
  return <button className={`nish-games-key${label === "FIRE" || label === "JUMP" || label === "FLAP" ? " is-action" : ""}`} type="button" aria-label={label} onPointerDown={press} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onContextMenu={event => event.preventDefault()}>{label === "UP" ? "↑" : label === "DOWN" ? "↓" : label === "LEFT" ? "←" : label === "RIGHT" ? "→" : label}</button>;
}

function GameCard({ game, progress, index }) {
  const saved = readScore(progress, game.id);
  return <article className={`nish-games-card game-${game.id}`} style={{ "--game-accent": game.accent, "--card-order": index }}>
    <div className="nish-games-card-art" aria-hidden="true"><span className="nish-games-card-orb" /><span className="nish-games-card-track" /><i className="nish-games-card-spark spark-one" /><i className="nish-games-card-spark spark-two" /><b>{String(index + 1).padStart(2, "0")}</b></div>
    <div className="nish-games-card-copy"><div className="nish-games-card-tags"><span>{game.mode} GAME</span><span>{game.maxLevels} LEVELS</span></div><h2>{game.title}</h2><p>{game.description}</p>
      <div className="nish-games-card-progress"><div><span>CAMPAIGN</span><b>{saved.unlockedLevel > 1 ? `LEVEL ${saved.unlockedLevel} UNLOCKED` : "LEVEL 01 READY"}</b></div><div className="nish-games-progress-track"><i style={{ width: `${progressPercent(saved, game)}%` }} /></div><small>{saved.wins} wins · best {formatScore(saved.bestScore)}</small></div>
      <a className="nish-games-launch" href={`${ARCADE_PATH}/${game.id}`}>Open game <span aria-hidden="true">↗</span></a>
    </div>
  </article>;
}

export default function NishOnlineGamesPage({ selectedGameId = "" }) {
  const game = GAME_BY_ID.get(selectedGameId) || null;
  const [progress, setProgress] = useState(() => loadGameProgress());
  const [levelChoice, setLevelChoice] = useState(1);
  const [mode, setMode] = useState("ready");
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [webglAvailable, setWebglAvailable] = useState(false);
  const [isGameFullscreen, setIsGameFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const [hud, setHud] = useState({ score: 0, lives: 3, distance: 0 });
  const [outcome, setOutcome] = useState(null);
  const canvasRef = useRef(null);
  const webglCanvasRef = useRef(null);
  const webglRendererRef = useRef(null);
  const playPanelRef = useRef(null);
  const stageRef = useRef(null);
  const gameStateRef = useRef(null);
  const keysRef = useRef(new Set());
  const pointerXRef = useRef(null);
  const pointerLookRef = useRef(null);
  const outcomeSavedRef = useRef(false);
  const progressRef = useRef(progress);
  progressRef.current = progress;

  const toggleGameFullscreen = useCallback(async () => {
    const panel = playPanelRef.current;
    if (!panel) return;
    setFullscreenError("");
    if (isGameFullscreen) {
      setIsGameFullscreen(false);
      if (typeof document !== "undefined" && document.fullscreenElement === panel && typeof document.exitFullscreen === "function") {
        try { await document.exitFullscreen(); } catch { /* The expanded in-page view is still closed below. */ }
      }
      return;
    }
    setIsGameFullscreen(true);
    if (typeof panel.requestFullscreen === "function") {
      try { await panel.requestFullscreen({ navigationUI: "hide" }); }
      catch { setFullscreenError("The browser kept the game in expanded in-page mode. Use Close full screen to return."); }
    }
  }, [isGameFullscreen]);

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const onFullscreenChange = () => setIsGameFullscreen(document.fullscreenElement === playPanelRef.current);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    if (!isGameFullscreen || typeof document === "undefined") return undefined;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => { document.documentElement.style.overflow = previousOverflow; };
  }, [isGameFullscreen]);

  useEffect(() => {
    webglRendererRef.current?.dispose?.();
    webglRendererRef.current = null;
    setWebglAvailable(false);
    pointerLookRef.current = null;
    setIsGameFullscreen(false);
    setFullscreenError("");
    if (typeof document !== "undefined" && document.fullscreenElement === playPanelRef.current && typeof document.exitFullscreen === "function") {
      void Promise.resolve(document.exitFullscreen()).catch(() => {});
    }
    if (!game) { setMode("ready"); setOutcome(null); return; }
    const saved = readScore(progressRef.current, game.id);
    setLevelChoice(saved.lastPlayedLevel);
    setMode("ready");
    setOutcome(null);
  }, [game?.id]);

  const persistProgress = useCallback(next => {
    progressRef.current = next;
    setProgress(next);
    if (!saveGameProgress(next)) setStorageAvailable(false);
  }, []);

  const startGame = useCallback(level => {
    if (!game) return;
    const saved = readScore(progressRef.current, game.id);
    const selectedLevel = Math.max(1, Math.min(saved.unlockedLevel, game.maxLevels, Number(level) || saved.lastPlayedLevel));
    const nextProgress = recordGameStart(progressRef.current, game.id, selectedLevel);
    persistProgress(nextProgress);
    gameStateRef.current = createGameState(game.id, selectedLevel);
    keysRef.current.clear();
    pointerXRef.current = null;
    pointerLookRef.current = null;
    outcomeSavedRef.current = false;
    setOutcome(null);
    setHud({ score: 0, lives: game.id === "crystal-breaker" ? gameStateRef.current.ballsRemaining : game.id === "world-walker-3d" ? gameStateRef.current.gems.length : gameStateRef.current.lives, distance: 0 });
    setMode("playing");
  }, [game, persistProgress]);

  const exitGame = useCallback(() => {
    keysRef.current.clear();
    pointerLookRef.current = null;
    if (typeof document !== "undefined" && document.fullscreenElement === playPanelRef.current && typeof document.exitFullscreen === "function") {
      void Promise.resolve(document.exitFullscreen()).catch(() => {});
    }
    setIsGameFullscreen(false);
    setFullscreenError("");
    webglRendererRef.current?.dispose?.();
    webglRendererRef.current = null;
    setWebglAvailable(false);
    setMode("ready");
    setOutcome(null);
  }, []);

  useEffect(() => {
    if (mode !== "playing" || !game) return undefined;
    stageRef.current?.focus({ preventScroll: true });
    const onKeyDown = event => {
      if (event.code === "Escape" || event.code === "KeyP") {
        event.preventDefault();
        pointerLookRef.current = null;
        setMode("paused");
        return;
      }
      if (!CONTROL_CODES.has(event.code)) return;
      event.preventDefault();
      keysRef.current.add(event.code);
    };
    const onKeyUp = event => {
      if (CONTROL_CODES.has(event.code)) {
        event.preventDefault();
        keysRef.current.delete(event.code);
      }
    };
    const onBlur = () => keysRef.current.clear();
    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp, { passive: false });
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      keysRef.current.clear();
    };
  }, [mode, game]);

  useEffect(() => {
    if (mode !== "playing" || !game) return undefined;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!context || !gameStateRef.current) return undefined;
    if (game.mode === "3D" && !webglRendererRef.current) webglRendererRef.current = createNish3DRenderer(webglCanvasRef.current);
    setWebglAvailable(Boolean(game.mode === "3D" && webglRendererRef.current));
    let animationFrame = 0;
    let previousTime = 0;
    let hudTime = 0;
    const pressed = code => keysRef.current.has(code);
    const animate = now => {
      if (!previousTime) previousTime = now;
      const elapsed = Math.min(0.05, Math.max(0, (now - previousTime) / 1000));
      previousTime = now;
      const state = gameStateRef.current;
      const input = {
        left: pressed("ArrowLeft") || pressed("KeyA"),
        right: pressed("ArrowRight") || pressed("KeyD"),
        up: pressed("ArrowUp") || pressed("KeyW"),
        down: pressed("ArrowDown") || pressed("KeyS"),
        jump: pressed("Space") || pressed("ArrowUp"),
        flap: pressed("Space") || pressed("ArrowUp"),
        fire: pressed("Space"),
        launch: pressed("Space"),
        sprint: pressed("ShiftLeft") || pressed("ShiftRight"),
        ...(game.id === "crystal-breaker" && Number.isFinite(pointerXRef.current) ? { pointerX: pointerXRef.current } : {}),
      };
      stepGame(state, input, elapsed);
      const renderer = game.mode === "3D" ? webglRendererRef.current : null;
      if (renderer) {
        try { renderer.draw(state, game); }
        catch { webglRendererRef.current = null; setWebglAvailable(false); drawGameFrame(context, state, game); }
      } else drawGameFrame(context, state, game);
      if (now - hudTime > 120) {
        hudTime = now;
        setHud({ score: state.score, lives: game.id === "crystal-breaker" ? state.ballsRemaining : game.id === "world-walker-3d" ? state.gems.length : state.lives, distance: state.distance || 0 });
      }
      if (state.status === "playing") {
        animationFrame = window.requestAnimationFrame(animate);
      } else if (!outcomeSavedRef.current) {
        outcomeSavedRef.current = true;
        const won = state.status === "won";
        const result = { won, level: state.level, score: state.score, lives: game.id === "crystal-breaker" ? state.ballsRemaining : state.lives };
        const next = recordGameOutcome(progressRef.current, game.id, result);
        persistProgress(next);
        setOutcome(result);
        setLevelChoice(Math.min(next[game.id].unlockedLevel, won ? state.level + 1 : state.level));
        setMode("result");
      }
    };
    animationFrame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [game, mode, persistProgress]);

  const onPointerDown = event => {
    if (game?.id !== "world-walker-3d" || mode !== "playing") return;
    event.preventDefault();
    pointerLookRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    stageRef.current?.focus({ preventScroll: true });
  };
  const onPointerMove = event => {
    if (game?.id === "crystal-breaker") {
      const rect = event.currentTarget.getBoundingClientRect();
      if (!rect.width) return;
      pointerXRef.current = Math.max(0, Math.min(GAME_WIDTH, (event.clientX - rect.left) / rect.width * GAME_WIDTH));
      return;
    }
    const previous = pointerLookRef.current;
    const state = gameStateRef.current;
    if (game?.id !== "world-walker-3d" || mode !== "playing" || !previous || previous.pointerId !== event.pointerId || !state?.player) return;
    const deltaX = event.clientX - previous.x;
    const deltaY = event.clientY - previous.y;
    previous.x = event.clientX;
    previous.y = event.clientY;
    state.player.yaw += deltaX * 0.0045;
    state.player.pitch = Math.max(-0.55, Math.min(0.45, state.player.pitch - deltaY * 0.0035));
  };
  const stopPointerLook = event => {
    if (pointerLookRef.current?.pointerId === event.pointerId) pointerLookRef.current = null;
  };
  const pressControl = useCallback(code => keysRef.current.add(code), []);
  const releaseControl = useCallback(code => keysRef.current.delete(code), []);
  const resetProgress = () => {
    if (!window.confirm("Clear all nine games' saved levels and best scores from this browser?")) return;
    const empty = createEmptyGameProgress();
    progressRef.current = empty;
    setProgress(empty);
    if (!clearGameProgress()) setStorageAvailable(false);
    setLevelChoice(1);
    setMode("ready");
    setOutcome(null);
  };

  const currentProgress = useMemo(() => game ? readScore(progress, game.id) : null, [game, progress]);
  const nextLevelAvailable = Boolean(game && outcome?.won && outcome.level < game.maxLevels && currentProgress?.unlockedLevel > outcome.level);

  return <div className="nish-games-page">
    <header className="nish-games-topbar">
      <a className="nish-games-brand" href="/home" aria-label="Nish Productions home"><span>n</span><b>NISH <i>ARCADE</i></b></a>
      <nav aria-label="Arcade navigation"><a href="/home/productions">Productions</a><i>/</i><a href={ARCADE_PATH}>Online Games</a>{game && <><i>/</i><span>{game.title.split(" — ")[0]}</span></>}</nav>
      <div className="nish-games-top-actions"><a className="nish-games-back" href={ARCADE_PATH}>← <span>All games</span></a><a className="nish-games-close" href="/home/productions" aria-label="Close Nish Online Games and return to productions"><span aria-hidden="true">×</span><b>Close</b></a></div>
    </header>

    {!game ? <main className="nish-games-main nish-games-lobby">
      <section className="nish-games-hero"><div className="nish-games-hero-copy"><p className="nish-games-kicker"><i /> NISH ONLINE GAMES <span>·</span> BROWSER ARCADE</p><h1>Pick a game.<br /><em>Chase a new high.</em></h1><p>Nine solo browser games span fast 2D challenges, neon 3D runs, and a first-person walking adventure. Each game has a 50-level campaign, and your unlocks and best scores stay in this browser.</p><div className="nish-games-hero-pills"><span>09 GAMES</span><span>450 CAMPAIGN LEVELS</span><span>LOCAL SAVES</span></div></div><div className="nish-games-hero-art" aria-hidden="true"><span className="nish-games-planet planet-one" /><span className="nish-games-planet planet-two" /><i className="nish-games-orbit orbit-one" /><i className="nish-games-orbit orbit-two" /><b>PLAY<br />LOCAL</b></div><span className="nish-games-hero-index">N° 09 <i /> 2D / 3D</span></section>
      <section className="nish-games-lobby-heading"><div><p>THE ARCADE <i /></p><h2>Choose your next run</h2></div><span>Saved on this device <b>↗</b></span></section>
      <div className="nish-games-grid">{NISH_ONLINE_GAMES.map((item, index) => <GameCard key={item.id} game={item} progress={progress} index={index} />)}</div>
      <section className="nish-games-local-note"><span aria-hidden="true">◉</span><p><b>Solo play · local saves.</b> These browser-playable games are not networked multiplayer. Levels and scores stay in this browser's localStorage; separate aggregate production presence never receives game inputs or scores. No account is needed. Clearing site data resets local progress.</p><button type="button" onClick={resetProgress}>Reset local progress</button></section>
    </main> : <main className="nish-games-main nish-games-detail">
      <section className="nish-games-detail-hero" style={{ "--game-accent": game.accent }}><p className="nish-games-kicker"><i /> {game.mode} CAMPAIGN <span>·</span> {game.maxLevels} LEVELS</p><h1>{game.title}</h1><p>{game.description}</p><div className="nish-games-detail-stats"><span><small>UNLOCKED</small><b>{String(currentProgress?.unlockedLevel || 1).padStart(2, "0")} / {game.maxLevels}</b></span><span><small>BEST SCORE</small><b>{formatScore(currentProgress?.bestScore)}</b></span><span><small>CAMPAIGN WINS</small><b>{currentProgress?.wins || 0}</b></span></div></section>
      {mode === "playing" || mode === "paused" || mode === "result" ? <section ref={playPanelRef} className={`nish-games-play-panel${mode === "playing" ? " is-playing" : ""}${isGameFullscreen ? " is-fullscreen-mode" : ""}`}>
        <div className="nish-games-play-heading"><div><p>LIVE RUN <i /></p><h2>{game.title.split(" — ")[1] || game.title}</h2></div><div className="nish-games-live-stats"><span>LEVEL <b>{String(gameStateRef.current?.level || levelChoice).padStart(2, "0")}</b></span><span>SCORE <b>{formatScore(hud.score)}</b></span><span>{game.id === "crystal-breaker" ? "ORBS" : game.id === "world-walker-3d" ? "GEMS" : "HULL"} <b>{hud.lives}</b></span></div><button className="nish-games-fullscreen-toggle" type="button" onClick={toggleGameFullscreen} aria-label={isGameFullscreen ? "Close full-screen game view" : "Open game in full screen"} title={isGameFullscreen ? "Close full screen" : "Open full screen"}>{isGameFullscreen ? <><span aria-hidden="true">×</span> Close screen</> : <><span aria-hidden="true">⛶</span> Full screen</>}</button><button className="nish-games-exit-run" type="button" onClick={exitGame} aria-label="Close game and return to its menu"><span aria-hidden="true">×</span> Close game</button></div>
        <div ref={stageRef} className="nish-games-stage" tabIndex={-1} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={stopPointerLook} onPointerCancel={stopPointerLook} onLostPointerCapture={stopPointerLook} aria-label={game.id === "world-walker-3d" ? "3D maze view; drag to look around" : `${game.title} play area`}>
          <canvas ref={canvasRef} className={`nish-games-fallback-canvas${webglAvailable ? " is-webgl-hidden" : ""}`} width={GAME_WIDTH} height={GAME_HEIGHT} role="img" aria-label={`${game.title} game canvas`} />
          {game.mode === "3D" && <canvas ref={webglCanvasRef} className={`nish-games-webgl-canvas${webglAvailable ? " is-active" : ""}`} width={GAME_WIDTH} height={GAME_HEIGHT} aria-hidden="true" />}
          {game.id === "world-walker-3d" && mode === "playing" && <span className="nish-games-walker-crosshair" aria-hidden="true"><i /><b /></span>}
          {mode === "paused" && <div className="nish-games-overlay"><div><span>RUN PAUSED</span><h3>Take a breather.</h3><p>Your current run is waiting right here.</p><button type="button" className="nish-games-primary" onClick={() => setMode("playing")}>Resume run <b>→</b></button><button type="button" className="nish-games-secondary" onClick={exitGame}>Exit to game menu</button></div></div>}
          {mode === "result" && <div className="nish-games-overlay"><div><span className={outcome?.won ? "is-win" : "is-loss"}>{outcome?.won ? "LEVEL CLEARED" : "RUN OVER"}</span><h3>{outcome?.won ? "Nice run." : "The next run is yours."}</h3><p>Level {outcome?.level} · Score {formatScore(outcome?.score)}{outcome?.won ? " · next level saved" : " · best score saved"}</p><div className="nish-games-result-actions"><button type="button" className="nish-games-primary" onClick={() => startGame(levelChoice)}>Play again <b>↗</b></button>{nextLevelAvailable && <button type="button" className="nish-games-secondary" onClick={() => startGame(outcome.level + 1)}>Next level {outcome.level + 1} <b>→</b></button>}</div></div></div>}
        </div>
        <div className="nish-games-under-stage"><span>{game.controls}</span><button type="button" className="nish-games-pause" disabled={mode !== "playing"} onClick={() => { pointerLookRef.current = null; setMode("paused"); }}>Ⅱ Pause <small>(Esc)</small></button></div>
        {fullscreenError && <p className="nish-games-fullscreen-error" role="status">{fullscreenError}</p>}
        <div className={`nish-games-touch-controls controls-${game.id}`} aria-label="Touch game controls">{controlList(game.id).map(control => <KeyButton key={control.code + control.label} {...control} onPress={pressControl} onRelease={releaseControl} />)}</div>
      </section> : <section className="nish-games-ready-panel"><div className="nish-games-ready-copy"><p>READY WHEN YOU ARE <i /></p><h2>Set your stage.</h2><p>{game.goal} Clear a level to unlock the next one, then keep building your local campaign.</p><div className="nish-games-level-picker"><label htmlFor="nish-games-level">Choose unlocked level</label><select id="nish-games-level" value={levelChoice} onChange={event => setLevelChoice(Number(event.target.value))}>{Array.from({ length: currentProgress?.unlockedLevel || 1 }, (_, index) => <option key={index + 1} value={index + 1}>Level {String(index + 1).padStart(2, "0")}</option>)}</select><span>of {game.maxLevels}</span></div><button type="button" className="nish-games-primary nish-games-start" onClick={() => startGame(levelChoice)}>{currentProgress?.starts ? "Continue campaign" : "Start level 01"}<b>→</b></button></div><div className="nish-games-ready-side"><span className="nish-games-ready-icon" aria-hidden="true">{game.mode === "3D" ? "◉" : "✦"}</span><small>HOW TO PLAY</small><h3>{game.controls}</h3><p>{game.goal}</p><div className="nish-games-ready-level"><span>LEVEL SELECT</span><b>{String(levelChoice).padStart(2, "0")} <i>/ {game.maxLevels}</i></b></div></div></section>}
      <section className="nish-games-detail-footer"><a href={ARCADE_PATH}>← Back to all nine games</a><span>Progress saves locally on this device.</span><a href="/home/productions">Close arcade ×</a></section>
    </main>}

    <footer className="nish-games-footer"><a href="/home">Nish Productions</a><span>BUILT FOR THE NEXT HIGH SCORE <i /> NINE GAMES · 450 LEVELS</span><a href="/privacy">Privacy</a></footer>
    {!storageAvailable && <p className="nish-games-storage-warning" role="status">This browser blocked localStorage, so progress will not survive a refresh.</p>}
  </div>;
}
