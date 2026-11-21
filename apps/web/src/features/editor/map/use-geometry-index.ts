// The lookups of the loaded NetworkGeometry, or null on a revision without the artifact.
import { useMemo } from 'react';
import { useEditorState } from '../session/store';
import { indexGeometry, type GeometryIndex } from './network-geometry';

export function useGeometryIndex(): GeometryIndex | null {
  const geometry = useEditorState().area?.geometry ?? null;
  return useMemo(() => (geometry === null ? null : indexGeometry(geometry)), [geometry]);
}
