import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { cineAudio } from './lib/audio';
import { clearSeenEffects, hasEffectBeenSeen, markEffectSeen } from './lib/effectDedup';
import { cineHaptics } from './lib/haptics';
import { loadPreferences, loadSession, savePreferences, saveSession } from './lib/preferences';
import { startBackendReadinessProbe } from './lib/readinessProbe';
import { forceReconnectSocket, getSocket } from './lib/socket';
import { createAttachWatchdog, isCurrentAttachAttempt, isAttachedSocket } from './lib/sessionAttachment';
import type {
  ActiveSession,
  CardDefinition,
  ConnectionState,
  PlayerPreferences,
  PrivateHintResult,
  PublicGameSnapshot,
  RoomSettings,
  XClassHintType,
  XClassSettings,
} from './types';
import { BackendWakeGate } from './components/BackendWakeGate';
import { ExitConfirmModal } from './components/ConnectionBanner';
import { RulesModal } from './components/RulesModal';
import { SettingsDrawer } from './components/SettingsDrawer';
import { XClassSettingsModal } from './components/XClassSettingsModal';
import { CataloguePage } from './pages/CataloguePage';
import { GameTablePage } from './pages/GameTablePage';
import { LandingPage } from './pages/LandingPage';
import { LobbyPage } from './pages/LobbyPage';
import { PortraitStudioPage } from './pages/PortraitStudioPage';
import { VictoryOverlay } from './pages/VictoryOverlay';

type RouteView = 'home' | 'catalogue' | 'studio';

function makeActionId(): string {
  return `act_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export const App: React.FC = () => {
  const [cards, setCards] = useState<CardDefinition[]>([]);
  const [prefs, setPrefs] = useState<PlayerPreferences>(() => loadPreferences());
  const [session, setSession] = useState<ActiveSession | null>(() => loadSession());
  const [snapshot, setSnapshot] = useState<PublicGameSnapshot | null>(null);
  const [freshEffect, setFreshEffect] = useState<PublicGameSnapshot['lastEffect']>(null);
  const [connected, setConnected] = useState(false);
  const [connState, setConnState] = useState<ConnectionState>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'reconnecting'
  );
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [serverTimeOffset, setServerTimeOffset] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [connNotice, setConnNotice] = useState<string | null>(null);
  const [route, setRoute] = useState<RouteView>('home');
  const [showRules, setShowRules] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showXClassSettings, setShowXClassSettings] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [backendStatus, setBackendStatus] = useState<'checking' | 'ready' | 'down'>('checking');
  const [showWakeGate, setShowWakeGate] = useState(false);
  const [wakeElapsedSec, setWakeElapsedSec] = useState(0);
  const [wakeAttempt, setWakeAttempt] = useState(0);
  const [initialJoinCode, setInitialJoinCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const join = params.get('join');
    return join && /^\d{6}$/.test(join) ? join : null;
  });

  const prevTurnRef = useRef<string | null>(null);
  const prevEffectRef = useRef<string | null>(null);
  const prevPhaseRef = useRef<string | null>(null);
  const lastRevisionRef = useRef<{ roomCode: string; rev: number }>({ roomCode: '', rev: 0 });
  const awaitingHydrationRef = useRef<boolean>(Boolean(loadSession()));
  const attachSeqRef = useRef<number>(0);
  const attachedSocketIdRef = useRef<string | null>(null);
  const attachWatchdogRef = useRef<ReturnType<typeof createAttachWatchdog> | null>(null);
  if (!attachWatchdogRef.current) {
    attachWatchdogRef.current = createAttachWatchdog({ ackTimeoutMs: 6000, maxRetriesBeforeReconnect: 2 });
  }
  const highRttStreakRef = useRef(0);
  const lowRttStreakRef = useRef(0);
  const connStateRef = useRef<ConnectionState>(connState);
  connStateRef.current = connState;
  const sessionRef = useRef<ActiveSession | null>(session);
  sessionRef.current = session;
  const snapshotRef = useRef<PublicGameSnapshot | null>(snapshot);
  snapshotRef.current = snapshot;
  const latencyRef = useRef<number | null>(latencyMs);
  latencyRef.current = latencyMs;
  const connectedRef = useRef<boolean>(connected);
  connectedRef.current = connected;
  const attachRef = useRef<((opts?: { silent?: boolean; force?: boolean }) => void) | null>(null);
  const replacedRef = useRef<boolean>(false);
  const hiddenAtRef = useRef<number>(0);
  const staleHeartbeatStreakRef = useRef<number>(0);

  // Sync preferences (audio, haptics, reduced motion) — independently controllable
  useEffect(() => {
    cineAudio.configure(prefs.soundEnabled, prefs.volume);
    cineHaptics.configure(prefs.hapticsEnabled);
    document.documentElement.classList.toggle('reduced-motion', prefs.reducedMotion);
  }, [prefs]);

  const handleSavePrefs = useCallback((next: PlayerPreferences) => {
    setPrefs(next);
    savePreferences(next);
  }, []);

  const handleHandSizeChange = useCallback(
    (preset: PlayerPreferences['handPreset'], width: number | null) => {
      setPrefs((prev) => {
        const next: PlayerPreferences = { ...prev, handPreset: preset, handWidth: width };
        savePreferences(next);
        return next;
      });
    },
    []
  );

  // Load frozen 200-card Master Deck V2 from server
  useEffect(() => {
    fetch('/api/cards')
      .then((r) => r.json())
      .then((data) => {
        if (data.ok && Array.isArray(data.cards)) {
          setCards(data.cards as CardDefinition[]);
        }
      })
      .catch(() => {});
  }, []);

  // Backend readiness probe for Render cold starts (only shows cinematic overlay after 1.2s on Landing page)
  useEffect(() => {
    return startBackendReadinessProbe({
      hasSnapshot: () => Boolean(snapshotRef.current),
      onReady: () => {
        setBackendStatus('ready');
        setShowWakeGate(false);
      },
      onShow: () => {
        setShowWakeGate(true);
      },
      onElapsed: (elapsedSec) => {
        setWakeElapsedSec(elapsedSec);
      },
      onDown: () => {
        setBackendStatus('down');
        setShowWakeGate(true);
      },
    });
  }, [wakeAttempt]);

  // Clear transient action errors automatically
  useEffect(() => {
    if (!actionError) return;
    const t = window.setTimeout(() => setActionError(null), 4500);
    return () => window.clearTimeout(t);
  }, [actionError]);

  // Apply RTT sample with 2-ping hysteresis so harmless delayed events never cause
  // false 'reconnecting' or flickering presence indicators.
  const recordRttSample = useCallback((rtt: number) => {
    setLatencyMs(rtt);
    if (rtt > 1500) {
      highRttStreakRef.current += 1;
      lowRttStreakRef.current = 0;
      if (highRttStreakRef.current >= 2) {
        setConnState((prev) => (prev === 'offline' || prev === 'reconnecting' ? prev : 'unstable'));
      }
    } else if (rtt < 900) {
      lowRttStreakRef.current += 1;
      highRttStreakRef.current = 0;
      if (
        lowRttStreakRef.current >= 2 &&
        connectedRef.current &&
        isAttachedSocket(attachedSocketIdRef.current, getSocket().connected, getSocket().id) &&
        navigator.onLine !== false &&
        connStateRef.current !== 'offline'
      ) {
        setConnState('online');
      }
    }
  }, []);

  // Apply snapshot separating historical hydration from fresh live server events & rejecting stale revisions
  const applySnapshot = useCallback((snap: PublicGameSnapshot, opts?: { hydrated?: boolean }) => {
    const isHydrated = Boolean(opts?.hydrated);
    const incomingRev = typeof snap.stateRevision === 'number' ? snap.stateRevision : 0;
    if (
      incomingRev > 0 &&
      lastRevisionRef.current.roomCode === snap.roomCode &&
      incomingRev < lastRevisionRef.current.rev
    ) {
      // Drop out-of-order stale snapshot so UI never rolls back
      return;
    }
    if (incomingRev > 0) {
      lastRevisionRef.current = { roomCode: snap.roomCode, rev: incomingRev };
    }

    setServerTimeOffset(snap.serverTime - Date.now());
    setSnapshot(snap);

    if (snap.lastEffect) {
      const fx = snap.lastEffect;
      const alreadySeen = hasEffectBeenSeen(snap.roomCode, fx.eventId);
      if (isHydrated || alreadySeen) {
        // Record historical eventId silently — NEVER replay animation, audio, or haptic on hydrate/reconnect
        markEffectSeen(snap.roomCode, fx.eventId);
        prevEffectRef.current = fx.eventId;
      } else if (fx.eventId !== prevEffectRef.current) {
        markEffectSeen(snap.roomCode, fx.eventId);
        prevEffectRef.current = fx.eventId;
        setFreshEffect(fx);
        cineAudio.special(fx.power);
        cineHaptics.special(fx.power);
      }
    }

    if (!isHydrated) {
      if (
        snap.activePlayerId === snap.selfId &&
        prevTurnRef.current !== snap.activePlayerId &&
        snap.phase === 'awaiting_move'
      ) {
        cineAudio.turnNotify();
        cineHaptics.turnNotify();
      }

      if (snap.phase === 'finished' && prevPhaseRef.current !== 'finished') {
        if (snap.winnerId === snap.selfId) {
          cineAudio.victory();
          cineHaptics.victory();
        } else {
          cineAudio.defeat();
          cineHaptics.defeat();
        }
      } else if (snap.phase === 'awaiting_move' && prevPhaseRef.current === 'lobby') {
        cineAudio.matchStart();
        cineHaptics.cardDeal();
      } else if (snap.phase === 'challenge_window' && prevPhaseRef.current !== 'challenge_window') {
        cineAudio.validMovie();
        if (snap.pendingSubmission?.playerId === snap.selfId) cineHaptics.validMovie();
      } else if (snap.phase === 'manual_verification' && prevPhaseRef.current !== 'manual_verification') {
        cineAudio.challenge();
        cineHaptics.challengeInit();
      }
      const latest = snap.events[snap.events.length - 1];
      if (latest?.type === 'challenge_resolved' && prevPhaseRef.current === 'challenge_window') {
        const won = latest.actorId === snap.selfId;
        if (won) {
          cineAudio.challengeWon();
          cineHaptics.challengeResult(true);
        } else if (latest.targetId === snap.selfId || latest.penaltyCount === 1) {
          cineAudio.challengeLost();
          cineHaptics.challengeResult(false);
        }
      }
    }
    prevTurnRef.current = snap.activePlayerId;
    prevPhaseRef.current = snap.phase;
  }, []);

  // Stateless REST state pull (recovers immediately across Vercel instances, refreshes & network switches)
  const pullLatestState = useCallback(
    async (opts?: { forceFull?: boolean; hydrate?: boolean }): Promise<string | null> => {
      const current = sessionRef.current ?? loadSession();
      if (!current) return 'No active session.';
      const since =
        !opts?.forceFull && lastRevisionRef.current.roomCode === current.roomCode
          ? lastRevisionRef.current.rev
          : undefined;
      try {
        const url = `/api/rooms/${encodeURIComponent(current.roomCode)}/state${
          typeof since === 'number' ? `?since=${since}` : ''
        }`;
        const t0 = Date.now();
        const res = await fetch(url, {
          headers: { 'x-session-token': current.sessionToken },
          cache: 'no-store',
        });
        const rtt = Date.now() - t0;
        if (res.status === 401) {
          if (snapshotRef.current) {
            // Active match is never navigated away or wiped because of an auth/session blip.
            setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
            setConnNotice('Session check needs a retry. Your game is kept on screen.');
            return 'Session check needs a retry.';
          }
          saveSession(null);
          setSession(null);
          setSnapshot(null);
          return 'Session is no longer valid.';
        }
        if (res.status === 404) {
          if (snapshotRef.current) {
            setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
            setConnNotice('Room is temporarily unreachable. Your game is kept on screen. Retrying…');
          }
          return 'Room is temporarily unreachable. Try Resume Game in a moment.';
        }
        if (!res.ok) {
          setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
          if (snapshotRef.current) setConnNotice('Showing last synced state. Reconnecting…');
          return 'Temporary connection error.';
        }
        const data = await res.json();
        recordRttSample(rtt);
        if (data.ok && !data.unchanged && data.snapshot) {
          applySnapshot(data.snapshot as PublicGameSnapshot, {
            hydrated: opts?.hydrate ?? awaitingHydrationRef.current,
          });
          awaitingHydrationRef.current = false;
        }
        return null;
      } catch {
        setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
        if (snapshotRef.current) setConnNotice('Showing last synced state. Reconnecting…');
        return 'Network unavailable.';
      }
    },
    [applySnapshot, recordRttSample]
  );

  // Socket.IO connection, session recovery & online/offline/visibility listeners
  useEffect(() => {
    const socket = getSocket();

    const attachIfPresent = (opts?: { silent?: boolean; force?: boolean; isRetry?: boolean }) => {
      const current = sessionRef.current ?? loadSession();
      if (!current) {
        attachWatchdogRef.current?.reset();
        awaitingHydrationRef.current = false;
        return;
      }
      if (replacedRef.current && !opts?.force) {
        attachWatchdogRef.current?.reset();
        return;
      }
      if (!opts?.isRetry) {
        attachWatchdogRef.current?.reset();
      }
      awaitingHydrationRef.current = true;
      attachedSocketIdRef.current = null;
      if (!socket.connected || !socket.id) {
        // Socket is still connecting; onConnect will trigger session:attach once socket.id exists.
        setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
        return;
      }
      const socketId = socket.id;
      const seq = ++attachSeqRef.current;
      attachWatchdogRef.current?.arm(
        () =>
          isCurrentAttachAttempt(seq, attachSeqRef.current, socketId, socket.connected, socket.id) &&
          !replacedRef.current &&
          Boolean(sessionRef.current ?? loadSession()),
        () => {
          setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
          if (snapshotRef.current) {
            setConnNotice('Connection confirmation timed out. Retrying…');
          }
          attachIfPresent({ silent: true, isRetry: true });
        },
        () => {
          setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
          if (snapshotRef.current) {
            setConnNotice('Refreshing connection — your game is kept on screen.');
          }
          forceReconnectSocket(true);
        }
      );
      socket.emit(
        'session:attach',
        { roomCode: current.roomCode, sessionToken: current.sessionToken },
        (res: { ok: boolean; snapshot?: PublicGameSnapshot; code?: string }) => {
          if (!isCurrentAttachAttempt(seq, attachSeqRef.current, socketId, socket.connected, socket.id)) return;
          attachWatchdogRef.current?.reset();
          if (res.ok && res.snapshot) {
            attachedSocketIdRef.current = socketId;
            replacedRef.current = false;
            setConnNotice(null);
            setConnected(true);
            applySnapshot(res.snapshot, { hydrated: true });
            setConnState('online');
          } else if (res.code === 'UNAUTHORIZED') {
            if (snapshotRef.current) {
              // Keep the active match screen. Never navigate away on an auth blip.
              setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
              setConnNotice('Session check failed during an active match. Your game is kept on screen. Tap Retry connection.');
            } else {
              saveSession(null);
              setSession(null);
              setSnapshot(null);
              setFreshEffect(null);
              setConnNotice(null);
            }
          } else if (res.code === 'ROOM_NOT_FOUND') {
            if (snapshotRef.current) {
              setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
              setConnNotice('Room is temporarily unreachable. Your game is kept on screen. Retrying…');
            }
            // REST fallback protects against transient gateway / multi-instance routing misses.
            void pullLatestState({ forceFull: true, hydrate: true });
          } else if (res.code === 'SESSION_REPLACED') {
            replacedRef.current = true;
            setConnected(false);
            setConnState('reconnecting');
            setConnNotice('This seat is now active in another window. Tap Retry connection to take it back here. Your game is still on screen.');
          } else if (!opts?.silent) {
            setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
            if (snapshotRef.current) setConnNotice('Showing last synced state. Reconnecting…');
          }
          if (attachSeqRef.current === seq) {
            awaitingHydrationRef.current = false;
          }
        }
      );
    };
    attachRef.current = attachIfPresent;

    const onConnect = () => {
      attachWatchdogRef.current?.reset();
      attachSeqRef.current += 1;
      attachedSocketIdRef.current = null;
      setConnected(true);
      const hasSession = Boolean(sessionRef.current ?? loadSession());
      if (navigator.onLine === false) setConnState('offline');
      else if (hasSession) setConnState('reconnecting');
      else setConnState('online');
      // A replaced seat stays manual: do not steal it back automatically from another window.
      if (replacedRef.current) {
        setConnected(false);
        setConnState('reconnecting');
        return;
      }
      attachIfPresent();
    };
    const onDisconnect = () => {
      attachWatchdogRef.current?.reset();
      attachedSocketIdRef.current = null;
      attachSeqRef.current += 1;
      setConnected(false);
      setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
      if (sessionRef.current ?? loadSession()) awaitingHydrationRef.current = true;
      if (snapshotRef.current) {
        setConnNotice('Showing last synced state. Reconnecting — your game is kept on screen.');
      }
    };
    const onConnectError = () => {
      setConnected(false);
      setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
      if (snapshotRef.current) {
        setConnNotice('Showing last synced state. Reconnecting — your game is kept on screen.');
      }
    };
    const onSnapshot = (snap: PublicGameSnapshot) => {
      applySnapshot(snap, { hydrated: awaitingHydrationRef.current });
      if (
        connectedRef.current &&
        isAttachedSocket(attachedSocketIdRef.current, socket.connected, socket.id) &&
        !replacedRef.current &&
        navigator.onLine !== false &&
        connStateRef.current !== 'online' &&
        connStateRef.current !== 'unstable'
      ) {
        setConnState('online');
      }
    };
    const onReplaced = () => {
      attachWatchdogRef.current?.reset();
      attachedSocketIdRef.current = null;
      attachSeqRef.current += 1;
      // Keep session, snapshot and current screen. The player can take the seat back manually.
      replacedRef.current = true;
      setConnected(false);
      setConnState('reconnecting');
      setConnNotice('This seat is now active in another window. Tap Retry connection to take it back here. Your game is still on screen.');
    };
    const onOnline = () => {
      if (replacedRef.current) return;
      setConnState('reconnecting');
      forceReconnectSocket(true);
      if (sessionRef.current) void pullLatestState({ forceFull: false, hydrate: true });
    };
    const onOffline = () => {
      setConnected(false);
      setConnState('offline');
      if (snapshotRef.current) {
        setConnNotice('Showing last synced state. Temporarily offline — your game is kept on screen.');
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      const awayMs = hiddenAtRef.current ? Date.now() - hiddenAtRef.current : 0;
      hiddenAtRef.current = 0;
      if (!(sessionRef.current ?? loadSession())) return;
      if (replacedRef.current) return;
      if (!socket.connected || awayMs > 6000) {
        // App switch / screen lock / network handoff: force a fresh socket and reattach.
        setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
        forceReconnectSocket(true);
      } else {
        void pullLatestState({ forceFull: false, hydrate: true });
      }
    };
    const onPageShow = (ev: PageTransitionEvent) => {
      if (!ev.persisted) return;
      if (!(sessionRef.current ?? loadSession()) || replacedRef.current) return;
      setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
      forceReconnectSocket(true);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('game:snapshot', onSnapshot);
    socket.on('session:replaced', onReplaced);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);

    if (socket.connected) {
      setConnected(true);
      setConnState('reconnecting');
      if (!replacedRef.current) attachIfPresent();
    } else if (sessionRef.current && !snapshotRef.current) {
      // Immediately attempt REST hydration on cold reload so players aren't stuck on LandingPage
      void pullLatestState({ forceFull: true, hydrate: true });
    }

    return () => {
      attachWatchdogRef.current?.reset();
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('game:snapshot', onSnapshot);
      socket.off('session:replaced', onReplaced);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [applySnapshot, pullLatestState]);

  // Active heartbeat (every 8s) measuring real RTT + refreshing presence cleanly
  useEffect(() => {
    if (!session || !snapshot) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (navigator.onLine === false) {
        setConnState('offline');
        return;
      }
      if (replacedRef.current) return;
      const curSession = sessionRef.current ?? loadSession();
      const curSnap = snapshotRef.current;
      if (!curSession || !curSnap) return;
      const socket = getSocket();
      const t0 = Date.now();
      if (socket.connected) {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          staleHeartbeatStreakRef.current += 1;
          if (staleHeartbeatStreakRef.current >= 2) {
            setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
            setConnNotice('Showing last synced state. Connection is slow — refreshing connection…');
            forceReconnectSocket(true);
          } else {
            setConnState((prev) => (prev === 'offline' ? 'offline' : 'unstable'));
          }
        }, 6000);
        socket.emit(
          'player:heartbeat',
          { rttMs: latencyRef.current ?? undefined },
          (res?: { ok?: boolean; revision?: number; code?: string }) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            if (res?.ok) {
              staleHeartbeatStreakRef.current = 0;
              recordRttSample(Date.now() - t0);
              if (
                typeof res.revision === 'number' &&
                lastRevisionRef.current.roomCode === curSession.roomCode &&
                res.revision > lastRevisionRef.current.rev
              ) {
                void pullLatestState({ forceFull: false, hydrate: false });
              }
            } else if (res?.code === 'SESSION_REPLACED') {
              attachWatchdogRef.current?.reset();
              attachedSocketIdRef.current = null;
              attachSeqRef.current += 1;
              replacedRef.current = true;
              setConnected(false);
              setConnState('reconnecting');
              setConnNotice('This seat is now active in another window. Tap Retry connection to take it back here. Your game is still on screen.');
            } else if (res?.code === 'NOT_CONNECTED') {
              if (!replacedRef.current) {
                setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
                attachRef.current?.();
              }
            } else {
              staleHeartbeatStreakRef.current += 1;
              setConnState((prev) => (prev === 'offline' ? 'offline' : 'unstable'));
            }
          }
        );
      } else if (curSnap.persistence?.realtime !== 'long-lived') {
        // Serverless fallback path only; long-lived backend relies on the socket itself.
        void fetch(`/api/rooms/${encodeURIComponent(curSession.roomCode)}/heartbeat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-session-token': curSession.sessionToken,
          },
          body: JSON.stringify({ rttMs: latencyRef.current ?? undefined }),
        })
          .then((res) => {
            if (res.ok) recordRttSample(Date.now() - t0);
          })
          .catch(() => setConnState(navigator.onLine === false ? 'offline' : 'reconnecting'));
      }
    }, 8000);
    return () => window.clearInterval(id);
  }, [session, snapshot?.roomCode, recordRttSample, pullLatestState]);

  // Lightweight revision-checked sync: full rate only for shared serverless backend;
  // for a long-lived single-node backend, rely on WebSocket and poll only when degraded.
  useEffect(() => {
    if (!session || !snapshot) return;
    const isPersistent = Boolean(snapshot.persistence?.persistent);
    const longLived = snapshot.persistence?.realtime === 'long-lived';
    const shouldPoll = (isPersistent && !longLived) || !connected || connState !== 'online';
    if (!shouldPoll) return;

    const intervalMs =
      document.visibilityState !== 'visible'
        ? 6000
        : snapshot.phase === 'lobby' || snapshot.phase === 'finished'
          ? 2800
          : 1800;

    const id = window.setInterval(() => {
      if (navigator.onLine === false) return;
      void pullLatestState({ forceFull: false, hydrate: !connected });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [session, snapshot, connected, connState, pullLatestState]);

  // Recover a saved session automatically after refresh, browser reopen, or offline start.
  useEffect(() => {
    if (!session || snapshot) return;
    const tryResume = () => {
      if (navigator.onLine === false) return;
      void pullLatestState({ forceFull: true, hydrate: true });
    };
    const id = window.setInterval(tryResume, 4000);
    window.addEventListener('online', tryResume);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('online', tryResume);
    };
  }, [session, snapshot, pullLatestState]);

  const handleRetryConnection = useCallback(() => {
    replacedRef.current = false;
    staleHeartbeatStreakRef.current = 0;
    setConnected(false);
    setConnState('reconnecting');
    // Force a fresh socket; onConnect will attach with the saved session token.
    forceReconnectSocket(true);
    void pullLatestState({ forceFull: true, hydrate: true });
  }, [pullLatestState]);

  const attachSession = (next: ActiveSession, initialSnap?: PublicGameSnapshot) => {
    saveSession(next);
    setSession(next);
    sessionRef.current = next;
    setFreshEffect(null);
    setConnNotice(null);
    replacedRef.current = false;
    lastRevisionRef.current = { roomCode: '', rev: 0 };
    if (initialSnap) applySnapshot(initialSnap, { hydrated: true });
    setInitialJoinCode(null);
    if (window.location.search.includes('join=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    const socket = getSocket();
    attachWatchdogRef.current?.reset();
    attachedSocketIdRef.current = null;
    setConnState('reconnecting');
    awaitingHydrationRef.current = true;
    if (!socket.connected || !socket.id) {
      // Wait for onConnect to attach with a live socket.id instead of emitting a doomed attach.
      return;
    }
    const socketId = socket.id;
    const seq = ++attachSeqRef.current;
    attachWatchdogRef.current?.arm(
      () =>
        isCurrentAttachAttempt(seq, attachSeqRef.current, socketId, socket.connected, socket.id) &&
        !replacedRef.current &&
        Boolean(sessionRef.current ?? loadSession()),
      () => {
        setConnState('reconnecting');
        setConnNotice('Connection confirmation timed out. Retrying…');
        attachRef.current?.({ silent: true, force: true });
      },
      () => {
        setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
        setConnNotice('Refreshing connection — your game is kept on screen.');
        forceReconnectSocket(true);
      }
    );
    socket.emit(
      'session:attach',
      { roomCode: next.roomCode, sessionToken: next.sessionToken },
      (res: { ok: boolean; snapshot?: PublicGameSnapshot; code?: string; error?: string }) => {
        if (!isCurrentAttachAttempt(seq, attachSeqRef.current, socketId, socket.connected, socket.id)) return;
        attachWatchdogRef.current?.reset();
        if (res.ok && res.snapshot) {
          attachedSocketIdRef.current = socketId;
          applySnapshot(res.snapshot, { hydrated: true });
          setConnected(true);
          setConnState('online');
          setConnNotice(null);
        } else if (snapshotRef.current) {
          // Keep the current match visible; retry will reattach.
          setConnState('reconnecting');
          setConnNotice('Reconnecting to your match. Your game is kept on screen. Tap Retry connection.');
        }
        if (attachSeqRef.current === seq) {
          awaitingHydrationRef.current = false;
        }
      }
    );
  };

  const handleCreateRoom = async (
    name: string,
    avatar: string,
    settings: Partial<RoomSettings>
  ): Promise<string | null> => {
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerName: name, avatar, settings }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return data.error ?? 'Could not create room.';
      attachSession(
        {
          roomCode: data.roomCode,
          playerId: data.playerId,
          sessionToken: data.sessionToken,
          recoveryCode: data.recoveryCode,
          playerName: name,
        },
        data.snapshot
      );
      cineAudio.turnNotify();
      return null;
    } catch {
      return 'Connection failed. Please verify the server is running and retry.';
    }
  };

  const handleJoinRoom = async (
    code: string,
    name: string,
    avatar: string,
    recoveryCode?: string
  ): Promise<{ error: string | null; code?: string }> => {
    try {
      const saved = sessionRef.current ?? loadSession();
      const matchingToken = saved && saved.roomCode === code ? saved.sessionToken : undefined;

      // Cross-device recovery code path OR matching saved token -> hit authenticated /rejoin first!
      if (recoveryCode || matchingToken) {
        const rRes = await fetch(`/api/rooms/${encodeURIComponent(code)}/rejoin`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(matchingToken ? { 'x-session-token': matchingToken } : {}),
          },
          body: JSON.stringify({
            playerName: name,
            ...(recoveryCode ? { recoveryCode } : {}),
          }),
        });
        const rData = await rRes.json();
        if (rRes.ok && rData.ok) {
          attachSession(
            {
              roomCode: rData.roomCode,
              playerId: rData.playerId,
              sessionToken: rData.sessionToken,
              recoveryCode: recoveryCode ?? saved?.recoveryCode,
              playerName: name,
            },
            rData.snapshot
          );
          cineAudio.roomJoin();
          cineHaptics.roomJoin();
          return { error: null };
        }
        if (recoveryCode) {
          return { error: rData.error ?? 'Could not rejoin match.', code: rData.code };
        }
      }

      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerName: name, avatar }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        return { error: data.error ?? 'Could not join room.', code: data.code };
      }
      attachSession(
        {
          roomCode: data.roomCode,
          playerId: data.playerId,
          sessionToken: data.sessionToken,
          recoveryCode: data.recoveryCode,
          playerName: name,
        },
        data.snapshot
      );
      cineAudio.roomJoin();
      cineHaptics.roomJoin();
      return { error: null };
    } catch {
      return { error: 'Connection failed. Please retry.' };
    }
  };

  const handleResumeSession = async (): Promise<string | null> => {
    const saved = sessionRef.current ?? loadSession();
    if (!saved) return 'No saved game found.';
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(saved.roomCode)}/rejoin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-session-token': saved.sessionToken,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (res.status === 401) {
          saveSession(null);
          setSession(null);
        }
        return data.error ?? 'Could not resume game. Please retry.';
      }
      attachSession(saved, data.snapshot);
      return null;
    } catch {
      return 'Network unavailable. Please try again when back online.';
    }
  };

  const handleDismissRecoverableSession = () => {
    if (session?.roomCode) clearSeenEffects(session.roomCode);
    saveSession(null);
    setSession(null);
    setSnapshot(null);
  };

  // Dual-path idempotent action runner (Socket.IO first, 3.5s ack timeout -> REST fallback with identical actionId!)
  const sendAction = useCallback(
    async <T extends { ok: boolean; error?: string }>(
      event: string,
      payload?: unknown,
      opts?: { trackBusy?: boolean }
    ): Promise<T> => {
      const curSession = sessionRef.current ?? loadSession();
      if (!curSession) {
        return { ok: false, error: 'Not connected to a room.' } as T;
      }
      if (navigator.onLine === false || connStateRef.current === 'offline') {
        const msg = 'You are temporarily offline — action not sent. Your game is kept on screen.';
        setActionError(msg);
        return { ok: false, error: msg } as T;
      }
      if (replacedRef.current) {
        const msg = 'This seat is active in another window. Tap Retry connection before playing here.';
        setActionError(msg);
        return { ok: false, error: msg } as T;
      }
      if (connStateRef.current === 'reconnecting' || !isAttachedSocket(attachedSocketIdRef.current, getSocket().connected, getSocket().id)) {
        // Prevent unsafe duplicate submissions while the connection/state is restoring.
        const msg = 'Connection is restoring — action paused. Please wait…';
        setActionError(msg);
        setConnState('reconnecting');
        return { ok: false, error: msg } as T;
      }

      const actionId = makeActionId();
      if (opts?.trackBusy) setActionBusy(true);

      const tryRestFallback = async (): Promise<T> => {
        try {
          const res = await fetch(`/api/rooms/${encodeURIComponent(curSession.roomCode)}/action`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-session-token': curSession.sessionToken,
            },
            body: JSON.stringify({ action: event, payload, actionId }),
          });
          const data = await res.json();
          if (data.snapshot) {
            applySnapshot(data.snapshot as PublicGameSnapshot, { hydrated: false });
          }
          if (!data.ok && data.error) setActionError(data.error);
          return data as T;
        } catch {
          const msg = 'Connection interrupted — action could not be confirmed. Retrying will stay safe.';
          setActionError(msg);
          setConnState('reconnecting');
          return { ok: false, error: msg } as T;
        }
      };

      const socket = getSocket();
      let result: T;
      if (socket.connected) {
        const enrichedPayload =
          payload && typeof payload === 'object'
            ? { ...(payload as Record<string, unknown>), _actionId: actionId }
            : { _actionId: actionId };
        result = await new Promise<T>((resolve) => {
          let settled = false;
          const timer = window.setTimeout(() => {
            if (settled) return;
            settled = true;
            void tryRestFallback().then(resolve);
          }, 3500);
          socket.emit(event, enrichedPayload, (res?: T) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            const finalRes = res ?? ({ ok: false, error: 'Empty server response.' } as T);
            if (!finalRes.ok && finalRes.error) setActionError(finalRes.error);
            resolve(finalRes);
          });
        });
      } else {
        result = await tryRestFallback();
      }

      if (opts?.trackBusy) setActionBusy(false);
      return result;
    },
    [applySnapshot]
  );

  const emitAction = useCallback(
    (event: string, payload?: unknown, onErr?: (err: string) => void) => {
      void sendAction(event, payload).then((res) => {
        if (!res.ok && res.error) onErr?.(res.error);
      });
    },
    [sendAction]
  );

  // Temporary exit: keeps seat, hand, XClass state & session token so Resume Game restores everything!
  const handleTempExit = () => {
    setShowExitConfirm(false);
    attachWatchdogRef.current?.reset();
    attachedSocketIdRef.current = null;
    attachSeqRef.current += 1;
    const cur = sessionRef.current;
    if (cur) {
      void fetch(`/api/rooms/${encodeURIComponent(cur.roomCode)}/temp-exit`, {
        method: 'POST',
        headers: { 'x-session-token': cur.sessionToken },
      }).catch(() => {});
    }
    const socket = getSocket();
    if (socket.connected) socket.emit('room:tempExit');
    setSnapshot(null);
    setFreshEffect(null);
    setConnNotice(null);
    setActionError(null);
    awaitingHydrationRef.current = true;
    setRoute('home');
  };

  // Permanent departure: returns cards to deck, frees seat, clears session token
  const handlePermanentLeave = () => {
    setShowExitConfirm(false);
    attachWatchdogRef.current?.reset();
    attachedSocketIdRef.current = null;
    attachSeqRef.current += 1;
    const cur = sessionRef.current;
    if (cur?.roomCode) clearSeenEffects(cur.roomCode);
    if (cur) {
      void fetch(`/api/rooms/${encodeURIComponent(cur.roomCode)}/leave`, {
        method: 'POST',
        headers: { 'x-session-token': cur.sessionToken },
      }).catch(() => {});
    }
    const socket = getSocket();
    if (socket.connected) socket.emit('room:leave');
    saveSession(null);
    setSession(null);
    setSnapshot(null);
    setFreshEffect(null);
    setConnNotice(null);
    replacedRef.current = false;
    prevEffectRef.current = null;
    lastRevisionRef.current = { roomCode: '', rev: 0 };
    awaitingHydrationRef.current = false;
    setRoute('home');
  };

  const handlePlayCard = (cardId: string) => {
    cineAudio.cardPlay();
    void sendAction('game:playCard', { cardId }, { trackBusy: true });
  };

  const handleDrawPass = () => {
    cineAudio.cardDraw();
    cineHaptics.cardDraw();
    void sendAction('game:drawPass', undefined, { trackBusy: true });
  };

  const handleSubmitMovie = async (title: string, year?: number | null) => {
    await sendAction('game:submitMovie', { title, year }, { trackBusy: true });
  };

  const handleRequestHint = (payload: {
    requestId: string;
    hintType: XClassHintType;
    cardId?: string;
    centerCardId?: string;
  }) =>
    sendAction<{ ok: boolean; hint?: PrivateHintResult; charged?: boolean; error?: string }>(
      'xclass:requestHint',
      payload
    );

  // Render active multiplayer room view if hydrated
  if (session && snapshot) {
    const isHost = Boolean(snapshot.players.find((p) => p.id === snapshot.selfId)?.isHost);
    return (
      <>
        {connNotice && (
          <div className="conn-notice" role="status" aria-live="polite">
            <span>{connNotice}</span>
            {(connState === 'reconnecting' || connState === 'offline' || replacedRef.current) && (
              <button type="button" className="btn btn-secondary" onClick={handleRetryConnection}>
                Retry connection
              </button>
            )}
          </div>
        )}
        {snapshot.phase === 'lobby' ? (
          <LobbyPage
            snapshot={snapshot}
            connected={connected}
            connState={connState}
            latencyMs={latencyMs}
            recoveryCode={session.recoveryCode}
            onRetryConnection={handleRetryConnection}
            actionError={actionError}
            onToggleReady={() => emitAction('lobby:toggleReady', {})}
            onStartGame={() => emitAction('lobby:startGame')}
            onUpdateSettings={(s) => emitAction('lobby:updateSettings', s)}
            onResetSettings={() => emitAction('lobby:resetSettings')}
            onShuffleDeck={() => {
              cineAudio.deckShuffle();
              cineHaptics.deckShuffle();
              emitAction('lobby:shuffleDeck');
            }}
            onShuffleRedeal={() => {
              cineAudio.deckShuffle();
              cineHaptics.deckShuffle();
              emitAction('lobby:shuffleRedeal');
            }}
            onOpenXClassSettings={() => setShowXClassSettings(true)}
            onOpenSettings={() => setShowSettings(true)}
            onLeave={() => setShowExitConfirm(true)}
          />
        ) : snapshot.phase === 'finished' ? (
          <VictoryOverlay
            snapshot={snapshot}
            serverTimeOffset={serverTimeOffset}
            onRematch={() => emitAction('game:rematch')}
            onLeave={() => setShowExitConfirm(true)}
            onSubmitManualParty={(prompt, kind) => emitAction('xclass:submitManualPrompt', { prompt, kind })}
            onRespondManualParty={(accept) => emitAction('xclass:respondManualOffer', { accept })}
            onRegenerateParty={() => emitAction('xclass:regenerateOffer')}
            onExpandPartyFilters={() => emitAction('xclass:expandFilters')}
            onMarkPartyDone={() => emitAction('xclass:markDone')}
            onPartyVote={(vote) => emitAction('xclass:vote', { vote })}
            onSkipParty={() => emitAction('xclass:skipOffer')}
          />
        ) : (
          <GameTablePage
            snapshot={snapshot}
            freshEffect={freshEffect}
            onFreshEffectConsumed={() => setFreshEffect(null)}
            serverTimeOffset={serverTimeOffset}
            connected={connected}
            connState={connState}
            latencyMs={latencyMs}
            actionBusy={actionBusy}
            onRetryConnection={handleRetryConnection}
            actionError={actionError}
            onPlayCard={handlePlayCard}
            onCancelSelection={() => emitAction('game:cancelSelection')}
            onDrawPass={handleDrawPass}
            onSubmitMovie={handleSubmitMovie}
            onProceedUnconfirmed={() => emitAction('game:proceedUnconfirmed')}
            onChallenge={() => {
              cineAudio.challenge();
              cineHaptics.challengeInit();
              emitAction('game:challenge');
            }}
            onManualVote={(vote) => emitAction('game:manualVote', { vote })}
            onChooseDirectorsCut={(cardId) => emitAction('game:chooseDirectorsCut', { cardId })}
            onCompleteReboot={(cardIds) => emitAction('game:completeReboot', { cardIds })}
            onOpenRules={() => setShowRules(true)}
            onOpenSettings={() => setShowSettings(true)}
            onOpenXClassSettings={() => setShowXClassSettings(true)}
            onRequestHint={handleRequestHint}
            onSubmitManualParty={(prompt, kind) => emitAction('xclass:submitManualPrompt', { prompt, kind })}
            onRespondManualParty={(accept) => emitAction('xclass:respondManualOffer', { accept })}
            onRegenerateParty={() => emitAction('xclass:regenerateOffer')}
            onExpandPartyFilters={() => emitAction('xclass:expandFilters')}
            onMarkPartyDone={() => emitAction('xclass:markDone')}
            onPartyVote={(vote) => emitAction('xclass:vote', { vote })}
            onSkipParty={() => emitAction('xclass:skipOffer')}
            onDeclineParty={() => emitAction('xclass:declineOffer')}
            onPostponeParty={() => emitAction('xclass:postponeOffer')}
            onShuffleDrawPile={() => emitAction('game:shuffleDrawPile')}
            handPreset={prefs.handPreset}
            handWidth={prefs.handWidth}
            onHandSizeChange={handleHandSizeChange}
            onLeave={() => setShowExitConfirm(true)}
            onTimerWarning={() => {
              cineAudio.timerWarning();
              cineHaptics.timerWarning();
            }}
          />
        )}

        <AnimatePresence>
          {showExitConfirm && (
            <ExitConfirmModal
              roomCode={snapshot.roomCode}
              recoveryCode={session.recoveryCode}
              inMatch={snapshot.phase !== 'lobby' && snapshot.phase !== 'finished'}
              onTempExit={handleTempExit}
              onPermanentLeave={handlePermanentLeave}
              onClose={() => setShowExitConfirm(false)}
            />
          )}
          {showRules && <RulesModal onClose={() => setShowRules(false)} />}
          {showXClassSettings && snapshot.settings.gameLevel === 'xclass' && (
            <XClassSettingsModal
              settings={snapshot.settings.xclass}
              revision={snapshot.xclass?.settingsRevision ?? 1}
              inMatch={snapshot.phase !== 'lobby'}
              isHost={isHost}
              selfId={snapshot.selfId}
              customPrompts={snapshot.xclass?.customPrompts ?? []}
              onSave={(patch: Partial<XClassSettings>) => emitAction('xclass:updateSettings', patch)}
              onAddCustomPrompt={(payload) => emitAction('xclass:addCustomPrompt', payload)}
              onRemoveCustomPrompt={(promptId) => emitAction('xclass:removeCustomPrompt', { promptId })}
              onClose={() => setShowXClassSettings(false)}
            />
          )}
          {showSettings && (
            <SettingsDrawer
              prefs={prefs}
              onChange={handleSavePrefs}
              onUpdateProfile={(name, avatar) => emitAction('player:updateProfile', { name, avatar })}
              onClose={() => setShowSettings(false)}
            />
          )}
        </AnimatePresence>
      </>
    );
  }

  // Secondary non-match routes
  if (route === 'catalogue') {
    return <CataloguePage cards={cards} onBack={() => setRoute('home')} />;
  }

  if (route === 'studio') {
    return (
      <PortraitStudioPage
        cards={cards}
        onCardUpdated={(updated) =>
          setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
        }
        onBack={() => setRoute('home')}
      />
    );
  }

  // Minimalist CineWars Landing Page (with prominent Resume Game banner when recoverable session exists)
  return (
    <>
      {showWakeGate && !snapshot && (
        <BackendWakeGate
          elapsedSec={wakeElapsedSec}
          failed={backendStatus === 'down'}
          onRetry={() => {
            setBackendStatus('checking');
            setWakeElapsedSec(0);
            setWakeAttempt((n) => n + 1);
          }}
        />
      )}
      <LandingPage
        cards={cards}
        prefs={prefs}
        initialJoinCode={initialJoinCode}
        recoverableSession={session}
        onResumeSession={handleResumeSession}
        onDismissSession={handleDismissRecoverableSession}
        onSavePrefs={handleSavePrefs}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        onOpenRules={() => setShowRules(true)}
        onOpenCatalogue={() => setRoute('catalogue')}
        onOpenStudio={() => setRoute('studio')}
      />
      <AnimatePresence>
        {showRules && <RulesModal onClose={() => setShowRules(false)} />}
      </AnimatePresence>
    </>
  );
};
