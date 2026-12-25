/**
 * Guided tours: a spotlight that dims the screen, highlights one part of it and explains it, step
 * by step. Built in-house (no tour library) on react-native-svg, which the app already ships.
 *
 * - Screens mark what can be highlighted with <TourTarget id="...">.
 * - A screen calls useAutoTour(tourId) to start its tour the first time someone lands there; the
 *   backend (GET /tours) says whether it is new, half-done (resume) or already finished.
 * - Progress is saved with PATCH /tours/:id (step, then COMPLETED or SKIPPED). Failures are ignored:
 *   a tour must never get in the way of the app.
 * - "Replay tour" in Settings calls replay(tourId), which opens the tour's screen and starts it.
 */
import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import {
  BackHandler, LayoutChangeEvent, Animated, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import api from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { TOURS, TourId, TourStep } from './tours';

interface Rect { x: number; y: number; width: number; height: number }

interface ServerTourState {
  tourId: string;
  status: 'NEW' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';
  step: number;
  autoStart: boolean;
}

interface TourContextValue {
  register: (id: string, ref: React.RefObject<View | null>) => () => void;
  /** Starts the tour if the backend says it is new or half-done, or if a replay was asked for. */
  maybeAutoStart: (tourId: TourId) => void;
  /** Opens the tour's screen and runs the tour from the start. */
  replay: (tourId: TourId) => void;
  /** Runs a tour from the start on the screen already open (a screen's own "?" button). */
  runNow: (tourId: TourId) => void;
  activeTourId: TourId | null;
}

const TourContext = createContext<TourContextValue | null>(null);

export function useTour(): TourContextValue {
  const ctx = useContext(TourContext);
  if (!ctx) throw new Error('useTour must be used inside <TourProvider>');
  return ctx;
}

const PAD = 6;           // space between the highlighted element and the spotlight edge
const MOVE_MS = 240;     // spotlight travel time between steps

const saveProgress = (tourId: string, status: 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED', step?: number) => {
  api.patch(`/tours/${tourId}`, step === undefined ? { status } : { status, step }).catch(() => {});
};

function holePath(r: Rect | null, W: number, H: number): string {
  const outer = `M0 0H${W}V${H}H0Z`;
  if (!r) return outer;
  const { x, y, width: w, height: h } = r;
  const k = Math.max(0, Math.min(10, w / 2, h / 2));
  return `${outer} M${x + k} ${y}H${x + w - k}A${k} ${k} 0 0 1 ${x + w} ${y + k}V${y + h - k}`
    + `A${k} ${k} 0 0 1 ${x + w - k} ${y + h}H${x + k}A${k} ${k} 0 0 1 ${x} ${y + h - k}V${y + k}`
    + `A${k} ${k} 0 0 1 ${x + k} ${y}Z`;
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);

export function TourProvider({ children }: { children: React.ReactNode }) {
  const { user, role } = useAuth();
  const { theme: T } = useTheme();

  const targets = useRef(new Map<string, React.RefObject<View | null>[]>());
  const statesCache = useRef(new Map<string, Promise<ServerTourState[] | null>>());
  const autoStarted = useRef(new Set<string>());
  const pendingReplay = useRef<TourId | null>(null);

  const [size, setSize] = useState({ W: 0, H: 0 });
  const [tourId, setTourId] = useState<TourId | null>(null);
  const [index, setIndex] = useState(0);
  const [cardRect, setCardRect] = useState<Rect | null>(null); // where the card is placed from
  const [hole, setHole] = useState<Rect | null>(null);         // spotlight as drawn (animated)
  const holeRef = useRef<Rect | null>(null);
  const frame = useRef<number | null>(null);
  const fade = useRef(new Animated.Value(0)).current;
  const cardFade = useRef(new Animated.Value(0)).current;
  const busy = useRef(false);

  const sessionKey = user ? `${user.id}:${role}` : null;

  // A role switch or sign-out ends any running tour and forgets what the server said.
  useEffect(() => {
    setTourId(null);
    statesCache.current.clear();
  }, [sessionKey]);

  const register = useCallback((id: string, ref: React.RefObject<View | null>) => {
    const list = targets.current.get(id) ?? [];
    list.push(ref);
    targets.current.set(id, list);
    return () => {
      const l = targets.current.get(id);
      if (!l) return;
      const i = l.lastIndexOf(ref);
      if (i >= 0) l.splice(i, 1);
    };
  }, []);

  const measureTarget = useCallback(async (step: TourStep): Promise<Rect | null> => {
    if (!step.target) return null;
    const refs = [...(targets.current.get(step.target) ?? [])].reverse();
    for (const ref of refs) {
      const node = ref.current;
      if (!node) continue;
      const r = await new Promise<Rect | null>((resolve) => {
        node.measureInWindow((x, y, width, height) => {
          resolve(width > 0 && height > 0 ? { x, y, width, height } : null);
        });
      });
      if (!r) continue;
      let rect = r;
      if (step.slice) {
        const [i, n] = step.slice;
        const w = r.width / n;
        rect = { x: r.x + w * i, y: r.y, width: w, height: r.height };
      }
      // Something off the screen cannot be pointed at: fall back to a centred card.
      if (size.H && (rect.y < 0 || rect.y + rect.height > size.H)) return null;
      return {
        x: Math.max(0, rect.x - PAD),
        y: Math.max(0, rect.y - PAD),
        width: rect.width + PAD * 2,
        height: rect.height + PAD * 2,
      };
    }
    return null;
  }, [size.H]);

  const moveHole = useCallback((to: Rect | null) => {
    if (frame.current) cancelAnimationFrame(frame.current);
    const from = holeRef.current;
    if (!from || !to) {
      holeRef.current = to;
      setHole(to);
      return;
    }
    const start = Date.now();
    const tick = () => {
      const t = ease(Math.min(1, (Date.now() - start) / MOVE_MS));
      const r = {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        width: from.width + (to.width - from.width) * t,
        height: from.height + (to.height - from.height) * t,
      };
      holeRef.current = r;
      setHole(r);
      if (t < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, []);

  const end = useCallback((status: 'COMPLETED' | 'SKIPPED') => {
    if (!tourId) return;
    saveProgress(tourId, status);
    // Keep the cached server answer in step, so the tour does not start again this session.
    if (sessionKey) {
      const key = `${sessionKey}`;
      const cached = statesCache.current.get(key);
      if (cached) {
        statesCache.current.set(key, cached.then((list) => list?.map((s) => (
          s.tourId === tourId ? { ...s, status, autoStart: false } : s
        )) ?? null));
      }
    }
    Animated.timing(fade, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => {
      setTourId(null);
      holeRef.current = null;
      setHole(null);
      setCardRect(null);
    });
  }, [tourId, sessionKey, fade]);

  const goTo = useCallback(async (id: TourId, i: number, dir: 1 | -1) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const steps = TOURS[id].steps;
      let j = i;
      while (j >= 0 && j < steps.length) {
        const rect = await measureTarget(steps[j]);
        if (steps[j].target && !rect && steps[j].optional) { j += dir; continue; }
        cardFade.setValue(0);
        setIndex(j);
        setCardRect(rect);
        moveHole(rect);
        Animated.timing(cardFade, { toValue: 1, duration: 200, delay: rect ? MOVE_MS / 2 : 0, useNativeDriver: true }).start();
        saveProgress(id, 'IN_PROGRESS', j);
        return;
      }
      if (j >= steps.length) {
        saveProgress(id, 'COMPLETED');
        setTourId(null);
      }
    } finally {
      busy.current = false;
    }
  }, [measureTarget, moveHole, cardFade]);

  const start = useCallback((id: TourId, step: number) => {
    if (tourId) return;
    holeRef.current = null;
    setHole(null);
    setTourId(id);
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }).start();
    void goTo(id, Math.min(step, TOURS[id].steps.length - 1), 1);
  }, [tourId, fade, goTo]);

  const fetchStates = useCallback((): Promise<ServerTourState[] | null> => {
    if (!sessionKey) return Promise.resolve(null);
    let p = statesCache.current.get(sessionKey);
    if (!p) {
      p = api.get('/tours')
        .then((res) => (res.data?.data?.tours ?? []) as ServerTourState[])
        .catch(() => {
          statesCache.current.delete(sessionKey); // try again next time the screen opens
          return null;
        });
      statesCache.current.set(sessionKey, p);
    }
    return p;
  }, [sessionKey]);

  const maybeAutoStart = useCallback((id: TourId) => {
    if (!sessionKey || tourId) return;
    if (pendingReplay.current === id) {
      pendingReplay.current = null;
      start(id, 0);
      return;
    }
    const onceKey = `${sessionKey}:${id}`;
    if (autoStarted.current.has(onceKey)) return;
    void fetchStates().then((states) => {
      const s = states?.find((x) => x.tourId === id);
      if (!s?.autoStart || autoStarted.current.has(onceKey)) return;
      autoStarted.current.add(onceKey);
      start(id, s.step);
    });
  }, [sessionKey, tourId, start, fetchStates]);

  const replay = useCallback((id: TourId) => {
    pendingReplay.current = id;
    router.navigate(TOURS[id].home as never);
  }, []);

  const runNow = useCallback((id: TourId) => {
    if (!sessionKey) return;
    autoStarted.current.add(`${sessionKey}:${id}`);
    start(id, 0);
  }, [sessionKey, start]);

  // Android back button closes the tour instead of leaving the screen underneath it.
  useEffect(() => {
    if (!tourId) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { end('SKIPPED'); return true; });
    return () => sub.remove();
  }, [tourId, end]);

  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); }, []);

  const value = useMemo(
    () => ({ register, maybeAutoStart, replay, runNow, activeTourId: tourId }),
    [register, maybeAutoStart, replay, runNow, tourId],
  );

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ W: width, H: height });
  };

  const def = tourId ? TOURS[tourId] : null;
  const step = def?.steps[index];
  const isLast = def ? index === def.steps.length - 1 : false;

  // Card goes on whichever side of the highlight has more room; centred when nothing is highlighted.
  let cardPos: object = { top: size.H * 0.3 };
  if (cardRect) {
    const below = size.H - (cardRect.y + cardRect.height);
    cardPos = below >= cardRect.y
      ? { top: cardRect.y + cardRect.height + 12 }
      : { bottom: size.H - cardRect.y + 12 };
  }

  return (
    <TourContext.Provider value={value}>
      <View style={{ flex: 1 }} onLayout={onLayout}>
        {children}
        {def && step && size.W > 0 && (
          <Animated.View
            style={[StyleSheet.absoluteFill, { opacity: fade, zIndex: 1000, elevation: 1000 }]}
            // Swallow every touch: the screen underneath is for looking at during the tour.
            onStartShouldSetResponder={() => true}
          >
            <Svg width={size.W} height={size.H} style={StyleSheet.absoluteFill}>
              <Path d={holePath(hole, size.W, size.H)} fill="rgba(0,0,0,0.72)" fillRule="evenodd" />
            </Svg>
            {hole && (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute', left: hole.x, top: hole.y, width: hole.width, height: hole.height,
                  borderRadius: Math.min(10, hole.width / 2, hole.height / 2), borderWidth: 2, borderColor: T.primary,
                }}
              />
            )}

            <Animated.View
              accessibilityViewIsModal
              style={[
                styles.card,
                { backgroundColor: T.surface, borderColor: T.border, opacity: cardFade },
                cardPos,
              ]}
            >
              <View style={styles.cardTop}>
                <Text style={[styles.counter, { color: T.primary }]}>
                  {index + 1} of {def.steps.length}
                </Text>
                {!isLast && (
                  <TouchableOpacity onPress={() => end('SKIPPED')} hitSlop={12} accessibilityLabel="Skip tour">
                    <Ionicons name="close" size={20} color={T.textSec} />
                  </TouchableOpacity>
                )}
              </View>
              <Text style={[styles.title, { color: T.text }]}>{step.title}</Text>
              <Text style={[styles.body, { color: T.textSec }]}>{step.body}</Text>

              <View style={styles.progress}>
                {def.steps.map((_, i) => (
                  <View
                    key={i}
                    style={[styles.dot, { backgroundColor: i <= index ? T.primary : T.surface3, flex: i === index ? 2 : 1 }]}
                  />
                ))}
              </View>

              <View style={styles.actions}>
                {!isLast ? (
                  <TouchableOpacity onPress={() => end('SKIPPED')} hitSlop={8}>
                    <Text style={[styles.skip, { color: T.textSec }]}>Skip tour</Text>
                  </TouchableOpacity>
                ) : <View />}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {index > 0 && !isLast && (
                    <TouchableOpacity
                      onPress={() => goTo(def.id, index - 1, -1)}
                      style={[styles.btn, { borderColor: T.border, borderWidth: 1 }]}
                    >
                      <Text style={[styles.btnText, { color: T.text }]}>Back</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    onPress={() => (isLast ? end('COMPLETED') : goTo(def.id, index + 1, 1))}
                    style={[styles.btn, { backgroundColor: T.primary }]}
                  >
                    <Text style={[styles.btnText, { color: '#FFFFFF' }]}>
                      {isLast ? 'Done' : index === 0 ? 'Show me' : 'Next'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Animated.View>
          </Animated.View>
        )}
      </View>
    </TourContext.Provider>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute', left: 16, right: 16, borderRadius: 4, borderWidth: 1, padding: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.3, shadowRadius: 16, elevation: 12,
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  counter: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: 'PlusJakartaSans_700Bold' },
  title: { fontSize: 17, fontWeight: '700', fontFamily: 'PlusJakartaSans_700Bold', marginBottom: 4 },
  body: { fontSize: 14, lineHeight: 20, fontFamily: 'PlusJakartaSans_400Regular' },
  progress: { flexDirection: 'row', gap: 4, marginTop: 14, marginBottom: 14 },
  dot: { height: 4, borderRadius: 999 },
  actions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  skip: { fontSize: 13, fontWeight: '600', fontFamily: 'PlusJakartaSans_600SemiBold' },
  btn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 4 },
  btnText: { fontSize: 14, fontWeight: '700', fontFamily: 'PlusJakartaSans_700Bold' },
});
