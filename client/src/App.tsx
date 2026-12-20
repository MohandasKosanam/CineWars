import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { cineAudio } from './lib/audio';
import { clearSeenEffects, hasEffectBeenSeen, markEffectSeen } from './lib/effectDedup';
import { cineHaptics } from './lib/haptics';
import { loadPreferences, loadSession, savePreferences, saveSession } from './lib/preferences';
import { getSocket } from './lib/socket';
import type {
  ActiveSession,
  CardDefinition,
  PlayerPreferences,
  PrivateHintResult,
  PublicGameSnapshot,
  RoomSettings,
  XClassHintType,
  XClassSettings,
} from './types';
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

export const App: React.FC = () => {
  const [cards, setCards] = useState<CardDefinition[]>([]);
  const [prefs, setPrefs] = useState<PlayerPreferences>(() => loadPreferences());
  const [session, setSession] = useState<ActiveSession | null>(() => loadSession());
  const [snapshot, setSnapshot] = useState<PublicGameSnapshot | null>(null);
  const [freshEffect, setFreshEffect] = useState<PublicGameSnapshot['lastEffect']>(null);
  const [connected, setConnected] = useState(false);
  const [serverTimeOffset, setServerTimeOffset] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [route, setRoute] = useState<RouteView>('home');
  const [showRules, setShowRules] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showXClassSettings, setShowXClassSettings] = useState(false);
  const [initialJoinCode, setInitialJoinCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const join = params.get('join');
    return join && /^\d{6}$/.test(join) ? join : null;
  });

  const prevTurnRef = useRef<string | null>(null);
  const prevEffectRef = useRef<string | null>(null);
  const prevPhaseRef = useRef<string | null>(null);
  // Treat any snapshot arriving while disconnected or awaiting session:attach ack as historical hydration
  const awaitingHydrationRef = useRef<boolean>(Boolean(loadSession()));
  const attachSeqRef = useRef<number>(0);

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
    const t = window.setTimeout(() => setActionError(null), 4200);
    return () => window.clearTimeout(t);
  }, [actionError]);

  // Apply snapshot separating historical hydration from fresh live server events (CW-003A)
  const applySnapshot = useCallback((snap: PublicGameSnapshot, opts?: { hydrated?: boolean }) => {
    const isHydrated = Boolean(opts?.hydrated);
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
        // Legitimate new authoritative special-card activation!
        markEffectSeen(snap.roomCode, fx.eventId);
        prevEffectRef.current = fx.eventId;
        setFreshEffect(fx);
        cineAudio.special(fx.power);
        cineHaptics.special(fx.power);
      }
    }

    if (!isHydrated) {
      if (snap.activePlayerId === snap.selfId && prevTurnRef.current !== snap.activePlayerId && snap.phase === 'awaiting_move') {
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

  // Socket.IO connection & automatic session recovery
  useEffect(() => {
    const socket = getSocket();

    const attachIfPresent = () => {
      const current = loadSession();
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
          } else if (res.code === 'ROOM_NOT_FOUND' || res.code === 'UNAUTHORIZED') {
            saveSession(null);
            setSession(null);
            setSnapshot(null);
            setFreshEffect(null);
          }
          if (attachSeqRef.current === seq) {
            awaitingHydrationRef.current = false;
          }
        }
      );
    };

    const onConnect = () => {
      setConnected(true);
      attachIfPresent();
    };
    const onDisconnect = () => {
      setConnected(false);
      if (loadSession()) awaitingHydrationRef.current = true;
    };
    const onSnapshot = (snap: PublicGameSnapshot) =>
      applySnapshot(snap, { hydrated: awaitingHydrationRef.current });
    const onReplaced = () => {
      saveSession(null);
      setSession(null);
      setSnapshot(null);
      setFreshEffect(null);
      setActionError('Your session was opened in another window.');
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('game:snapshot', onSnapshot);
    socket.on('session:replaced', onReplaced);

    if (socket.connected) {
      setConnected(true);
      attachIfPresent();
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('game:snapshot', onSnapshot);
      socket.off('session:replaced', onReplaced);
    };
  }, [applySnapshot]);

  const attachSession = (next: ActiveSession, initialSnap?: PublicGameSnapshot) => {
    saveSession(next);
    setSession(next);
    setFreshEffect(null);
    if (initialSnap) applySnapshot(initialSnap, { hydrated: true });
    setInitialJoinCode(null);
    // Clean ?join= query param after joining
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
    avatar: string
  ): Promise<string | null> => {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerName: name, avatar }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return data.error ?? 'Could not join room.';
      attachSession(
        {
          roomCode: data.roomCode,
          playerId: data.playerId,
          sessionToken: data.sessionToken,
        },
        data.snapshot
      );
      cineAudio.roomJoin();
      cineHaptics.roomJoin();
      return null;
    } catch {
      return 'Connection failed. Please retry.';
    }
  };

  const emitAction = (event: string, payload?: unknown, onErr?: (err: string) => void) => {
    const socket = getSocket();
    const handleRes = (res?: { ok: boolean; error?: string }) => {
      if (res && !res.ok && res.error) {
        setActionError(res.error);
        onErr?.(res.error);
      }
    };
    if (payload !== undefined) {
      socket.emit(event, payload, handleRes);
    } else {
      socket.emit(event, handleRes);
    }
  };

  const handleLeaveRoom = () => {
    if (session?.roomCode) clearSeenEffects(session.roomCode);
    emitAction('room:leave');
    saveSession(null);
    setSession(null);
    setSnapshot(null);
    setFreshEffect(null);
    prevEffectRef.current = null;
    awaitingHydrationRef.current = false;
    setRoute('home');
  };

  const handlePlayCard = (cardId: string) => {
    cineAudio.cardPlay();
    emitAction('game:playCard', { cardId });
  };

  const handleDrawPass = () => {
    cineAudio.cardDraw();
    cineHaptics.cardDraw();
    emitAction('game:drawPass');
  };

  const handleSubmitMovie = (title: string, year?: number | null) =>
    new Promise<void>((resolve) => {
      getSocket().emit(
        'game:submitMovie',
        { title, year },
        (res?: { ok: boolean; error?: string }) => {
          if (res && !res.ok && res.error) setActionError(res.error);
          resolve();
        }
      );
    });

  const handleRequestHint = (payload: {
    requestId: string;
    hintType: XClassHintType;
    cardId?: string;
    centerCardId?: string;
  }) =>
    new Promise<{ ok: boolean; hint?: PrivateHintResult; charged?: boolean; error?: string }>((resolve) => {
      getSocket().emit(
        'xclass:requestHint',
        payload,
        (res?: { ok: boolean; hint?: PrivateHintResult; charged?: boolean; error?: string }) => {
          resolve(res ?? { ok: false, error: 'Connection failed.' });
        }
      );
    });

  // Render active multiplayer room view if in a session
  if (session && snapshot) {
    const isHost = Boolean(snapshot.players.find((p) => p.id === snapshot.selfId)?.isHost);
    return (
      <>
        {snapshot.phase === 'lobby' ? (
          <LobbyPage
            snapshot={snapshot}
            connected={connected}
            actionError={actionError}
            onToggleReady={() => emitAction('lobby:toggleReady', {})}
            onStartGame={() => emitAction('lobby:startGame')}
            onUpdateSettings={(s) => emitAction('lobby:updateSettings', s)}
            onOpenXClassSettings={() => setShowXClassSettings(true)}
            onOpenSettings={() => setShowSettings(true)}
            onLeave={handleLeaveRoom}
          />
        ) : snapshot.phase === 'finished' ? (
          <VictoryOverlay
            snapshot={snapshot}
            serverTimeOffset={serverTimeOffset}
            onRematch={() => emitAction('game:rematch')}
            onLeave={handleLeaveRoom}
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
            onLeave={handleLeaveRoom}
            onTimerWarning={() => {
              cineAudio.timerWarning();
              cineHaptics.timerWarning();
            }}
          />
        )}

        <AnimatePresence>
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

  // Minimalist CineWars Landing Page
  return (
    <>
      <LandingPage
        cards={cards}
        prefs={prefs}
        initialJoinCode={initialJoinCode}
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
