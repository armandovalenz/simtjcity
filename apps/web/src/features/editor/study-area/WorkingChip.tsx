// A small chip over the map while the network prepares, so the work is visible where the box is.
// Decorative: the progress block in the side column carries the live region, so this is hidden from
// assistive technology and says nothing twice.
import type { ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
import { WorkingIndicator } from '../shared-ui/WorkingIndicator';
import { AREA_STAGES, areaProgress } from './area-progress';

export function WorkingChip(): ReactElement | null {
  const t = useEditorT();
  const selector = useEditorState().studyArea;
  if (selector === null) return null;
  const progress = areaProgress(selector.create, selector.area?.status ?? null);
  if (progress === null) return null;
  const label =
    progress.tone === 'failed'
      ? t('editor.working.chip.FAILED')
      : t(AREA_STAGES[progress.index]?.chipKey ?? 'editor.working.chip.PENDING');
  return (
    <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2">
      <WorkingIndicator
        variant="chip"
        testId="study-area-chip"
        tone={progress.tone}
        label={label}
      />
    </div>
  );
}
