// Page chrome shared between the Layout_Shell and the route content: the Header sits above
// `ProjectScope`, so the loaded project's name travels up through this context.
import { createContext, useContext } from 'react';

export interface ProjectChrome {
  readonly setProjectName: (name: string | null) => void;
}

export const ProjectChromeContext = createContext<ProjectChrome | null>(null);

export function useProjectChrome(): ProjectChrome | null {
  return useContext(ProjectChromeContext);
}
