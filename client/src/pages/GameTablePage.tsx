import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  History,
  KeyRound,
  LogOut,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  Settings,
  Shuffle,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import type {
  CardDefinition,
  ConnectionState,
  HandSizePreset,
  PrivateHintResult,
  PublicGameSnapshot,
  SpecialPower,
  XClassHintType,
} from '../types';
import { cineAudio } from '../lib/audio';
import { cineHaptics } from '../lib/haptics';
import {
  CARD_ASPECT,
  HAND_PRESET_LABELS,
  computeHandBounds,
  handCardAdvance,
  nearestPreset,
  presetWidth,
  resolveHandWidth,
  type HandBounds,
} from '../lib/handSize';
import { AvatarBadge } from '../components/AvatarBadge';
import { CineCard } from '../components/CineCard';
import { ConnectionStatusPill, formatPresenceLabel } from '../components/ConnectionBanner';
import { EventLog } from '../components/EventLog';
import { HintSheet } from '../components/HintSheet';
import { MovieSubmitSheet } from '../components/MovieSubmitSheet';
import { PartyModal } from '../components/PartyModal';
import { SpecialCardOverlay } from '../components/SpecialCardOverlay';
import { SpecialPowerModal } from '../components/SpecialPowerModal';
import { Starfield } from '../components/Starfield';
import { TimerRing } from '../components/TimerRing';
import { VerificationModal } from '../components/VerificationModal';
import { Wordmark } from '../components/Wordmark';

interface GameTablePageProps {
  snapshot: PublicGameSnapshot;
  freshEffect: PublicGameSnapshot['lastEffect'];
  onFreshEffectConsumed: () => void;
  serverTimeOffset: number;
  connected: boolean;
  connState?: ConnectionState;
  latencyMs?: number | null;
  actionBusy?: boolean;
  onRetryConnection?: () => void;
  actionError: string | null;
  onPlayCard: (cardId: string) => void;
  onCancelSelection: () => void;
  onDrawPass: () => void;
  onSubmitMovie: (title: string, year?: number | null) => Promise<void>;
  onProceedUnconfirmed: () => void;
  onChallenge: () => void;
  onManualVote: (vote: 'accept' | 'reject') => void;
  onChooseDirectorsCut: (cardId: string) => void;
  onCompleteReboot: (cardIds: string[]) => void;
  onOpenRules: () => void;
  onOpenSettings: () => void;
  onOpenXClassSettings: () => void;
  onRequestHint: (payload: {
    requestId: string;
    hintType: XClassHintType;
    cardId?: string;
    centerCardId?: string;
  }) => Promise<{ ok: boolean; hint?: PrivateHintResult; charged?: boolean; error?: string }>;
  onSubmitManualParty: (prompt: string, kind: 'truth' | 'dare') => void;
  onRespondManualParty: (accept: boolean) => void;
  onRegenerateParty: () => void;
  onExpandPartyFilters: () => void;
  onMarkPartyDone: () => void;
  onPartyVote: (vote: 'confirm' | 'dispute') => void;
  onSkipParty: () => void;
  onDeclineParty?: () => void;
  onPostponeParty?: () => void;
  onShuffleDrawPile?: () => void;
  handPreset: HandSizePreset;
  handWidth: number | null;
  onHandSizeChange: (preset: HandSizePreset, width: number | null) => void;
  onLeave: () => void;
  onTimerWarning: () => void;
}

export const GameTablePage: React.FC<GameTablePageProps> = ({
  snapshot,
  freshEffect,
  onFreshEffectConsumed,
  serverTimeOffset,
  connected,
  connState,
  latencyMs,
  actionBusy = false,
  onRetryConnection,
  actionError,
  onPlayCard,
  onCancelSelection,
  onDrawPass,
  onSubmitMovie,
  onProceedUnconfirmed,
  onChallenge,
  onManualVote,
  onChooseDirectorsCut,
  onCompleteReboot,
  onOpenRules,
  onOpenSettings,
  onOpenXClassSettings,
  onRequestHint,
  onSubmitManualParty,
  onRespondManualParty,
  onRegenerateParty,
  onExpandPartyFilters,
  onMarkPartyDone,
  onPartyVote,
  onSkipParty,
  onDeclineParty,
  onPostponeParty,
  onShuffleDrawPile,
  handPreset,
  handWidth,
  onHandSizeChange,
  onLeave,
  onTimerWarning,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectCard, setInspectCard] = useState<CardDefinition | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [showHints, setShowHints] = useState(false);
  const [submittingMovie, setSubmittingMovie] = useState(false);
  const [activeEffect, setActiveEffect] = useState<SpecialPower | null>(null);
  const [activeEffectObj, setActiveEffectObj] = useState<NonNullable<PublicGameSnapshot['lastEffect']> | null>(null);
  const [effectTargetId, setEffectTargetId] = useState<string | null>(null);
  const [effectBanner, setEffectBanner] = useState<{ title: string; actor: string } | null>(null);
  const lastEffectIdRef = React.useRef<string | null>(null);
  const longPressTimerRef = React.useRef<number | null>(null);
  // CW-009: Deduplicated shuffle & random first-turn animations (never replay on reconnect hydration!)
  const seenShuffleIdRef = React.useRef<string | null>(snapshot.shuffleState?.lastShuffleEventId ?? null);
  const seenFirstTurnIdRef = React.useRef<string | null>(snapshot.shuffleState?.firstTurnEventId ?? null);
  const seenDeadlockIdRef = React.useRef<string | null>(snapshot.deadlockNotice?.eventId ?? null);
  const [shuffleAnim, setShuffleAnim] = useState(false);
  const [firstTurnBanner, setFirstTurnBanner] = useState<string | null>(null);
  const [deadlockToast, setDeadlockToast] = useState<string | null>(null);
  const [shuffleCdLeft, setShuffleCdLeft] = useState<number>(0);

  const isHostSelf = Boolean(snapshot.players.find((p) => p.id === snapshot.selfId)?.isHost);

  useEffect(() => {
    const sh = snapshot.shuffleState;
    if (!sh || sh.lastShuffleScope !== 'draw_pile' || !sh.lastShuffleAt) {
      setShuffleCdLeft(0);
      return;
    }
    const tick = () => {
      const remMs = Math.max(0, sh.cooldownSeconds * 1000 - (Date.now() + serverTimeOffset - (sh.lastShuffleAt ?? 0)));
      setShuffleCdLeft(Math.ceil(remMs / 1000));
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [snapshot.shuffleState?.lastShuffleAt, snapshot.shuffleState?.lastShuffleScope, snapshot.shuffleState?.cooldownSeconds, serverTimeOffset]);

  useEffect(() => {
    const evId = snapshot.shuffleState?.lastShuffleEventId ?? null;
    if (!evId || evId === seenShuffleIdRef.current) return;
    seenShuffleIdRef.current = evId;
    if (snapshot.shuffleState?.lastShuffleScope !== 'draw_pile') return;
    setShuffleAnim(true);
    cineAudio.deckShuffle();
    cineHaptics.deckShuffle();
    const t = window.setTimeout(() => setShuffleAnim(false), 750);
    return () => window.clearTimeout(t);
  }, [snapshot.shuffleState?.lastShuffleEventId, snapshot.shuffleState?.lastShuffleScope]);

  useEffect(() => {
    const ftId = snapshot.shuffleState?.firstTurnEventId ?? null;
    if (!ftId || ftId === seenFirstTurnIdRef.current) return;
    seenFirstTurnIdRef.current = ftId;
    const starter = snapshot.players.find((p) => p.id === snapshot.shuffleState?.firstTurnPlayerId);
    if (starter) {
      setFirstTurnBanner(`Random first turn: ${starter.name} (seat ${starter.seatIndex + 1})`);
      cineAudio.firstTurn();
      cineHaptics.firstTurn();
      const t = window.setTimeout(() => setFirstTurnBanner(null), 2600);
      return () => window.clearTimeout(t);
    }
  }, [snapshot.shuffleState?.firstTurnEventId, snapshot.shuffleState?.firstTurnPlayerId, snapshot.players]);

  useEffect(() => {
    const dl = snapshot.deadlockNotice;
    if (!dl || dl.eventId === seenDeadlockIdRef.current) return;
    seenDeadlockIdRef.current = dl.eventId;
    setDeadlockToast(dl.message);
    const t = window.setTimeout(() => setDeadlockToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [snapshot.deadlockNotice]);

  // CW-004 Adaptive hand sizing & resize handle
  const arenaRef = useRef<HTMLDivElement>(null);
  const topbarRef = useRef<HTMLElement>(null);
  const opponentsRef = useRef<HTMLElement>(null);
  const dockRef = useRef<HTMLElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  const [bounds, setBounds] = useState<HandBounds | null>(null);
  const [handW, setHandW] = useState<number>(96);
  const handWRef = useRef<number>(96);
  const [sizeLabel, setSizeLabel] = useState<HandSizePreset>(() =>
    handPreset === 'custom' ? 'custom' : handPreset
  );
  const sizeLabelRef = useRef<HandSizePreset>(sizeLabel);
  const [stripContentW, setStripContentW] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(200, window.innerWidth - 24) : 340
  );
  const stripContentWRef = useRef(stripContentW);
  stripContentWRef.current = stripContentW;
  const handCountRef = useRef(snapshot.selfHand.length);
  handCountRef.current = snapshot.selfHand.length;
  const [isResizing, setIsResizing] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startW: number;
    moved: boolean;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; y: number }>({ time: 0, y: 0 });
  const lastHapticPresetRef = useRef<HandSizePreset | null>(null);
  const prevPresetRef = useRef<Exclude<HandSizePreset, 'custom'>>('normal');
  const suppressClickUntilRef = useRef(0);

  // Handle gestures must never activate cards underneath (e.g. double-tap reset moves the handle)
  useEffect(() => {
    const swallow = (e: MouseEvent) => {
      if (performance.now() < suppressClickUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('click', swallow, true);
    return () => document.removeEventListener('click', swallow, true);
  }, []);

  const applyCardVars = useCallback((w: number) => {
    const arena = arenaRef.current;
    if (!arena) return;
    arena.style.setProperty('--hand-card-w', `${w}px`);
    const spacing = handCardAdvance(stripContentWRef.current, w, handCountRef.current);
    arena.style.setProperty('--hand-advance', `${spacing.advance}px`);
    stripRef.current?.classList.toggle('is-scrollable', spacing.scrollable);
  }, []);

  const measure = useCallback(() => {
    const arena = arenaRef.current;
    if (!arena) return;
    const vv = window.visualViewport;
    const vh = vv ? vv.height : window.innerHeight;
    arena.style.height = `${Math.round(vh)}px`;
    const cs = getComputedStyle(arena);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const topbarH = topbarRef.current?.offsetHeight ?? 46;
    const oppH = opponentsRef.current?.offsetHeight ?? 70;
    const dockRect = dockRef.current?.getBoundingClientRect();
    const stripEl = stripRef.current;
    const stripRect = stripEl?.getBoundingClientRect();
    const stripCs = stripEl ? getComputedStyle(stripEl) : null;
    const stripPadY = stripCs
      ? (parseFloat(stripCs.paddingTop) || 0) + (parseFloat(stripCs.paddingBottom) || 0)
      : 22;
    const stripPadX = stripCs
      ? (parseFloat(stripCs.paddingLeft) || 0) + (parseFloat(stripCs.paddingRight) || 0)
      : 24;
    const dockOverhead =
      (dockRect && stripRect ? Math.max(0, stripRect.top - dockRect.top) : 74) +
      stripPadY +
      8;
    const availableCenterH = Math.max(0, arena.clientHeight - padY - topbarH - oppH);
    const vw = arena.clientWidth || window.innerWidth;
    const landscapeShort = vw > vh && vh <= 540;
    const minCenterH = landscapeShort ? 156 : 224;
    const next = computeHandBounds({
      viewportW: vw,
      availableCenterH,
      dockOverhead,
      minCenterH,
    });
    setBounds((prev) =>
      prev &&
      prev.minW === next.minW &&
      prev.maxW === next.maxW &&
      prev.compact === next.compact &&
      prev.normal === next.normal &&
      prev.large === next.large &&
      prev.expanded === next.expanded
        ? prev
        : next
    );
    const contentW = Math.max(0, (stripEl?.clientWidth ?? 0) - stripPadX);
    setStripContentW((prev) => (prev === contentW ? prev : contentW));
  }, []);

  useLayoutEffect(() => {
    measure();
    const raf = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(raf);
  }, [measure]);

  useEffect(() => {
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        measure();
      });
    };
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(schedule);
      if (controlsRef.current) ro.observe(controlsRef.current);
      if (topbarRef.current) ro.observe(topbarRef.current);
      if (opponentsRef.current) ro.observe(opponentsRef.current);
      if (arenaRef.current) ro.observe(arenaRef.current);
    }
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      ro?.disconnect();
    };
  }, [measure]);

  useEffect(() => {
    if (!bounds) return;
    const resolved = resolveHandWidth(handPreset, handWidth, bounds);
    handWRef.current = resolved.width;
    setHandW(resolved.width);
    sizeLabelRef.current = resolved.label;
    setSizeLabel(resolved.label);
    applyCardVars(resolved.width);
  }, [bounds, handPreset, handWidth, applyCardVars]);

  useEffect(() => {
    applyCardVars(handW);
  }, [handW, stripContentW, snapshot.selfHand.length, applyCardVars]);

  const commitHandSize = useCallback(
    (preset: HandSizePreset, width: number | null) => {
      onHandSizeChange(preset, width);
    },
    [onHandSizeChange]
  );

  const selectPreset = useCallback(
    (preset: Exclude<HandSizePreset, 'custom'>) => {
      if (!bounds) return;
      const w = Math.round(presetWidth(preset, bounds));
      handWRef.current = w;
      setHandW(w);
      applyCardVars(w);
      handleRef.current?.setAttribute('aria-valuenow', String(w));
      handleRef.current?.setAttribute('aria-valuetext', `${HAND_PRESET_LABELS[preset]} card size`);
      sizeLabelRef.current = preset;
      setSizeLabel(preset);
      if (preset !== 'expanded') prevPresetRef.current = preset;
      lastHapticPresetRef.current = preset;
      cineHaptics.handSizeTick();
      cineAudio.handResizeTick();
      commitHandSize(preset, null);
    },
    [bounds, applyCardVars, commitHandSize]
  );

  const toggleExpandedHand = useCallback(() => {
    if (!bounds) return;
    if (sizeLabel === 'expanded') {
      selectPreset(prevPresetRef.current);
    } else {
      if (sizeLabel !== 'custom') prevPresetRef.current = sizeLabel;
      selectPreset('expanded');
    }
  }, [bounds, sizeLabel, selectPreset]);

  const onHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!bounds) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    suppressClickUntilRef.current = performance.now() + 320;
    const now = performance.now();
    const prev = lastTapRef.current;
    if (now - prev.time < 320 && Math.abs(e.clientY - prev.y) < 16) {
      lastTapRef.current = { time: 0, y: 0 };
      e.preventDefault();
      e.stopPropagation();
      selectPreset('normal');
      return;
    }
    lastTapRef.current = { time: now, y: e.clientY };
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startW: handWRef.current,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore unsupported pointer capture
    }
    e.preventDefault();
    e.stopPropagation();
    document.documentElement.classList.add('is-hand-resizing');
    arenaRef.current?.classList.add('is-resizing-hand');
    setIsResizing(true);
    lastHapticPresetRef.current = nearestPreset(handWRef.current, bounds, 10);
  };

  const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !bounds) return;
    e.preventDefault();
    const dy = drag.startY - e.clientY;
    if (!drag.moved) {
      if (Math.abs(dy) < 3) return;
      drag.moved = true;
    }
    const raw = drag.startW + dy / CARD_ASPECT;
    const w = Math.max(bounds.minW, Math.min(bounds.maxW, Math.round(raw)));
    if (w === handWRef.current) return;
    handWRef.current = w;
    applyCardVars(w);
    handleRef.current?.setAttribute('aria-valuenow', String(w));
    const near = nearestPreset(w, bounds, 10);
    const label: HandSizePreset = near ?? 'custom';
    if (label !== sizeLabelRef.current) {
      sizeLabelRef.current = label;
      setSizeLabel(label);
      handleRef.current?.setAttribute('aria-valuetext', `${HAND_PRESET_LABELS[label]} card size`);
    }
    if (near) {
      if (near !== lastHapticPresetRef.current) {
        lastHapticPresetRef.current = near;
        cineHaptics.handSizeTick();
      }
    } else {
      lastHapticPresetRef.current = null;
    }
  };

  const finishHandleDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    cancelled = false
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    suppressClickUntilRef.current = performance.now() + 320;
    document.documentElement.classList.remove('is-hand-resizing');
    arenaRef.current?.classList.remove('is-resizing-hand');
    setIsResizing(false);
    if (!bounds) return;
    if (cancelled || !drag.moved) {
      const resolved = resolveHandWidth(handPreset, handWidth, bounds);
      handWRef.current = resolved.width;
      setHandW(resolved.width);
      sizeLabelRef.current = resolved.label;
      setSizeLabel(resolved.label);
      applyCardVars(resolved.width);
      return;
    }
    const current = handWRef.current;
    const snapped = nearestPreset(current, bounds, 8);
    const finalW = snapped ? Math.round(presetWidth(snapped, bounds)) : current;
    handWRef.current = finalW;
    setHandW(finalW);
    applyCardVars(finalW);
    const label: HandSizePreset = snapped ?? 'custom';
    sizeLabelRef.current = label;
    setSizeLabel(label);
    if (snapped) {
      if (snapped !== lastHapticPresetRef.current) {
        lastHapticPresetRef.current = snapped;
        cineHaptics.handSizeTick();
      }
      if (snapped !== 'expanded') prevPresetRef.current = snapped;
      commitHandSize(snapped, null);
    } else {
      commitHandSize('custom', finalW);
    }
  };

  const onHandleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!bounds) return;
    const step = Math.max(6, Math.round((bounds.maxW - bounds.minW) * 0.06));
    let target: number | null = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      target = handWRef.current + step;
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      target = handWRef.current - step;
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      selectPreset('compact');
      return;
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      selectPreset('expanded');
      return;
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      const order: Array<Exclude<HandSizePreset, 'custom'>> = [
        'compact',
        'normal',
        'large',
        'expanded',
      ];
      const nearest = nearestPreset(handWRef.current, bounds, 999) ?? 'normal';
      const idx = order.indexOf(nearest);
      selectPreset(order[(idx + 1) % order.length]);
      return;
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const w = Math.max(bounds.minW, Math.min(bounds.maxW, Math.round(target)));
    if (w === handWRef.current) return;
    handWRef.current = w;
    setHandW(w);
    applyCardVars(w);
    const near = nearestPreset(w, bounds, 8);
    const label: HandSizePreset = near ?? 'custom';
    sizeLabelRef.current = label;
    setSizeLabel(label);
    if (near) {
      if (near !== lastHapticPresetRef.current) {
        lastHapticPresetRef.current = near;
        cineHaptics.handSizeTick();
      }
      if (near !== 'expanded') prevPresetRef.current = near;
    } else {
      lastHapticPresetRef.current = null;
    }
    commitHandSize(near ?? 'custom', near ? null : w);
  };

  const isMyTurn = snapshot.activePlayerId === snapshot.selfId;
  const canPlay = isMyTurn && snapshot.phase === 'awaiting_move';
  const opponents = snapshot.players.filter((p) => p.id !== snapshot.selfId);
  const activePlayer = snapshot.players.find((p) => p.id === snapshot.activePlayerId);
  const selectedCard = snapshot.selfHand.find((c) => c.id === selectedId) ?? null;

  // Clear selection if card leaves hand or turn ends
  useEffect(() => {
    if (selectedId && !snapshot.selfHand.some((c) => c.id === selectedId)) {
      setSelectedId(null);
    }
    if (!canPlay) {
      setSelectedId(null);
    }
  }, [snapshot.selfHand, selectedId, canPlay]);

  // Trigger bespoke special-card choreography STRICTLY from deduplicated live `freshEffect` prop (CW-003A).
  // Historical `snapshot.lastEffect` hydrated on reload/reconnect NEVER replays here.
  useEffect(() => {
    if (!freshEffect || freshEffect.eventId === lastEffectIdRef.current) return;
    lastEffectIdRef.current = freshEffect.eventId;
    setActiveEffect(freshEffect.power);
    setActiveEffectObj(freshEffect);
    setEffectTargetId(freshEffect.targetId ?? null);
    setEffectBanner({ title: freshEffect.cardName, actor: freshEffect.actorName });
    onFreshEffectConsumed();
  }, [freshEffect, onFreshEffectConsumed]);

  // Separate auto-dismiss lifecycle so consuming `freshEffect` never cancels the timer
  useEffect(() => {
    if (!activeEffectObj) return;
    const durMap: Record<SpecialPower, number> = {
      cut: 1180,
      interval: 1250,
      flashback: 1250,
      crossover: 1300,
      reboot: 1380,
      double: 1180,
      climax: 1250,
      twist: 1350,
    };
    const dur = durMap[activeEffectObj.power] ?? 1250;
    const t = window.setTimeout(() => {
      setActiveEffect(null);
      setActiveEffectObj(null);
      setEffectTargetId(null);
      setEffectBanner(null);
    }, dur);
    return () => window.clearTimeout(t);
  }, [activeEffectObj]);

  // Clear mid-flight cosmetic overlay cleanly when tab goes to background
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        setActiveEffect(null);
        setActiveEffectObj(null);
        setEffectTargetId(null);
        setEffectBanner(null);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Keyboard shortcuts (Escape clears selection/inspection, Enter plays selected card)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.closest?.('[data-hand-handle]'))
      ) {
        return;
      }
      if (e.key === 'Escape') {
        if (inspectCard) setInspectCard(null);
        else if (showLog) setShowLog(false);
        else setSelectedId(null);
      } else if (e.key === 'Enter' && selectedCard && canPlay) {
        onPlayCard(selectedCard.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectCard, showLog, selectedCard, canPlay, onPlayCard]);

  const handleCardTap = (card: CardDefinition) => {
    if (!canPlay) {
      cineHaptics.cardSelect();
      cineAudio.cardSelect();
      setInspectCard(card);
      return;
    }
    if (selectedId === card.id) {
      cineHaptics.cardPlace();
      onPlayCard(card.id);
    } else {
      cineHaptics.cardPickup();
      cineAudio.cardPickup();
      setSelectedId(card.id);
    }
  };

  const startLongPress = (card: CardDefinition) => {
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      cineHaptics.cardSelect();
      setInspectCard(card);
      longPressTimerRef.current = null;
    }, 480);
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleSubmitMovie = async (title: string, year?: number | null) => {
    setSubmittingMovie(true);
    await onSubmitMovie(title, year);
    setSubmittingMovie(false);
  };

  const showMovieSheet =
    isMyTurn && (snapshot.phase === 'awaiting_movie' || snapshot.phase === 'awaiting_title_confirm');

  const showVerifyModal =
    snapshot.phase === 'challenge_window' || snapshot.phase === 'manual_verification';

  const latestEvent = snapshot.events[snapshot.events.length - 1];

  return (
    <div
      ref={arenaRef}
      className={`arena ${isResizing ? 'is-resizing-hand' : ''} hand-${sizeLabel}`}
    >
      <Starfield subtle />

      {/* Minimal Top Bar */}
      <header className="arena-topbar" ref={topbarRef}>
        <div className="arena-topbar-left">
          <Wordmark size={18} />
          <span className="arena-pill hide-mobile" title="Room Code">
            Room <strong>{snapshot.roomCode}</strong>
          </span>
          <span
            className={`arena-pill ${activeEffect === 'twist' ? 'fx-twist-pill' : ''}`}
            title={snapshot.direction === 1 ? 'Clockwise' : 'Counter-clockwise'}
          >
            {snapshot.direction === 1 ? <RotateCw size={12} /> : <RotateCcw size={12} />}
            <span className="hide-mobile">{snapshot.direction === 1 ? 'CW' : 'CCW'}</span>
          </span>
        </div>

        <div className="arena-topbar-right">
          {snapshot.settings.gameLevel === 'xclass' && snapshot.xclass && (
            <button
              className="btn-icon"
              onClick={onOpenXClassSettings}
              aria-label="XClass controls"
              title={`XClass controls (rev ${snapshot.xclass.settingsRevision})`}
            >
              <Sparkles size={16} color="#E7C77D" />
            </button>
          )}
          <button className="btn-icon" onClick={() => setShowLog(true)} aria-label="Match history">
            <History size={16} />
          </button>
          <button className="btn-icon" onClick={onOpenRules} aria-label="Rules">
            <BookOpen size={16} />
          </button>
          <button className="btn-icon" onClick={onOpenSettings} aria-label="Settings">
            <Settings size={16} />
          </button>
          <button className="btn-icon" onClick={onLeave} aria-label="Leave room" title="Leave room">
            <LogOut size={16} />
          </button>
        </div>
      </header>

      {/* Dynamic Opponents Row */}
      <section className="arena-opponents" aria-label="Opponents" ref={opponentsRef}>
        {opponents.map((op) => {
          const opActive = op.id === snapshot.activePlayerId;
          const miniCount = Math.min(op.cardCount, 5);
          const isSkipped = activeEffect === 'interval' && effectTargetId === op.id;
          const isClimaxTarget = activeEffect === 'climax' && effectTargetId === op.id;
          return (
            <div
              key={op.id}
              data-player-id={op.id}
              className={`opponent-seat ${opActive ? 'is-active' : ''} ${!op.connected ? 'is-disconnected' : ''} ${isSkipped ? 'is-skipped' : ''} ${isClimaxTarget ? 'is-climax-target' : ''}`}
            >
              {isSkipped && <span className="seat-badge-tag">Skipped</span>}
              {isClimaxTarget && <span className="seat-badge-tag is-climax">½ Timer</span>}
              <div className="opponent-head">
                <AvatarBadge avatar={op.avatar} size={28} active={opActive} />
                <span className="opponent-name">{op.name}</span>
              </div>
              <div className="opponent-mini-hand" aria-hidden="true">
                {Array.from({ length: miniCount }).map((_, idx) => (
                  <div className="opponent-mini-card" key={idx}>
                    <picture>
                      <source srcSet="/assets/card-back.webp" type="image/webp" />
                      <img src="/assets/card-back.png" alt="" draggable={false} decoding="async" />
                    </picture>
                  </div>
                ))}
              </div>
              <div className="opponent-count">
                {op.cardCount} card{op.cardCount === 1 ? '' : 's'}
                {(op.connectionState && op.connectionState !== 'online') || !op.connected
                  ? ` · ${formatPresenceLabel(op.connectionState, op.connected).toLowerCase()}`
                  : ''}
              </div>
            </div>
          );
        })}
      </section>

      {/* Central Play Area */}
      <main className="arena-center">
        {(connState ?? (connected ? 'online' : 'reconnecting')) !== 'online' && (
          <div style={{ marginBottom: 4, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <ConnectionStatusPill
              connState={connState ?? (connected ? 'online' : 'reconnecting')}
              latencyMs={latencyMs}
              onRetry={onRetryConnection}
            />
            {(connState === 'reconnecting' || connState === 'offline') && (
              <span className="arena-pill" role="status" aria-live="polite" style={{ fontSize: 11 }}>
                Showing last synced state · actions paused until connection restores
              </span>
            )}
          </div>
        )}
        {/* Turn Status + Synchronized Server Timer */}
        <div className="turn-banner">
          <span className={`turn-dot ${isMyTurn ? 'is-gold' : ''}`} aria-hidden="true" />
          <span className={isMyTurn ? 'is-you' : ''}>
            {isMyTurn
              ? snapshot.doubleTakeRemaining > 0
                ? `Your turn`
                : 'Your turn'
              : activePlayer
                ? `${activePlayer.name}'s turn`
                : 'Waiting…'}
          </span>
          {snapshot.doubleTakeRemaining > 0 && (
            <span
              className="arena-pill"
              style={{ borderColor: 'rgba(244,186,131,0.62)', color: '#F4BA83' }}
              title="Two consecutive valid movie connections required"
            >
              2× · {snapshot.doubleTakeRemaining === 2 ? '1/2' : '2/2'}
            </span>
          )}
          <div className={activeEffect === 'climax' ? 'fx-climax-timer' : ''}>
            <TimerRing
              deadlineAt={snapshot.deadlineAt}
              totalMs={snapshot.turnDurationMs}
              serverTimeOffset={serverTimeOffset}
              size={38}
              onWarning={onTimerWarning}
            />
          </div>
          {snapshot.climaxActiveForNext && (
            <span className="arena-pill" style={{ borderColor: 'rgba(246,162,169,0.58)', color: '#F6A2A9' }}>
              Climax ½
            </span>
          )}
          {isHostSelf && onShuffleDrawPile && (
            <button
              type="button"
              className="arena-pill"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                cursor: shuffleCdLeft > 0 || snapshot.deckCount < 2 ? 'not-allowed' : 'pointer',
                opacity: shuffleCdLeft > 0 || snapshot.deckCount < 2 ? 0.5 : 1,
                borderColor: 'rgba(231,199,125,0.42)',
                color: '#E7C77D',
                background: 'rgba(17,18,22,0.85)',
              }}
              disabled={shuffleCdLeft > 0 || snapshot.deckCount < 2}
              onClick={onShuffleDrawPile}
              title="Host-only: shuffle remaining draw pile (never changes hands, center, or discard)"
            >
              <Shuffle size={11} />
              {shuffleCdLeft > 0 ? `${shuffleCdLeft}s` : 'Shuffle'}
            </button>
          )}
        </div>

        {/* Table Cards */}
        <div className="table-stage">
          {/* Draw Deck (Universal Minimalist Card Back) */}
          <div className="deck-stack">
            <motion.div
              className="deck-stack-visual"
              animate={shuffleAnim ? { x: [0, -6, 6, -4, 4, 0], rotate: [0, -2, 2, -1, 0] } : { x: 0, rotate: 0 }}
              transition={{ duration: 0.55 }}
            >
              {snapshot.deckCount > 2 && (
                <div className="deck-ghost-2">
                  <CineCard back />
                </div>
              )}
              {snapshot.deckCount > 1 && (
                <div className="deck-ghost">
                  <CineCard back />
                </div>
              )}
              <button
                className="deck-btn"
                disabled={!canPlay || snapshot.deckCount === 0}
                onClick={onDrawPass}
                title={canPlay ? 'Draw 1 card and pass turn' : 'Draw deck'}
                aria-label={`Draw deck, ${snapshot.deckCount} cards remaining`}
              >
                <CineCard back />
              </button>
            </motion.div>
            <span className="slot-label">
              Deck <strong>{snapshot.deckCount}</strong>
            </span>
          </div>

          {/* Center Celebrity Card */}
          <div className="center-card-slot">
            <AnimatePresence mode="wait">
              {snapshot.centerCard && (
                <motion.div
                  key={snapshot.centerCard.id}
                  initial={{ opacity: 0, scale: 0.92, rotateY: -22 }}
                  animate={{ opacity: 1, scale: 1, rotateY: 0 }}
                  exit={{ opacity: 0, scale: 0.92, y: -12 }}
                  transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                  style={{ width: '100%', cursor: 'pointer' }}
                  onClick={() => setInspectCard(snapshot.centerCard)}
                >
                  <CineCard card={snapshot.centerCard} effect={activeEffect} />
                </motion.div>
              )}
            </AnimatePresence>
            <span className="slot-label">Center Celebrity</span>
          </div>

          {/* Previous Center Card (for Flashback reference) */}
          <div className="prev-card-slot">
            {snapshot.previousCenterCard ? (
              <div
                style={{ width: '100%', cursor: 'pointer' }}
                onClick={() => setInspectCard(snapshot.previousCenterCard)}
              >
                <CineCard card={snapshot.previousCenterCard} />
              </div>
            ) : (
              <div className="prev-card-empty">Flashback</div>
            )}
            <span className="slot-label">Previous</span>
          </div>
        </div>

        {/* CW-009: Random first-turn & deadlock recovery notices */}
        {(firstTurnBanner || deadlockToast) && (
          <div
            role="status"
            aria-live="polite"
            style={{
              marginTop: 4,
              padding: '5px 12px',
              borderRadius: 999,
              fontSize: 11.5,
              color: '#E7C77D',
              border: '1px solid rgba(231,199,125,0.42)',
              background: 'rgba(17,18,22,0.88)',
            }}
          >
            {deadlockToast ?? firstTurnBanner}
          </div>
        )}

        {/* Last Movie Connection / Latest Event Strip (hidden while choreography overlay caption is shown) */}
        <AnimatePresence mode="wait">
          {activeEffectObj ? null : effectBanner ? (
            <motion.div
              key="fx-banner"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="connection-ribbon"
              style={{ borderColor: 'rgba(230,199,125,0.45)', color: 'var(--star-gold)' }}
            >
              <strong>{effectBanner.title}</strong> · {effectBanner.actor}
            </motion.div>
          ) : snapshot.lastMovieConnection ? (
            <motion.div
              key={`conn-${snapshot.lastMovieConnection.title}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="connection-ribbon"
            >
              <span>{snapshot.lastMovieConnection.cardAName}</span>
              <ArrowRight size={12} />
              <strong>
                {snapshot.lastMovieConnection.title}
                {snapshot.lastMovieConnection.year ? ` (${snapshot.lastMovieConnection.year})` : ''}
              </strong>
              <ArrowLeft size={12} />
              <span>{snapshot.lastMovieConnection.cardBName}</span>
            </motion.div>
          ) : latestEvent ? (
            <div className="connection-ribbon">{latestEvent.message}</div>
          ) : null}
        </AnimatePresence>

        {actionError && (
          <div className="notice error" style={{ maxWidth: 440, textAlign: 'center', padding: '7px 14px' }}>
            {actionError}
          </div>
        )}
      </main>

      {/* Local Player Hand Dock */}
      <section className="arena-hand-dock" aria-label="Your hand" ref={dockRef}>
        <div
          ref={handleRef}
          className={`hand-resize-handle ${isResizing ? 'is-dragging' : ''}`}
          role="slider"
          tabIndex={0}
          aria-label="Resize hand"
          aria-orientation="vertical"
          aria-valuemin={bounds?.minW ?? 0}
          aria-valuemax={bounds?.maxW ?? 0}
          aria-valuenow={handW}
          aria-valuetext={`${HAND_PRESET_LABELS[sizeLabel]} card size`}
          data-hand-handle="true"
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={(e) => finishHandleDrag(e)}
          onPointerCancel={(e) => finishHandleDrag(e, true)}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onKeyDown={onHandleKeyDown}
        >
          <span className="hand-resize-grip" aria-hidden="true" />
          <span className="hand-resize-label" aria-hidden="true">
            {HAND_PRESET_LABELS[sizeLabel]}
          </span>
        </div>

        <div className="hand-controls" ref={controlsRef}>
          <div className="hand-status">
            <strong style={{ color: 'var(--text-primary)' }}>Your Hand</strong>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
              {snapshot.selfHand.length} card{snapshot.selfHand.length === 1 ? '' : 's'}
            </span>
            <button
              type="button"
              className="btn-icon hand-expand-btn"
              onClick={toggleExpandedHand}
              aria-label={sizeLabel === 'expanded' ? 'Reduce hand size' : 'Expand hand for inspection'}
              aria-pressed={sizeLabel === 'expanded'}
              title={sizeLabel === 'expanded' ? 'Reduce hand' : 'Expand hand'}
            >
              {sizeLabel === 'expanded' ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            {snapshot.settings.gameLevel === 'xclass' && snapshot.xclass && (
              <button
                type="button"
                className="xc-hint-trigger"
                onClick={() => setShowHints(true)}
                aria-label={`Private hints, ${snapshot.xclass.self.keysRemaining} keys remaining`}
                title="Private Smart Hints"
              >
                <KeyRound size={12} />
                <span>{snapshot.xclass.self.keysRemaining}</span>
              </button>
            )}
          </div>

          <div className="hand-actions">
            {selectedCard && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setInspectCard(selectedCard)}
              >
                Inspect
              </button>
            )}
            {canPlay && selectedCard ? (
              <button
                className="btn btn-primary btn-sm"
                disabled={connState === 'offline' || connState === 'reconnecting' || actionBusy}
                onClick={() => onPlayCard(selectedCard.id)}
              >
                {connState === 'offline'
                  ? 'Temporarily offline'
                  : connState === 'reconnecting'
                    ? 'Reconnecting…'
                    : `Play ${selectedCard.name}`}
              </button>
            ) : canPlay ? (
              <button
                className="btn btn-secondary btn-sm"
                onClick={onDrawPass}
                disabled={
                  connState === 'offline' ||
                  connState === 'reconnecting' ||
                  actionBusy ||
                  (snapshot.deckCount === 0 && snapshot.discardCount === 0)
                }
              >
                {connState === 'offline'
                  ? 'Temporarily offline'
                  : connState === 'reconnecting'
                    ? 'Reconnecting…'
                    : 'Draw & Pass'}
              </button>
            ) : null}
          </div>
        </div>

        <div className="hand-strip" ref={stripRef}>
          {snapshot.selfHand.map((card, idx) => {
            const isSel = selectedId === card.id;
            return (
              <div
                key={card.id}
                className={`hand-card-wrap ${isSel ? 'is-selected' : ''}`}
                style={{ zIndex: idx + 1 }}
                role="button"
                tabIndex={0}
                aria-label={`${card.name} — ${card.type === 'special' ? card.instruction : card.category}`}
                aria-pressed={isSel}
                onClick={() => handleCardTap(card)}
                onTouchStart={() => startLongPress(card)}
                onTouchEnd={clearLongPress}
                onTouchMove={clearLongPress}
                onTouchCancel={clearLongPress}
                onContextMenu={(e) => {
                  e.preventDefault();
                  cineHaptics.cardSelect();
                  cineAudio.cardSelect();
                  setInspectCard(card);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleCardTap(card);
                  }
                }}
              >
                <CineCard
                  card={card}
                  selected={isSel}
                  disabled={canPlay && snapshot.doubleTakeRemaining > 0 && card.type === 'special'}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* Bespoke Non-Blocking Special-Card Choreography Overlay (CW-005) */}
      {activeEffectObj && (
        <SpecialCardOverlay
          effect={activeEffectObj}
          selfId={snapshot.selfId}
          players={snapshot.players}
          activePlayerId={snapshot.activePlayerId}
        />
      )}

      {/* Active Modals */}
      <AnimatePresence>
        {showMovieSheet && (
          <MovieSubmitSheet
            snapshot={snapshot}
            serverTimeOffset={serverTimeOffset}
            submitting={submittingMovie}
            error={actionError}
            onSubmit={handleSubmitMovie}
            onProceedUnconfirmed={onProceedUnconfirmed}
            onCancel={onCancelSelection}
          />
        )}

        {showVerifyModal && (
          <VerificationModal
            snapshot={snapshot}
            serverTimeOffset={serverTimeOffset}
            onChallenge={onChallenge}
            onVote={onManualVote}
          />
        )}

        {(snapshot.phase === 'awaiting_directors_cut' || snapshot.phase === 'awaiting_reboot') && (
          <SpecialPowerModal
            snapshot={snapshot}
            serverTimeOffset={serverTimeOffset}
            onChooseDirectorsCut={onChooseDirectorsCut}
            onCompleteReboot={onCompleteReboot}
          />
        )}

        {inspectCard && (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            onClick={() => setInspectCard(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 16,
                width: 'min(84vw, 310px)',
              }}
            >
              <CineCard card={inspectCard} />
              <div style={{ display: 'flex', gap: 10 }}>
                {canPlay && snapshot.selfHand.some((c) => c.id === inspectCard.id) && (
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const id = inspectCard.id;
                      setInspectCard(null);
                      onPlayCard(id);
                    }}
                  >
                    Play Card
                  </button>
                )}
                <button className="btn btn-secondary btn-sm" onClick={() => setInspectCard(null)}>
                  <X size={14} />
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {showLog && <EventLog events={snapshot.events} onClose={() => setShowLog(false)} />}

        {showHints && snapshot.settings.gameLevel === 'xclass' && snapshot.xclass && (
          <HintSheet
            snapshot={snapshot}
            onRequestHint={onRequestHint}
            onClose={() => setShowHints(false)}
          />
        )}

        {snapshot.phase === 'party_intermission' &&
          snapshot.settings.gameLevel === 'xclass' &&
          snapshot.xclass?.activePartyOffer && (
            <PartyModal
              offer={snapshot.xclass.activePartyOffer}
              snapshot={snapshot}
              history={snapshot.xclass.history}
              serverTimeOffset={serverTimeOffset}
              onSubmitManual={onSubmitManualParty}
              onRespondManual={onRespondManualParty}
              onRegenerate={onRegenerateParty}
              onExpandFilters={onExpandPartyFilters}
              onMarkDone={onMarkPartyDone}
              onVote={onPartyVote}
              onSkip={onSkipParty}
              onDecline={onDeclineParty}
              onPostpone={onPostponeParty}
            />
          )}
      </AnimatePresence>
    </div>
  );
};
