import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { Check, Copy, FileText } from 'lucide-react';
import { useThemeStore } from '../../lib/theme-store.js';

export interface RichTutorMessageProps {
  markdown: string;
  onJumpToSlide?: (pageNumber: number) => void;
}

const SLIDE_CITATION_REGEX = /\[((?:[^\]\n]+?,\s*)?pp?\.\s*(\d+)(?:\s*[-–—]\s*\d+)?)\]/gi;
const EXACT_SLIDE_CITATION_REGEX = /^\[((?:[^\]\n]+?,\s*)?pp?\.\s*(\d+)(?:\s*[-–—]\s*\d+)?)\]$/i;

function normalizeMathContent(content: string): string {
  // KaTeX throws "Unknown accent" on Unicode combining overline (U+0305), e.g. "L\u0305".
  return content
    .replace(/\{([^{}]+)\}\u0305/gu, '\\overline{$1}')
    .replace(/(\\[A-Za-z]+|[^\s{}\\])\u0305/gu, '\\overline{$1}');
}

function isEscaped(src: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && src[i] === '\\'; i--) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

/**
 * Normalizes LaTeX math delimiters (`\(...\)` -> `$...$`, `\[...\]` -> `$$...$$`) and
 * unsupported combining overline accents inside math while preserving fenced code blocks
 * and inline code spans verbatim.
 */
export function preprocessTutorMarkdown(markdown: string): string {
  if (!markdown) return markdown;

  let out = '';
  let i = 0;
  const len = markdown.length;

  while (i < len) {
    // 1. Preserve fenced code blocks (``` or ~~~ at line start)
    if (i === 0 || markdown[i - 1] === '\n') {
      const fenceMatch = /^( {0,3})(`{3,}|~{3,})/.exec(markdown.slice(i));
      if (fenceMatch) {
        const fenceChar = fenceMatch[2][0];
        const fenceLen = fenceMatch[2].length;
        const firstNewline = markdown.indexOf('\n', i);
        if (firstNewline === -1) {
          out += markdown.slice(i);
          break;
        }
        let pos = firstNewline + 1;
        let closedAt = len;
        const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
        while (pos < len) {
          const nextNl = markdown.indexOf('\n', pos);
          const lineEnd = nextNl === -1 ? len : nextNl;
          const line = markdown.slice(pos, lineEnd).replace(/\r$/, '');
          if (closeRe.test(line)) {
            closedAt = nextNl === -1 ? len : nextNl + 1;
            break;
          }
          if (nextNl === -1) break;
          pos = nextNl + 1;
        }
        out += markdown.slice(i, closedAt);
        i = closedAt;
        continue;
      }
    }

    // 2. Preserve inline code spans (`...`, ``...``, etc.)
    if (markdown[i] === '`' && !isEscaped(markdown, i)) {
      let ticks = 1;
      while (i + ticks < len && markdown[i + ticks] === '`') ticks += 1;
      const delim = '`'.repeat(ticks);
      let searchFrom = i + ticks;
      let endIdx = -1;
      while (searchFrom < len) {
        const found = markdown.indexOf(delim, searchFrom);
        if (found === -1) break;
        const beforeOk = found === 0 || markdown[found - 1] !== '`';
        const afterOk = found + ticks >= len || markdown[found + ticks] !== '`';
        if (beforeOk && afterOk) {
          endIdx = found + ticks;
          break;
        }
        searchFrom = found + 1;
      }
      if (endIdx !== -1) {
        out += markdown.slice(i, endIdx);
        i = endIdx;
        continue;
      }
      out += delim;
      i += ticks;
      continue;
    }

    // 3. Preserve already-delimited $$...$$ display math (only normalizing combining overlines)
    if (markdown[i] === '$' && markdown[i + 1] === '$' && !isEscaped(markdown, i)) {
      let searchFrom = i + 2;
      let closeIdx = -1;
      while (searchFrom < len) {
        const found = markdown.indexOf('$$', searchFrom);
        if (found === -1) break;
        if (!isEscaped(markdown, found)) {
          closeIdx = found;
          break;
        }
        searchFrom = found + 2;
      }
      if (closeIdx !== -1) {
        const inner = markdown.slice(i + 2, closeIdx);
        out += `$$${normalizeMathContent(inner)}$$`;
        i = closeIdx + 2;
        continue;
      }
    }

    // 4. Preserve already-delimited $...$ inline math within a paragraph
    if (
      markdown[i] === '$' &&
      markdown[i + 1] !== '$' &&
      !isEscaped(markdown, i)
    ) {
      let searchFrom = i + 1;
      let closeIdx = -1;
      while (searchFrom < len) {
        if (markdown[searchFrom] === '\n' && markdown[searchFrom + 1] === '\n') {
          break;
        }
        if (
          markdown[searchFrom] === '$' &&
          markdown[searchFrom + 1] !== '$' &&
          !isEscaped(markdown, searchFrom)
        ) {
          closeIdx = searchFrom;
          break;
        }
        searchFrom += 1;
      }
      if (closeIdx !== -1 && closeIdx > i + 1) {
        const inner = markdown.slice(i + 1, closeIdx);
        out += `$${normalizeMathContent(inner)}$`;
        i = closeIdx + 1;
        continue;
      }
    }

    // 5. Convert \[ ... \] display math to $$ ... $$
    if (markdown[i] === '\\' && markdown[i + 1] === '[' && !isEscaped(markdown, i)) {
      let searchFrom = i + 2;
      let closeIdx = -1;
      while (searchFrom < len) {
        const found = markdown.indexOf('\\]', searchFrom);
        if (found === -1) break;
        if (!isEscaped(markdown, found)) {
          closeIdx = found;
          break;
        }
        searchFrom = found + 2;
      }
      if (closeIdx !== -1) {
        const inner = normalizeMathContent(markdown.slice(i + 2, closeIdx).trim());
        const needsLeadingNl = out.length > 0 && !out.endsWith('\n');
        const nextChar = markdown[closeIdx + 2];
        const needsTrailingNl = nextChar !== undefined && nextChar !== '\n';
        out += `${needsLeadingNl ? '\n' : ''}$$\n${inner}\n$$${needsTrailingNl ? '\n' : ''}`;
        i = closeIdx + 2;
        continue;
      }
    }

    // 6. Convert \( ... \) inline math to $...$
    if (markdown[i] === '\\' && markdown[i + 1] === '(' && !isEscaped(markdown, i)) {
      let searchFrom = i + 2;
      let closeIdx = -1;
      while (searchFrom < len) {
        if (markdown[searchFrom] === '\n' && markdown[searchFrom + 1] === '\n') {
          break;
        }
        if (
          markdown[searchFrom] === '\\' &&
          markdown[searchFrom + 1] === ')' &&
          !isEscaped(markdown, searchFrom)
        ) {
          closeIdx = searchFrom;
          break;
        }
        searchFrom += 1;
      }
      if (closeIdx !== -1) {
        const inner = normalizeMathContent(markdown.slice(i + 2, closeIdx).trim());
        if (inner.length > 0) {
          out += `$${inner}$`;
          i = closeIdx + 2;
          continue;
        }
      }
    }

    out += markdown[i];
    i += 1;
  }

  return out;
}

function SlideCitationBadge({
  label,
  pageNumber,
  onJumpToSlide,
}: {
  label: string;
  pageNumber: number;
  onJumpToSlide?: (pageNumber: number) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onJumpToSlide?.(pageNumber)}
      className="inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.5 rounded text-[11px] font-mono-code font-medium align-baseline whitespace-nowrap cursor-pointer transition-colors hover:brightness-110"
      style={{
        backgroundColor: 'var(--accent-primary-soft)',
        color: 'var(--accent-primary)',
        border: '1px solid color-mix(in srgb, var(--accent-primary) 30%, transparent)',
      }}
      title={`Jump to slide page ${pageNumber}`}
    >
      <FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

let mermaidInitPromise: Promise<typeof import('mermaid')['default']> | null = null;

async function loadMermaid(): Promise<typeof import('mermaid')['default']> {
  if (!mermaidInitPromise) {
    mermaidInitPromise = import('mermaid').then((mod) => {
      const m = mod.default;
      m.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'dark',
      });
      return m;
    });
  }
  return mermaidInitPromise;
}

function renderTextWithCitations(
  text: string,
  onJumpToSlide?: (pageNumber: number) => void
): ReactNode {
  SLIDE_CITATION_REGEX.lastIndex = 0;
  if (!SLIDE_CITATION_REGEX.test(text)) {
    return text;
  }
  SLIDE_CITATION_REGEX.lastIndex = 0;

  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = SLIDE_CITATION_REGEX.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const label = match[1].trim();
    const pageNumber = Number.parseInt(match[2], 10);
    if (Number.isInteger(pageNumber) && pageNumber >= 1) {
      nodes.push(
        <SlideCitationBadge
          key={`cite-${keyCounter++}-${pageNumber}`}
          label={label}
          pageNumber={pageNumber}
          onJumpToSlide={onJumpToSlide}
        />
      );
    } else {
      nodes.push(match[0]);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function enhanceChildrenWithCitations(
  children: ReactNode,
  onJumpToSlide?: (pageNumber: number) => void
): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === 'string') {
      return renderTextWithCitations(child, onJumpToSlide);
    }
    if (isValidElement(child)) {
      return child;
    }
    return child;
  });
}

function MermaidDiagramBlock({ code }: { code: string }) {
  const reactId = useId();
  const safeId = `aristotle-mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);

    void loadMermaid()
      .then((m) => m.render(safeId, code))
      .then((result) => {
        if (!cancelled) {
          setSvg(result.svg);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to render diagram.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [code, safeId]);

  if (error) {
    return (
      <div
        className="my-3 rounded-md p-3 text-xs space-y-1.5"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          border: '1px solid var(--border-strong)',
        }}
      >
        <p className="m-0" style={{ color: 'var(--accent-amber)' }}>
          Diagram preview fallback: {error}
        </p>
        <pre className="font-mono-code overflow-x-auto m-0" style={{ color: 'var(--ink-secondary)' }}>
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  if (!svg) {
    return (
      <div
        className="my-3 rounded-md p-3 text-xs font-mono-code"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          border: '1px solid var(--border-subtle)',
          color: 'var(--ink-muted)',
        }}
      >
        Rendering diagram…
      </div>
    );
  }

  return (
    <div
      className="my-3 rounded-md p-3 overflow-x-auto"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        border: '1px solid var(--border-subtle)',
      }}
      // Mermaid is initialized with securityLevel: 'strict' which sanitizes SVG output
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

function ShikiCodeBlock({ code, language }: { code: string; language: string }) {
  const theme = useThemeStore((s) => s.theme);
  const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const normalizedLang = language.trim().toLowerCase() || 'text';

    // Keep test runs fast and deterministic while enhancing live browser blocks with Shiki
    const isJsdom =
      typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent ?? '');
    if (isJsdom) {
      return;
    }

    void import('shiki')
      .then(async ({ codeToHtml }) => {
        const shikiTheme = theme === 'light' ? 'github-light' : 'github-dark';
        try {
          const html = await codeToHtml(code, {
            lang: normalizedLang,
            theme: shikiTheme,
          });
          if (!cancelled) setHighlightedHtml(html);
        } catch {
          const html = await codeToHtml(code, {
            lang: 'text',
            theme: shikiTheme,
          });
          if (!cancelled) setHighlightedHtml(html);
        }
      })
      .catch(() => {
        // Safe fallback remains rendered
      });

    return () => {
      cancelled = true;
    };
  }, [code, language, theme]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable in headless environments
    }
  };

  return (
    <div
      className="my-3 rounded-md overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      <div
        className="px-3 py-1.5 flex items-center justify-between text-[11px] font-mono-code border-b"
        style={{
          backgroundColor: 'var(--bg-pane-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--ink-muted)',
        }}
      >
        <span>{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 hover:opacity-80 cursor-pointer"
          style={{ color: 'var(--ink-secondary)' }}
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      {highlightedHtml ? (
        <div
          className="shiki-container p-3 overflow-x-auto text-xs font-mono-code leading-relaxed"
          dangerouslySetInnerHTML={{ __html: highlightedHtml }}
        />
      ) : (
        <pre
          className="p-3 overflow-x-auto text-xs font-mono-code leading-relaxed m-0"
          style={{ color: 'var(--ink-primary)' }}
        >
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

export function RichTutorMessage({ markdown, onJumpToSlide }: RichTutorMessageProps) {
  const processedMarkdown = useMemo(() => preprocessTutorMarkdown(markdown), [markdown]);

  const components: Components = {
    p: ({ children }) => (
      <p className="my-2.5 leading-relaxed">{enhanceChildrenWithCitations(children, onJumpToSlide)}</p>
    ),
    li: ({ children }) => (
      <li className="my-1 leading-relaxed">{enhanceChildrenWithCitations(children, onJumpToSlide)}</li>
    ),
    blockquote: ({ children }) => (
      <blockquote
        className="my-3 pl-3.5 pr-3 py-2 border-l-2 rounded-r-md"
        style={{
          borderColor: 'var(--accent-primary)',
          backgroundColor: 'var(--bg-pane-elevated)',
          color: 'var(--ink-secondary)',
        }}
      >
        {enhanceChildrenWithCitations(children, onJumpToSlide)}
      </blockquote>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold" style={{ color: 'var(--ink-primary)' }}>
        {enhanceChildrenWithCitations(children, onJumpToSlide)}
      </strong>
    ),
    em: ({ children }) => <em>{enhanceChildrenWithCitations(children, onJumpToSlide)}</em>,
    del: ({ children }) => <del>{enhanceChildrenWithCitations(children, onJumpToSlide)}</del>,
    h1: ({ children }) => (
      <h1 className="text-base font-semibold tracking-tight mt-4 mb-1.5">
        {enhanceChildrenWithCitations(children, onJumpToSlide)}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 className="text-[15px] font-semibold tracking-tight mt-3.5 mb-1.5">
        {enhanceChildrenWithCitations(children, onJumpToSlide)}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 className="text-sm font-semibold mt-3 mb-1">
        {enhanceChildrenWithCitations(children, onJumpToSlide)}
      </h3>
    ),
    td: ({ children }) => (
      <td className="px-2.5 py-1.5 border" style={{ borderColor: 'var(--border-subtle)' }}>
        {enhanceChildrenWithCitations(children, onJumpToSlide)}
      </td>
    ),
    th: ({ children }) => (
      <th
        className="px-2.5 py-1.5 border text-left font-medium"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-pane-elevated)',
          color: 'var(--ink-secondary)',
        }}
      >
        {enhanceChildrenWithCitations(children, onJumpToSlide)}
      </th>
    ),
    pre: ({ children }) => <>{children}</>,
    code: ({ className, children }) => {
      const text = String(children ?? '').replace(/\n$/, '');
      const langMatch = /language-([^\s]+)/.exec(className ?? '');
      const isBlock = Boolean(langMatch) || text.includes('\n');

      if (!isBlock) {
        const citationMatch = EXACT_SLIDE_CITATION_REGEX.exec(text.trim());
        if (citationMatch) {
          const label = citationMatch[1].trim();
          const pageNumber = Number.parseInt(citationMatch[2], 10);
          if (Number.isInteger(pageNumber) && pageNumber >= 1) {
            return (
              <SlideCitationBadge
                label={label}
                pageNumber={pageNumber}
                onJumpToSlide={onJumpToSlide}
              />
            );
          }
        }

        return (
          <code
            className="px-1.5 py-0.5 rounded text-[12px] font-mono-code"
            style={{
              backgroundColor: 'var(--bg-pane-elevated)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--ink-primary)',
            }}
          >
            {children}
          </code>
        );
      }

      const lang = langMatch?.[1]?.toLowerCase() ?? '';
      if (lang === 'mermaid') {
        return <MermaidDiagramBlock code={text} />;
      }

      return <ShikiCodeBlock code={text} language={lang || 'text'} />;
    },
  };

  return (
    <div className="tutor-prose break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: 'ignore' }]]}
        components={components}
      >
        {processedMarkdown}
      </ReactMarkdown>
    </div>
  );
}
