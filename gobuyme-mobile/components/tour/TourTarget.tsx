import React, { useCallback, useEffect, useRef } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTour } from './TourProvider';
import { TourId } from './tours';

/**
 * Marks part of a screen that a tour step can highlight. Renders a plain View around its children
 * (pass `style` when the wrapper must keep the child's layout, e.g. flex: 1).
 */
export function TourTarget({ id, style, children }: { id: string; style?: StyleProp<ViewStyle>; children?: React.ReactNode }) {
  const ref = useRef<View>(null);
  const { register } = useTour();
  useEffect(() => register(id, ref), [id, register]);
  return (
    <View ref={ref} collapsable={false} style={style}>
      {children}
    </View>
  );
}

/**
 * Starts a screen's tour when the screen comes into view, if it is new to this person, left
 * half-way, or a replay was asked for. Pass `enabled: false` while the screen is still loading or
 * something else (a required picker, say) is on top of it.
 */
export function useAutoTour(tourId: TourId, enabled = true) {
  const { maybeAutoStart } = useTour();
  useFocusEffect(useCallback(() => {
    if (!enabled) return undefined;
    // Let the screen finish laying out so the highlights land on the right places.
    const t = setTimeout(() => maybeAutoStart(tourId), 800);
    return () => clearTimeout(t);
  }, [enabled, tourId, maybeAutoStart]));
}
