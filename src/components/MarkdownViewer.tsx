import React, { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

interface MarkdownViewerProps {
  markdown: string;
  onToggleCheckbox?: (checkboxIndex: number, nextChecked: boolean) => void;
}

export const MarkdownViewer: React.FC<MarkdownViewerProps> = ({
  markdown,
  onToggleCheckbox,
}) => {
  const sanitizedHtml = useMemo(() => {
    const rawHtml = marked.parse(markdown || '', {
      gfm: true,
      breaks: true,
      async: false,
    }) as string;

    // Allow interactive checkboxes
    const clean = DOMPurify.sanitize(rawHtml, {
      ADD_TAGS: ['input'],
      ADD_ATTR: ['type', 'checked', 'disabled'],
    });
    // Remove disabled attribute from task list checkboxes so user can check off action items live!
    return clean.replace(/<input([^>]*type="checkbox"[^>]*)\s+disabled(?:="")?/gi, '<input$1');
  }, [markdown]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (
      target.tagName === 'INPUT' &&
      (target as HTMLInputElement).type === 'checkbox' &&
      onToggleCheckbox
    ) {
      const container = e.currentTarget;
      const allCheckboxes = Array.from(
        container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
      );
      const idx = allCheckboxes.indexOf(target as HTMLInputElement);
      if (idx !== -1) {
        onToggleCheckbox(idx, (target as HTMLInputElement).checked);
      }
    }
  };

  return (
    <div
      className="md-preview"
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
    />
  );
};
