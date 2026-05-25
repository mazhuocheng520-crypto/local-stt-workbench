import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Search, X, FileText, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface SearchResult {
  id: string;
  name: string;
  description?: string;
  type: "project" | "transcript" | "dictionary";
  href: string;
}

interface SearchResponse {
  projects: SearchResult[];
  transcripts: SearchResult[];
  dictionaries: SearchResult[];
}

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    const delayedQuery = setTimeout(async () => {
      if (query.trim().length < 2) {
        setResults(null);
        return;
      }

      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query.trim())}`);
        if (res.ok) {
          const data = (await res.json()) as SearchResponse;
          setResults(data);
          setSelectedIndex(0);
        }
      } catch {
        setResults(null);
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => clearTimeout(delayedQuery);
  }, [query]);

  const allResults = [
    ...(results?.projects.map((r) => ({ ...r, category: "项目" })) || []),
    ...(results?.transcripts.map((r) => ({ ...r, category: "转写" })) || []),
    ...(results?.dictionaries.map((r) => ({ ...r, category: "词典" })) || []),
  ];

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(i + 1, allResults.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && allResults[selectedIndex]) {
      navigate(allResults[selectedIndex].href);
      handleClose();
    }
  };

  const handleClose = () => {
    setQuery("");
    setResults(null);
    onClose();
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-24">
      <div className="fixed inset-0 bg-black/20" onClick={handleClose} />
      <div className="relative z-10 w-full max-w-xl">
        <div className="mx-4">
          <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
            <Search className="h-5 w-5 text-slate-400 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="搜索项目、转写、词典..."
              className="flex-1 bg-transparent text-lg outline-none placeholder:text-slate-400"
            />
            {loading && <Loader2 className="h-5 w-5 animate-spin text-slate-400 shrink-0" />}
            <button onClick={handleClose} className="rounded-lg p-1 hover:bg-slate-100">
              <X className="h-5 w-5 text-slate-400" />
            </button>
          </div>

          {results && allResults.length > 0 && (
            <div className="mt-2 max-h-96 overflow-auto rounded-2xl border border-slate-200 bg-white shadow-xl">
              {allResults.map((result, index) => (
                <button
                  key={`${result.type}-${result.id}`}
                  onClick={() => {
                    navigate(result.href);
                    handleClose();
                  }}
                  onMouseEnter={() => setSelectedIndex(index)}
                  className={cn(
                    "flex w-full items-center gap-4 px-4 py-3 text-left transition-colors",
                    index === selectedIndex ? "bg-slate-50" : "hover:bg-slate-50"
                  )}
                >
                  <div
                    className={cn(
                      "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
                      result.type === "project" && "bg-blue-100 text-blue-600",
                      result.type === "transcript" && "bg-green-100 text-green-600",
                      result.type === "dictionary" && "bg-purple-100 text-purple-600"
                    )}
                  >
                    <FileText className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-slate-900">{result.name}</p>
                    {result.description && (
                      <p className="truncate text-sm text-slate-500">{result.description}</p>
                    )}
                  </div>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                    {result.category}
                  </span>
                </button>
              ))}
            </div>
          )}

          {results && allResults.length === 0 && (
            <div className="mt-2 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl">
              <p className="text-slate-500">未找到匹配的结果</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
