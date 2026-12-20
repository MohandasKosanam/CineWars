import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { cineAudio } from './lib/audio';
import { clearSeenEffects, hasEffectBeenSeen, markEffectSeen } from './lib/effectDedup';
import { cineHaptics } from './lib/haptics';
import { loadPreferences, loadSession, savePreferences, saveSession } from './lib/preferences';
import { forceReconnectSocket, getSocket } from './lib/socket';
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
  const [route, setRoute] = useState<RouteView>('home');
  const [showRules, setShowRules] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showXClassSettings, setShowXClassSettings] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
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
  const highRttStreakRef = useRef(0);
  const lowRttStreakRef = useRef(0);
  const connStateRef = useRef<ConnectionState>(connState);
  connStateRef.current = connState;
  const sessionRef = useRef<ActiveSession | null>(session);
  sessionRef.current = session;
  const snapshotRef = useRef<PublicGameSnapshot | null>(snapshot);
  snapshotRef.current = snapshot;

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

  // Clear transient action errors automatically
  useEffect(() => {
    if (!actionError) return;
    const t = window.setTimeout(() => setActionError(null), 4500);
    return () => window.clearTimeout(t);
  }, [actionError]);

  // Apply RTT sample with 2-ping hysteresis so presence indicators never flicker
  const recordRttSample = useCallback((rtt: number) => {
    setLatencyMs(rtt);
    if (rtt > 750) {
      highRttStreakRef.current += 1;
      lowRttStreakRef.current = 0;
      if (highRttStreakRef.current >= 2) {
        setConnState('unstable');
      }
    } else if (rtt < 500) {
      lowRttStreakRef.current += 1;
      highRttStreakRef.current = 0;
      if (lowRttStreakRef.current >= 2 || connStateRef.current === 'reconnecting') {
        setConnState('online');
      }
    } else if (connStateRef.current === 'reconnecting') {
      setConnState('online');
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
          saveSession(null);
          setSession(null);
          setSnapshot(null);
          return 'Session is no longer valid.';
        }
        if (res.status === 404) {
          // Do NOT wipe session silently on transient multi-instance 404! Keep recoverable on LandingPage.
          return 'Room is temporarily unreachable. Try Resume Game in a moment.';
        }
        if (!res.ok) {
          setConnState((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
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
        return 'Network unavailable.';
      }
    },
    [applySnapshot, recordRttSample]
  );

  // Socket.IO connection, session recovery & online/offline/visibility listeners
  useEffect(() => {
    const socket = getSocket();

    const attachIfPresent = () => {
      const current = sessionRef.current ?? loadSession();
      if (!current) {
        awaitingHydrationRef.current = false;
        return;
      }
      awaitingHydrationRef.current = true;
      const seq = ++attachSeqRef.current;
      socket.emit(
        'session:attach',
        { roomCode: current.roomCode, sessionToken: current.sessionToken },
        (res: { ok: boolean; snapshot?: PublicGameSnapshot; code?: string }) => {
          if (res.ok && res.snapshot) {
            applySnapshot(res.snapshot, { hydrated: true });
            setConnState('online');
          } else if (res.code === 'UNAUTHORIZED') {
            saveSession(null);
            setSession(null);
            setSnapshot(null);
            setFreshEffect(null);
          } else if (res.code === 'ROOM_NOT_FOUND') {
            // Try REST fallback before treating room as gone (protects against multi-instance split-brain!)
            void pullLatestState({ forceFull: true, hydrate: true });
          }
          if (attachSeqRef.current === seq) {
            awaitingHydrationRef.current = false;
          }
        }
      );
    };

    const onConnect = () => {
      setConnected(true);
      if (navigator.onLine !== false) setConnState('online');
      attachIfPresent();
    };
    const onDisconnect = () => {
      setConnected(false);
      setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
      if (sessionRef.current ?? loadSession()) awaitingHydrationRef.current = true;
    };
    const onConnectError = () => {
      setConnected(false);
      setConnState(navigator.onLine === false ? 'offline' : 'reconnecting');
    };
    const onSnapshot = (snap: PublicGameSnapshot) =>
      applySnapshot(snap, { hydrated: awaitingHydrationRef.current });
    const onReplaced = () => {
      saveSession(null);
      setSession(null);
      setSnapshot(null);
      setFreshEffect(null);
      setActionError('Your seat was opened on another device or window.');
    };

    const onOnline = () => {
      setConnState('reconnecting');
      forceReconnectSocket();
      if (sessionRef.current) void pullLatestState({ forceFull: false, hydrate: true });
    };
    const onOffline = () => {
      setConnected(false);
      setConnState('offline');
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        forceReconnectSocket();
        if (sessionRef.current && snapshotRef.current) {
          void pullLatestState({ forceFull: false, hydrate: true });
        }
      }
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('game:snapshot', onSnapshot);
    socket.on('session:replaced', onReplaced);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);

    if (socket.connected) {
      setConnected(true);
      setConnState('online');
      attachIfPresent();
    } else if (sessionRef.current && !snapshotRef.current) {
      // Immediately attempt REST hydration on cold reload so players aren't stuck on LandingPage
      void pullLatestState({ forceFull: true, hydrate: true });
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('game:snapshot', onSnapshot);
      socket.off('session:replaced', onReplaced);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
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
      const socket = getSocket();
      const t0 = Date.now();
      if (socket.connected) {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          setConnState((prev) => (prev === 'offline' ? 'offline' : 'unstable'));
        }, 4000);
        socket.emit('player:heartbeat', { rttMs: latencyMs ?? undefined }, (res?: { ok?: boolean; revision?: number }) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          recordRttSample(Date.now() - t0);
          if (
            res?.ok &&
            typeof res.revision === 'number' &&
            lastRevisionRef.current.roomCode === session.roomCode &&
            res.revision > lastRevisionRef.current.rev
          ) {
            void pullLatestState({ forceFull: false, hydrate: false });
          }
        });
      } else {
        void fetch(`/api/rooms/${encodeURIComponent(session.roomCode)}/heartbeat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-session-token': session.sessionToken,
          },
          body: JSON.stringify({ rttMs: latencyMs ?? undefined }),
        })
          .then(() => recordRttSample(Date.now() - t0))
          .catch(() => setConnState(navigator.onLine === false ? 'offline' : 'reconnecting'));
      }
    }, 8000);
    return () => window.clearInterval(id);
  }, [session, snapshot, latencyMs, recordRttSample, pullLatestState]);

  // Lightweight revision-checked cross-instance sync (runs fast on Redis-backed Vercel or while WS is down)
  useEffect(() => {
    if (!session || !snapshot) return;
    const isPersistent = Boolean(snapshot.persistence?.persistent);
    const shouldPoll = isPersistent || !connected || connState !== 'online';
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

  const handleRetryConnection = useCallback(() => {
    setConnState('reconnecting');
    forceReconnectSocket();
    void pullLatestState({ forceFull: true, hydrate: true });
  }, [pullLatestState]);

  const attachSession = (next: ActiveSession, initialSnap?: PublicGameSnapshot) => {
    saveSession(next);
    setSession(next);
    setFreshEffect(null);
    lastRevisionRef.current = { roomCode: '', rev: 0 };
    if (initialSnap) applySnapshot(initialSnap, { hydrated: true });
    setInitialJoinCode(null);
    if (window.location.search.includes('join=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    const socket = getSocket();
    awaitingHydrationRef.current = true;
    const seq = ++attachSeqRef.current;
    socket.emit(
      'session:attach',
      { roomCode: next.roomCode, sessionToken: next.sessionToken },
      (res: { ok: boolean; snapshot?: PublicGameSnapshot }) => {
        if (res.ok && res.snapshot) applySnapshot(res.snapshot, { hydrated: true });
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
        const msg = 'You are offline — action not sent. Wait for connection to resume.';
        setActionError(msg);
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
    awaitingHydrationRef.current = true;
    setRoute('home');
  };

  // Permanent departure: returns cards to deck, frees seat, clears session token
  const handlePermanentLeave = () => {
    setShowExitConfirm(false);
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
              onSave={(patch: Partial<XClassSettings>) => emitAction('xclass:updateSettings', patch)}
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
