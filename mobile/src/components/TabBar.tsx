import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme';

export type TabKey = 'projects' | 'concierge' | 'teams' | 'inbox' | 'profile';

export const TABS: { key: TabKey; label: string; glyph: string; path: string | null }[] = [
  { key: 'projects', label: 'Projects', glyph: '▤', path: '/' },
  { key: 'concierge', label: 'Concierge', glyph: '✦', path: '/concierge' },
  { key: 'teams', label: 'Teams', glyph: '◧', path: '/teams' },
  { key: 'inbox', label: 'Inbox', glyph: '✉', path: '/inbox' },
  { key: 'profile', label: 'Profile', glyph: '☻', path: null }, // native screen
];

/** Which tab a web route belongs to, so deep navigation still highlights the right tab. */
export function tabForPath(path: string): TabKey {
  if (path.startsWith('/concierge')) return 'concierge';
  if (path.startsWith('/teams') || path.startsWith('/join') || path.startsWith('/space')) return 'teams';
  if (path.startsWith('/inbox')) return 'inbox';
  return 'projects';
}

export function TabBar({ active, onSelect }: { active: TabKey; onSelect: (tab: TabKey) => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flexDirection: 'row', gap: 4, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 6 + insets.bottom, backgroundColor: colors.surface, borderTopWidth: 3, borderTopColor: colors.border }}>
      {TABS.map((tab) => {
        const selected = tab.key === active;
        return (
          <Pressable key={tab.key} onPress={() => onSelect(tab.key)} style={{ flex: 1 }} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={tab.label}>
            <View style={{
              alignItems: 'center', paddingVertical: 5, borderRadius: 6, borderWidth: 2.5,
              borderColor: selected ? colors.border : 'transparent', backgroundColor: selected ? colors.yellow : 'transparent',
            }}>
              <Text style={{ fontSize: 18, color: selected ? colors.ink : colors.text }}>{tab.glyph}</Text>
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: selected ? colors.ink : colors.text }}>{tab.label}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
