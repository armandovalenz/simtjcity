// The one Live_Region (Requirement 10.4). Mounted once by the Layout_Shell.
import { useEffect, useRef, type ReactElement } from 'react';
import { registerLiveRegion } from './announce';

export function LiveRegion(): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    registerLiveRegion((text) => {
      if (ref.current !== null) ref.current.textContent = text;
    });
    return () => {
      registerLiveRegion(null);
    };
  }, []);
  return <div ref={ref} role="status" aria-live="polite" aria-atomic="true" className="sr-only" />;
}
