// "Vehicle classes shown" (Requirement 23.10): view state shared by the Desire_Line_Layer on the map
// and the Desire_Line_Table, so the map and its text twin always show the same lines. It is not part
// of the Demand_Draft and is never sent.
import { VEHICLE_CLASSES, type VehicleClass } from '@simtj/contracts';
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';

type Filter = readonly [ReadonlySet<VehicleClass>, (next: ReadonlySet<VehicleClass>) => void];

const ALL: ReadonlySet<VehicleClass> = new Set(VEHICLE_CLASSES);
const DesireFilterContext = createContext<Filter>([ALL, () => undefined]);

export function DesireFilterProvider(props: { readonly children?: ReactNode }): ReactElement {
  const [classes, setClasses] = useState<ReadonlySet<VehicleClass>>(ALL);
  const value = useMemo<Filter>(() => [classes, setClasses], [classes]);
  return (
    <DesireFilterContext.Provider value={value}>{props.children}</DesireFilterContext.Provider>
  );
}

export function useDesireFilter(): Filter {
  return useContext(DesireFilterContext);
}
