// Neobrutalist building blocks for the native screens: thick borders and hard offset shadows.
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { useTheme } from '../theme';

const BORDER = 2.5;
const RADIUS = 6;

/** A bordered box sitting on a hard, offset shadow. */
export function Block({ children, color, offset = 4, style, padding = 14 }: { children: ReactNode; color?: string; offset?: number; style?: StyleProp<ViewStyle>; padding?: number }) {
  const { colors } = useTheme();
  return (
    <View style={[{ marginRight: offset, marginBottom: offset }, style]}>
      <View style={[StyleSheet.absoluteFill, { top: offset, left: offset, right: -offset, bottom: -offset, backgroundColor: colors.shadow, borderRadius: RADIUS }]} />
      <View style={{ backgroundColor: color ?? colors.surface, borderWidth: BORDER, borderColor: colors.border, borderRadius: RADIUS, padding }}>{children}</View>
    </View>
  );
}

export function Button({ label, onPress, color, disabled, busy, small }: { label: string; onPress: () => void; color?: string; disabled?: boolean; busy?: boolean; small?: boolean }) {
  const { colors } = useTheme();
  const background = color ?? colors.surface;
  // Text sits on a bright block unless the button uses the plain surface colour.
  const textColor = color ? colors.ink : colors.text;
  return (
    <Pressable onPress={onPress} disabled={disabled || busy} accessibilityRole="button" accessibilityLabel={label} style={{ opacity: disabled ? 0.5 : 1 }}>
      {({ pressed }) => (
        <View style={{ marginRight: 3, marginBottom: 3 }}>
          <View style={[StyleSheet.absoluteFill, { top: 3, left: 3, right: -3, bottom: -3, backgroundColor: colors.shadow, borderRadius: RADIUS }]} />
          <View style={{
            backgroundColor: background, borderWidth: BORDER, borderColor: colors.border, borderRadius: RADIUS,
            paddingVertical: small ? 6 : 12, paddingHorizontal: small ? 10 : 16, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 8,
            transform: pressed ? [{ translateX: 3 }, { translateY: 3 }] : [],
          }}>
            {busy && <ActivityIndicator color={textColor} size="small" />}
            <Text style={{ color: textColor, fontWeight: '800', fontSize: small ? 13 : 16 }}>{label}</Text>
          </View>
        </View>
      )}
    </Pressable>
  );
}

export function Chip({ label, selected, onPress, color }: { label: string; selected?: boolean; onPress?: () => void; color?: string }) {
  const { colors } = useTheme();
  const background = selected ? colors.cyan : color ?? colors.surface;
  const body = (
    <View>
      {selected && <View style={[StyleSheet.absoluteFill, { top: 2, left: 2, right: -2, bottom: -2, backgroundColor: colors.shadow, borderRadius: 4 }]} />}
      <View style={{ borderWidth: 2, borderColor: colors.border, borderRadius: 4, paddingVertical: 4, paddingHorizontal: 10, backgroundColor: background }}>
        <Text style={{ color: selected || color ? colors.ink : colors.text, fontWeight: '700', fontSize: 13 }}>{label}</Text>
      </View>
    </View>
  );
  if (!onPress) return body;
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={label}>{body}</Pressable>;
}

export function Field({ label, rightElement, ...props }: { label: string; rightElement?: ReactNode } & TextInputProps) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.text, fontWeight: '800', fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase' }}>{label}</Text>
      <View style={[{ borderWidth: BORDER, borderColor: colors.border, borderRadius: RADIUS, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center' }]}>
        <TextInput
          placeholderTextColor={colors.muted}
          accessibilityLabel={label}
          {...props}
          style={[{ color: colors.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, flex: 1 }, props.style]}
        />
        {rightElement}
      </View>
    </View>
  );
}

export function Banner({ text, color }: { text: string; color: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ backgroundColor: color, borderWidth: BORDER, borderColor: colors.border, borderRadius: RADIUS, padding: 10 }}>
      <Text style={{ color: colors.ink, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

export function Heading({ children, size = 26 }: { children: ReactNode; size?: number }) {
  const { colors } = useTheme();
  return <Text style={{ color: colors.text, fontSize: size, fontWeight: '900', letterSpacing: -0.6 }}>{children}</Text>;
}

export function Body({ children, muted, bold }: { children: ReactNode; muted?: boolean; bold?: boolean }) {
  const { colors } = useTheme();
  return <Text style={{ color: muted ? colors.muted : colors.text, fontSize: 15, lineHeight: 21, fontWeight: bold ? '800' : '500' }}>{children}</Text>;
}
