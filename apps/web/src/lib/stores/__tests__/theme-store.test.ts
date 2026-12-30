import { resolveThemePair, useThemeStore } from '../theme-store';

describe('theme store', () => {
  beforeEach(() => {
    useThemeStore.getState().reset();
  });

  it('resolves explicit palette ids and ignores unknown ones', () => {
    expect(resolveThemePair({ lightTheme: 'linen', darkTheme: 'fjord' })).toEqual({
      lightTheme: 'linen',
      darkTheme: 'fjord',
    });
    expect(resolveThemePair({ lightTheme: 'midnight', darkTheme: 'nope' })).toEqual({
      lightTheme: null,
      darkTheme: null,
    });
  });

  it('derives a pair from a retired accent-only theme', () => {
    expect(resolveThemePair({ colorTheme: 'ocean' })).toEqual({
      lightTheme: 'glacier',
      darkTheme: 'abyss',
    });
    // Explicit ids win over the legacy value.
    expect(resolveThemePair({ colorTheme: 'ocean', darkTheme: 'carbon' })).toEqual({
      lightTheme: 'glacier',
      darkTheme: 'carbon',
    });
  });

  it('hydrates only valid server fields', () => {
    useThemeStore.getState().setDarkTheme('ember');
    useThemeStore.getState().hydrateFromServer({
      lightTheme: 'sage',
      darkTheme: 'not-a-theme',
      visualStyle: 'glass',
    });
    const state = useThemeStore.getState();
    expect(state.lightTheme).toBe('sage');
    expect(state.darkTheme).toBe('ember');
    expect(state.visualStyle).toBe('glass');
  });
});
