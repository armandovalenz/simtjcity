// ToolRail: the vertical tool palette of the editor (mockup 02). Each tool is a toggle button with
// an icon, a visible label, a keyboard shortcut and `aria-pressed`. Shortcuts are handled on the
// editor root through `toolForKey`; the rail itself is plain Tab/Enter reachable.
import type { ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { EDITOR_TOOLS, useTool, type EditorTool } from './tool-context';
const ICON_PATH: Readonly<Record<EditorTool, string>> = {
  pointer: 'M5 3l14 8-6 2-2 6z',
  roads: 'M4 20L9 4h6l5 16M12 6v3m0 3v3',
  directions: 'M4 12h14m-4-4l4 4-4 4M20 6H6m4-4L6 6l4 4',
  signals: 'M9 3h6v18H9zM12 7h.01M12 12h.01M12 17h.01',
  routes: 'M5 19a2 2 0 100-4 2 2 0 000 4zm14-10a2 2 0 100-4 2 2 0 000 4zM7 17c8 0 2-10 10-10',
  stops: 'M12 21s-6-6-6-11a6 6 0 0112 0c0 5-6 11-6 11zm0-8a3 3 0 100-6 3 3 0 000 6z',
  layers: 'M12 3l9 5-9 5-9-5zm-9 9l9 5 9-5',
};
export function ToolRail(): ReactElement {
  const t = useEditorT();
  const { tool, setTool } = useTool();
  return (
    <nav
      aria-label={t('editor.shell.rail.label')}
      className="flex flex-row gap-1 rounded-lg border border-line bg-raised p-1 lg:flex-col lg:self-stretch"
    >
      {EDITOR_TOOLS.map((entry) => {
        const label = t(`editor.shell.tool.${entry.tool}`);
        return (
          <button
            key={entry.tool}
            type="button"
            aria-pressed={tool === entry.tool}
            aria-keyshortcuts={entry.key}
            data-tool={entry.tool}
            className={`flex min-h-11 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 py-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus ${
              tool === entry.tool
                ? 'bg-primary font-semibold text-on-primary'
                : 'text-on-surface hover:bg-sunken'
            }`}
            onClick={() => {
              setTool(entry.tool);
            }}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={ICON_PATH[entry.tool]} />
            </svg>
            <span>{label}</span>
            <span className="sr-only">{t('editor.shell.tool.shortcut', { key: entry.key })}</span>
          </button>
        );
      })}
    </nav>
  );
}
