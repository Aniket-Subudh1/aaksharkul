import * as React from 'react';

// Local change from shadcn 4.21.4: a store subscription instead of setState in an effect (react-hooks lint), and the
// tablet's width as well, where the sidebar starts folded to its icons.
function useWidth(query: string) {
  return React.useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const useIsMobile = () => useWidth('(max-width: 767px)');
export const useIsTablet = () => useWidth('(min-width: 768px) and (max-width: 1023px)');
