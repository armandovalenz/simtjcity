// Dock inset: how far the right-hand Spín panel pushes the page content. The Layout_Shell wraps
// the page body in `HelperDockBody`, which reserves the inset as right padding, so the map and
// the page shrink instead of sitting under the panel. Without a provider the inset is always 0.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
interface DockValue {
  readonly inset: number;
  readonly setInset: (px: number) => void;
}
const DockContext = createContext<DockValue | null>(null);
export function HelperDockProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const [inset, setInsetState] = useState(0);
  const setInset = useCallback((px: number) => {
    setInsetState(px);
  }, []);
  const value = useMemo(() => ({ inset, setInset }), [inset, setInset]);
  return <DockContext.Provider value={value}>{children}</DockContext.Provider>;
}
/** For the widget: report the inset the open, docked panel needs (0 when closed or an overlay). */
export function useSetHelperDockInset(): ((px: number) => void) | null {
  return useContext(DockContext)?.setInset ?? null;
}
export function HelperDockBody({
  className,
  children,
}: {
  readonly className?: string | undefined;
  readonly children: ReactNode;
}): ReactElement {
  const inset = useContext(DockContext)?.inset ?? 0;
  return (
    <div
      className={className}
      data-helper-dock-inset={inset}
      style={inset > 0 ? { paddingRight: inset } : undefined}
    >
      {children}
    </div>
  );
}
