import ReactMarkdown, { type Components } from "react-markdown";

/**
 * Markdown seguro: vira elementos React (sem innerHTML). HTML cru no texto é
 * ignorado (`skipHtml`) e só links http(s) são mantidos.
 */
const components: Components = {
  a: ({ href, children }) => {
    const safe = href && /^https?:\/\//i.test(href) ? href : undefined;
    return safe ? (
      <a href={safe} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    );
  },
  img: () => null,
};

export function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown skipHtml components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
